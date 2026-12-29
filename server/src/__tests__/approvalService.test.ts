import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '../lib/crypto.js';
import { IdeCallbackDispatcher } from '../lib/ideCallback.js';
import { createLogger } from '../lib/logger.js';
import { N8nDispatcher } from '../lib/n8n.js';
import { RealtimeHub } from '../lib/realtime.js';
import type { ApprovalRepository } from '../repositories/approvalRepository.js';
import { ApprovalService } from '../services/approvalService.js';
import type { ApprovalRequest, IdeRunnerWithSecret } from '../types/approval.js';

export function createInMemoryRepo(masterKey: string) {
  const runners = new Map<string, IdeRunnerWithSecret>();
  const approvals = new Map<string, ApprovalRequest>();
  const nonces = new Set<string>();
  const events: Array<Record<string, unknown>> = [];
  const deliveries: Array<Record<string, unknown>> = [];

  const repo: ApprovalRepository = {
    async ping() {},
    async getRunnerByRunnerId(runnerId) {
      return runners.get(runnerId) ?? null;
    },
    async listRunnersForUser() {
      return Array.from(runners.values());
    },
    async createRunner(params) {
      const record: IdeRunnerWithSecret = {
        id: crypto.randomUUID(),
        runnerId: params.runnerId,
        ownerId: params.ownerId,
        displayName: params.displayName,
        signingSecretEncrypted: params.signingSecretEncrypted,
        secretKeyVersion: 1,
        allowedCallbackHosts: params.allowedCallbackHosts,
        isActive: true,
        lastSeenAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      runners.set(record.runnerId, record);
      return record;
    },
    async touchRunnerLastSeen() {},
    async consumeNonce(runnerId, nonce) {
      const key = `${runnerId}:${nonce}`;
      if (nonces.has(key)) return false;
      nonces.add(key);
      return true;
    },
    async findApprovalByRunnerIdempotency(runnerId, idempotencyKey) {
      for (const item of approvals.values()) {
        if (item.runnerId === runnerId && item.idempotencyKey === idempotencyKey) return item;
      }
      return null;
    },
    async createApproval({ ownerId, input, expiresAt }) {
      const now = new Date().toISOString();
      const record: ApprovalRequest = {
        id: crypto.randomUUID(),
        ownerId,
        runnerId: input.runnerId,
        externalId: input.externalId,
        idempotencyKey: input.idempotencyKey,
        title: input.title,
        projectName: input.projectName,
        workspacePath: input.workspacePath ?? null,
        actionType: input.actionType,
        terminalCommand: input.terminalCommand ?? null,
        editedCommand: null,
        diffSummary: input.diffSummary ?? null,
        editedDiffSummary: null,
        diffStats: input.diffStats ?? { filesChanged: 0, additions: 0, deletions: 0 },
        riskLevel: input.riskLevel,
        status: 'pending',
        decisionNote: null,
        decidedBy: null,
        decidedAt: null,
        decisionIdempotencyKey: null,
        expiresAt,
        callbackUrl: input.callbackUrl ?? null,
        callbackStatus: input.callbackUrl ? 'pending' : 'not_required',
        callbackAttempts: 0,
        callbackDeliveredAt: null,
        callbackLastError: null,
        metadata: input.metadata ?? {},
        createdAt: now,
        updatedAt: now
      };
      approvals.set(record.id, record);
      return record;
    },
    async getApprovalByIdAdmin(requestId) {
      return approvals.get(requestId) ?? null;
    },
    async getApprovalByIdForUser(_client, requestId) {
      const req = approvals.get(requestId);
      if (!req) return null;
      return { request: req, events: [], deliveries: [] };
    },
    async listApprovalsForUser(_client, { status }) {
      const all = Array.from(approvals.values());
      if (status === 'history') return all.filter((a) => a.status !== 'pending');
      if (status) return all.filter((a) => a.status === status);
      return all;
    },
    async decideApprovalForUser(_client, input) {
      const existing = approvals.get(input.requestId);
      if (!existing) return { outcome: 'not_found' };
      if (existing.decisionIdempotencyKey === input.idempotencyKey) {
        return { outcome: 'idempotent_replay', request: existing };
      }
      if (existing.status === 'expired') {
        return { outcome: 'expired', request: existing };
      }
      if (existing.status !== 'pending') {
        return { outcome: 'conflict', request: existing };
      }
      if (new Date(existing.expiresAt).getTime() <= Date.now()) {
        const expired: ApprovalRequest = { ...existing, status: 'expired' };
        approvals.set(existing.id, expired);
        return { outcome: 'expired', request: expired };
      }
      const updated: ApprovalRequest = {
        ...existing,
        status: input.decision,
        decisionNote: input.decisionNote ?? null,
        editedCommand: input.editedCommand ?? existing.editedCommand,
        editedDiffSummary: input.editedDiffSummary ?? existing.editedDiffSummary,
        decidedBy: existing.ownerId,
        decidedAt: new Date().toISOString(),
        decisionIdempotencyKey: input.idempotencyKey,
        updatedAt: new Date().toISOString()
      };
      approvals.set(existing.id, updated);
      return { outcome: 'decided', request: updated };
    },
    async expireOverdueApprovals() {
      const expiredList: ApprovalRequest[] = [];
      for (const [id, item] of approvals.entries()) {
        if (item.status === 'pending' && new Date(item.expiresAt).getTime() <= Date.now()) {
          const next: ApprovalRequest = { ...item, status: 'expired' };
          approvals.set(id, next);
          expiredList.push(next);
        }
      }
      return expiredList;
    },
    async recordEvent(ev) {
      events.push(ev);
    },
    async updateCallbackState(params) {
      const existing = approvals.get(params.requestId)!;
      const updated: ApprovalRequest = {
        ...existing,
        callbackStatus: params.status,
        callbackAttempts: params.attempts,
        callbackDeliveredAt: params.deliveredAt ?? null,
        callbackLastError: params.lastError ?? null
      };
      approvals.set(existing.id, updated);
      return updated;
    },
    async upsertNotificationDelivery(params) {
      deliveries.push(params);
      return {
        id: crypto.randomUUID(),
        requestId: params.requestId,
        ownerId: params.ownerId,
        channel: params.channel,
        provider: params.provider,
        status: params.status,
        providerMessageId: params.providerMessageId ?? null,
        attempts: params.attempts ?? 1,
        lastError: params.lastError ?? null,
        sentAt: params.sentAt ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    },
    async listPushSubscriptionsForOwner() {
      return [];
    },
    async upsertPushSubscriptionForUser(_client, params) {
      return {
        id: crypto.randomUUID(),
        ownerId: params.ownerId,
        endpoint: params.endpoint,
        p256dh: params.p256dh,
        auth: params.auth,
        userAgent: params.userAgent ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    },
    async deletePushSubscriptionForUser() {}
  };

  const runnerSecret = 'test-runner-signing-secret-123456';
  const runner: IdeRunnerWithSecret = {
    id: crypto.randomUUID(),
    runnerId: 'runner-local-1',
    ownerId: '11111111-1111-4111-8111-111111111111',
    displayName: 'Local Test Runner',
    signingSecretEncrypted: encryptSecret(runnerSecret, masterKey),
    secretKeyVersion: 1,
    allowedCallbackHosts: ['127.0.0.1'],
    isActive: true,
    lastSeenAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  runners.set(runner.runnerId, runner);

  return { repo, runners, approvals, events, deliveries, runner, runnerSecret };
}

describe('ApprovalService lifecycle', () => {
  const masterKey = crypto.randomBytes(32).toString('hex');

  it('ingests, deduplicates, triggers n8n, decides idempotently, and rejects conflicts', async () => {
    const logger = createLogger('silent');
    const store = createInMemoryRepo(masterKey);
    const realtime = new RealtimeHub();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const n8n = new N8nDispatcher(
      {
        enabled: true,
        webhookUrl: 'https://n8n.example.com/webhook/elcoder-approval-pending',
        secret: 'n8n-webhook-secret-xyz',
        pwaBaseUrl: 'https://approve.elcoder.dev',
        timeoutMs: 2000,
        maxRetries: 0
      },
      logger,
      fetchMock as unknown as typeof fetch
    );

    const callbacks = new IdeCallbackDispatcher(
      {
        allowedHosts: ['127.0.0.1'],
        allowHttpLocalhost: true,
        timeoutMs: 2000,
        maxRetries: 0
      },
      logger,
      fetchMock as unknown as typeof fetch
    );

    const service = new ApprovalService(store.repo, realtime, n8n, callbacks, logger, {
      masterEncryptionKey: masterKey,
      defaultTtlSeconds: 300,
      maxTtlSeconds: 3600
    });

    const first = await service.ingestApprovalRequest({
      runner: store.runner,
      input: {
        runnerId: store.runner.runnerId,
        externalId: 'ext-1',
        idempotencyKey: 'ingest-key-0001',
        title: 'Run schema migration',
        projectName: 'elcoder',
        actionType: 'terminal_command',
        terminalCommand: 'npm run migrate:prod',
        riskLevel: 'high',
        callbackUrl: 'http://127.0.0.1:4312/cb'
      }
    });
    expect(first.deduplicated).toBe(false);
    expect(first.approval.status).toBe('pending');

    // Duplicate ingest returns existing record
    const dup = await service.ingestApprovalRequest({
      runner: store.runner,
      input: {
        runnerId: store.runner.runnerId,
        externalId: 'ext-1',
        idempotencyKey: 'ingest-key-0001',
        title: 'Run schema migration',
        projectName: 'elcoder',
        actionType: 'terminal_command',
        terminalCommand: 'npm run migrate:prod',
        riskLevel: 'high'
      }
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.approval.id).toBe(first.approval.id);

    // Edit-before-approve
    const decided = await service.decideApproval({} as any, {
      requestId: first.approval.id,
      decision: 'edited_approved',
      idempotencyKey: 'decision-key-0001',
      editedCommand: 'npm run migrate:dry-run',
      decisionNote: 'Dry run first'
    });
    expect(decided.idempotentReplay).toBe(false);
    expect(decided.approval.status).toBe('edited_approved');
    expect(decided.approval.editedCommand).toBe('npm run migrate:dry-run');

    // Idempotent replay with same key
    const replay = await service.decideApproval({} as any, {
      requestId: first.approval.id,
      decision: 'edited_approved',
      idempotencyKey: 'decision-key-0001',
      editedCommand: 'npm run migrate:dry-run'
    });
    expect(replay.idempotentReplay).toBe(true);

    // Conflict with different key
    await expect(
      service.decideApproval({} as any, {
        requestId: first.approval.id,
        decision: 'rejected',
        idempotencyKey: 'decision-key-0002'
      })
    ).rejects.toThrow(/already finalized/i);

    // Flush async fire-and-forget tasks
    await new Promise((r) => setTimeout(r, 25));
    expect(fetchMock).toHaveBeenCalled();
  });

  it('requires edited content when decision is edited_approved', async () => {
    const logger = createLogger('silent');
    const store = createInMemoryRepo(masterKey);
    const service = new ApprovalService(
      store.repo,
      new RealtimeHub(),
      new N8nDispatcher(
        { enabled: false, secret: 'x', pwaBaseUrl: 'https://x.test', timeoutMs: 1000, maxRetries: 0 },
        logger
      ),
      new IdeCallbackDispatcher(
        { allowedHosts: [], allowHttpLocalhost: false, timeoutMs: 1000, maxRetries: 0 },
        logger
      ),
      logger,
      { masterEncryptionKey: masterKey, defaultTtlSeconds: 300, maxTtlSeconds: 3600 }
    );

    await expect(
      service.decideApproval({} as any, {
        requestId: crypto.randomUUID(),
        decision: 'edited_approved',
        idempotencyKey: 'decision-key-empty'
      })
    ).rejects.toThrow(/editedCommand or editedDiffSummary/i);
  });
});
