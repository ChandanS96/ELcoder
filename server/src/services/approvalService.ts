import { decryptSecret, encryptSecret, generateRunnerSecret } from '../lib/crypto.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  UnauthorizedError
} from '../lib/errors.js';
import {
  buildIdeCallbackPayload,
  type IdeCallbackDispatcher
} from '../lib/ideCallback.js';
import type { AppLogger } from '../lib/logger.js';
import type { N8nDispatcher } from '../lib/n8n.js';
import type { RealtimeHub } from '../lib/realtime.js';
import type { TypedSupabaseClient } from '../lib/supabase.js';
import type { ApprovalRepository } from '../repositories/approvalRepository.js';
import type {
  ApprovalRequest,
  ApprovalStatus,
  DecideApprovalInput,
  DeliveryStatus,
  IdeCallbackPayload,
  IdeRunner,
  IdeRunnerWithSecret,
  IngestApprovalInput
} from '../types/approval.js';

export interface ApprovalServiceConfig {
  masterEncryptionKey: string;
  defaultTtlSeconds: number;
  maxTtlSeconds: number;
}

export class ApprovalService {
  constructor(
    private readonly repo: ApprovalRepository,
    private readonly realtime: RealtimeHub,
    private readonly n8n: N8nDispatcher,
    private readonly callbackDispatcher: IdeCallbackDispatcher,
    private readonly logger: AppLogger,
    private readonly config: ApprovalServiceConfig
  ) {}

  async ingestApprovalRequest(params: {
    runner: IdeRunnerWithSecret;
    input: IngestApprovalInput;
  }): Promise<{ approval: ApprovalRequest; deduplicated: boolean }> {
    const existing = await this.repo.findApprovalByRunnerIdempotency(
      params.runner.runnerId,
      params.input.idempotencyKey
    );
    if (existing) {
      this.logger.info(
        {
          requestId: existing.id,
          runnerId: params.runner.runnerId,
          idempotencyKey: params.input.idempotencyKey
        },
        'Deduplicated approval request ingestion'
      );
      return { approval: existing, deduplicated: true };
    }

    const requestedTtl = params.input.ttlSeconds ?? this.config.defaultTtlSeconds;
    const clampedTtl = Math.max(30, Math.min(requestedTtl, this.config.maxTtlSeconds));
    const expiresAt = new Date(Date.now() + clampedTtl * 1000).toISOString();

    const approval = await this.repo.createApproval({
      ownerId: params.runner.ownerId,
      input: params.input,
      expiresAt
    });

    await this.repo.recordEvent({
      requestId: approval.id,
      ownerId: approval.ownerId,
      eventType: 'approval.pending',
      actorType: 'runner',
      actorId: params.runner.runnerId,
      payload: {
        externalId: approval.externalId,
        riskLevel: approval.riskLevel,
        actionType: approval.actionType,
        expiresAt: approval.expiresAt
      }
    });

    this.realtime.publish(approval.ownerId, 'approval.created', { approval });

    // Trigger n8n notification dispatch asynchronously without blocking webhook ACK
    void this.dispatchN8nAlert(approval);

    return { approval, deduplicated: false };
  }

  async listApprovals(
    userClient: TypedSupabaseClient,
    params: { status?: ApprovalStatus | 'history'; limit: number }
  ): Promise<ApprovalRequest[]> {
    return this.repo.listApprovalsForUser(userClient, params);
  }

  async getApprovalDetail(userClient: TypedSupabaseClient, requestId: string) {
    const detail = await this.repo.getApprovalByIdForUser(userClient, requestId);
    if (!detail) {
      throw new NotFoundError('Approval request not found');
    }
    return detail;
  }

  async decideApproval(
    userClient: TypedSupabaseClient,
    input: DecideApprovalInput
  ): Promise<{ approval: ApprovalRequest; idempotentReplay: boolean }> {
    if (
      input.decision === 'edited_approved' &&
      !input.editedCommand?.trim() &&
      !input.editedDiffSummary?.trim()
    ) {
      throw new BadRequestError(
        'edited_approved requires editedCommand or editedDiffSummary',
        'MISSING_EDIT_CONTENT'
      );
    }

    const result = await this.repo.decideApprovalForUser(userClient, input);

    switch (result.outcome) {
      case 'unauthorized':
        throw new UnauthorizedError();
      case 'invalid_decision':
        throw new BadRequestError('Invalid decision value', 'INVALID_DECISION');
      case 'invalid_idempotency_key':
        throw new BadRequestError('idempotencyKey must be at least 8 characters', 'INVALID_IDEMPOTENCY_KEY');
      case 'not_found':
        throw new NotFoundError('Approval request not found');
      case 'expired': {
        if (result.request) {
          this.realtime.publish(result.request.ownerId, 'approval.expired', {
            approval: result.request
          });
          void this.dispatchIdeCallback(result.request);
        }
        throw new GoneError('Approval request has expired', 'APPROVAL_EXPIRED', {
          approval: result.request
        });
      }
      case 'conflict':
        throw new ConflictError(
          `Approval request already finalized with status "${result.request?.status}"`,
          'ALREADY_DECIDED',
          { approval: result.request }
        );
      case 'idempotent_replay':
        return { approval: result.request!, idempotentReplay: true };
      case 'decided': {
        const updated = result.request!;
        this.realtime.publish(updated.ownerId, 'approval.updated', { approval: updated });
        if (updated.callbackUrl) {
          void this.dispatchIdeCallback(updated);
        }
        return { approval: updated, idempotentReplay: false };
      }
    }
  }

  async retryIdeCallback(
    userClient: TypedSupabaseClient,
    requestId: string
  ): Promise<ApprovalRequest> {
    const detail = await this.repo.getApprovalByIdForUser(userClient, requestId);
    if (!detail) {
      throw new NotFoundError('Approval request not found');
    }
    if (detail.request.status === 'pending') {
      throw new ConflictError('Cannot send callback while request is still pending', 'STILL_PENDING');
    }
    if (!detail.request.callbackUrl) {
      throw new BadRequestError('This request has no callback_url configured', 'NO_CALLBACK_URL');
    }
    return this.dispatchIdeCallback(detail.request);
  }

  async getCallbackPayloadForRunner(
    runnerId: string,
    requestId: string
  ): Promise<IdeCallbackPayload> {
    const approval = await this.repo.getApprovalByIdAdmin(requestId);
    if (!approval) {
      throw new NotFoundError('Approval request not found');
    }
    if (approval.runnerId !== runnerId) {
      throw new ForbiddenError('Runner does not own this approval request', 'RUNNER_MISMATCH');
    }
    return buildIdeCallbackPayload(approval);
  }

  async acknowledgeIdeCallback(params: {
    runnerId: string;
    requestId: string;
    idempotencyKey?: string;
    status: 'received' | 'applied' | 'ignored';
    note?: string | null;
  }): Promise<ApprovalRequest> {
    const approval = await this.repo.getApprovalByIdAdmin(params.requestId);
    if (!approval) {
      throw new NotFoundError('Approval request not found');
    }
    if (approval.runnerId !== params.runnerId) {
      throw new ForbiddenError('Runner does not own this approval request', 'RUNNER_MISMATCH');
    }

    const updated =
      approval.callbackStatus === 'delivered'
        ? approval
        : await this.repo.updateCallbackState({
            requestId: approval.id,
            status: 'delivered',
            attempts: Math.max(approval.callbackAttempts, 1),
            deliveredAt: new Date().toISOString(),
            lastError: null
          });

    await this.repo.recordEvent({
      requestId: approval.id,
      ownerId: approval.ownerId,
      eventType: 'callback.acknowledged',
      actorType: 'runner',
      actorId: params.runnerId,
      payload: {
        status: params.status,
        idempotencyKey: params.idempotencyKey ?? null,
        note: params.note ?? null
      }
    });

    this.realtime.publish(updated.ownerId, 'callback.updated', { approval: updated });
    return updated;
  }

  async recordN8nDeliveryAck(params: {
    requestId: string;
    channel: 'whatsapp' | 'web_push' | 'sms' | 'email';
    provider: string;
    status: DeliveryStatus;
    providerMessageId?: string | null;
    error?: string | null;
    sentAt?: string | null;
  }): Promise<void> {
    const approval = await this.repo.getApprovalByIdAdmin(params.requestId);
    if (!approval) {
      throw new NotFoundError('Approval request not found');
    }

    const delivery = await this.repo.upsertNotificationDelivery({
      requestId: approval.id,
      ownerId: approval.ownerId,
      channel: params.channel,
      provider: params.provider,
      status: params.status,
      providerMessageId: params.providerMessageId ?? null,
      lastError: params.error ?? null,
      sentAt: params.sentAt ?? new Date().toISOString()
    });

    await this.repo.recordEvent({
      requestId: approval.id,
      ownerId: approval.ownerId,
      eventType: `notification.${params.status}`,
      actorType: 'n8n',
      actorId: 'n8n-alert-workflow',
      payload: {
        channel: params.channel,
        provider: params.provider,
        providerMessageId: params.providerMessageId ?? null,
        error: params.error ?? null
      }
    });

    this.realtime.publish(approval.ownerId, 'delivery.updated', { delivery });
  }

  async sweepExpiredApprovals(): Promise<number> {
    const expired = await this.repo.expireOverdueApprovals(100);
    for (const approval of expired) {
      this.logger.info(
        { requestId: approval.id, ownerId: approval.ownerId, runnerId: approval.runnerId },
        'Expired overdue pending approval request'
      );
      this.realtime.publish(approval.ownerId, 'approval.expired', { approval });
      if (approval.callbackUrl) {
        void this.dispatchIdeCallback(approval);
      }
    }
    return expired.length;
  }

  async pairRunner(params: {
    ownerId: string;
    runnerId: string;
    displayName: string;
    allowedCallbackHosts: string[];
  }): Promise<{ runner: IdeRunner; signingSecret: string }> {
    const signingSecret = generateRunnerSecret();
    const signingSecretEncrypted = encryptSecret(
      signingSecret,
      this.config.masterEncryptionKey
    );

    const runner = await this.repo.createRunner({
      ownerId: params.ownerId,
      runnerId: params.runnerId,
      displayName: params.displayName,
      signingSecretEncrypted,
      allowedCallbackHosts: params.allowedCallbackHosts
    });

    // Return plaintext signing secret ONCE upon creation
    return { runner, signingSecret };
  }

  private async dispatchN8nAlert(approval: ApprovalRequest): Promise<void> {
    try {
      const pushSubscriptions = await this.repo.listPushSubscriptionsForOwner(approval.ownerId);
      const result = await this.n8n.dispatchPendingApproval({
        approval,
        pushSubscriptions
      });

      if (result.error === 'n8n_disabled') {
        return;
      }

      const delivery = await this.repo.upsertNotificationDelivery({
        requestId: approval.id,
        ownerId: approval.ownerId,
        channel: 'n8n_dispatch',
        provider: 'n8n_webhook',
        status: result.sent ? 'sent' : 'failed',
        attempts: result.attempts,
        lastError: result.sent ? null : result.error ?? 'dispatch_failed',
        sentAt: result.sent ? new Date().toISOString() : null
      });

      this.realtime.publish(approval.ownerId, 'delivery.updated', { delivery });
    } catch (err) {
      this.logger.error(
        { requestId: approval.id, err },
        'Unexpected error dispatching n8n alert'
      );
    }
  }

  private async dispatchIdeCallback(approval: ApprovalRequest): Promise<ApprovalRequest> {
    if (!approval.callbackUrl) {
      return approval;
    }

    try {
      const runner = await this.repo.getRunnerByRunnerId(approval.runnerId);
      if (!runner) {
        return this.repo.updateCallbackState({
          requestId: approval.id,
          status: 'failed',
          attempts: approval.callbackAttempts + 1,
          lastError: 'Runner not found'
        });
      }

      const runnerSecret = decryptSecret(
        runner.signingSecretEncrypted,
        this.config.masterEncryptionKey
      );
      const result = await this.callbackDispatcher.deliverDecision({
        approval,
        runnerSecret,
        runnerAllowedHosts: runner.allowedCallbackHosts
      });

      const updated = await this.repo.updateCallbackState({
        requestId: approval.id,
        status: result.delivered ? 'delivered' : 'failed',
        attempts: approval.callbackAttempts + Math.max(result.attempts, 1),
        deliveredAt: result.delivered ? new Date().toISOString() : null,
        lastError: result.delivered ? null : result.error ?? 'callback_failed'
      });

      await this.repo.recordEvent({
        requestId: approval.id,
        ownerId: approval.ownerId,
        eventType: result.delivered ? 'callback.delivered' : 'callback.failed',
        actorType: 'system',
        actorId: 'callback_dispatcher',
        payload: {
          attempts: result.attempts,
          statusCode: result.statusCode ?? null,
          error: result.delivered ? null : result.error ?? null
        }
      });

      this.realtime.publish(updated.ownerId, 'callback.updated', { approval: updated });
      return updated;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ requestId: approval.id, err }, 'Unexpected error delivering IDE callback');
      const updated = await this.repo.updateCallbackState({
        requestId: approval.id,
        status: 'failed',
        attempts: approval.callbackAttempts + 1,
        lastError: message
      });
      this.realtime.publish(updated.ownerId, 'callback.updated', { approval: updated });
      return updated;
    }
  }
}
