import { signRequest } from './crypto.js';
import type { AppLogger } from './logger.js';
import type { ApprovalRequest, PushSubscriptionRecord } from '../types/approval.js';

export interface N8nDispatchResult {
  sent: boolean;
  attempts: number;
  statusCode?: number;
  error?: string;
}

export interface N8nDispatcherConfig {
  enabled: boolean;
  webhookUrl?: string;
  secret: string;
  pwaBaseUrl: string;
  bridgePublicUrl?: string;
  timeoutMs: number;
  maxRetries: number;
}

export class N8nDispatcher {
  constructor(
    private readonly config: N8nDispatcherConfig,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async dispatchPendingApproval(params: {
    approval: ApprovalRequest;
    pushSubscriptions: PushSubscriptionRecord[];
  }): Promise<N8nDispatchResult> {
    if (!this.config.enabled || !this.config.webhookUrl) {
      return { sent: false, attempts: 0, error: 'n8n_disabled' };
    }

    const url = new URL(this.config.webhookUrl);
    const deepLink = `${this.config.pwaBaseUrl.replace(/\/$/, '')}/?request=${encodeURIComponent(
      params.approval.id
    )}`;
    const ackCallbackUrl = this.config.bridgePublicUrl
      ? `${this.config.bridgePublicUrl.replace(/\/$/, '')}/api/v1/webhooks/n8n/ack`
      : undefined;

    const payload = {
      event: 'approval.pending',
      sentAt: new Date().toISOString(),
      approval: {
        id: params.approval.id,
        ownerId: params.approval.ownerId,
        runnerId: params.approval.runnerId,
        externalId: params.approval.externalId,
        title: params.approval.title,
        projectName: params.approval.projectName,
        workspacePath: params.approval.workspacePath,
        actionType: params.approval.actionType,
        terminalCommand: params.approval.terminalCommand,
        diffStats: params.approval.diffStats,
        riskLevel: params.approval.riskLevel,
        status: params.approval.status,
        expiresAt: params.approval.expiresAt,
        deepLink
      },
      pushSubscriptions: params.pushSubscriptions.map((sub) => ({
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.p256dh,
          auth: sub.auth
        }
      })),
      ackCallbackUrl
    };

    const rawBody = JSON.stringify(payload);
    const totalAttempts = this.config.maxRetries + 1;
    let lastError = 'unknown_error';
    let lastStatusCode: number | undefined;

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        const signedHeaders = signRequest({
          runnerId: 'elcoder-bridge',
          secret: this.config.secret,
          method: 'POST',
          path: url.pathname,
          rawBody
        });

        const response = await this.fetchImpl(url.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...signedHeaders
          },
          body: rawBody,
          signal: AbortSignal.timeout(this.config.timeoutMs)
        });

        lastStatusCode = response.status;
        if (response.ok) {
          this.logger.info(
            {
              requestId: params.approval.id,
              attempt,
              statusCode: response.status
            },
            'n8n alert webhook dispatched'
          );
          return { sent: true, attempts: attempt, statusCode: response.status };
        }

        const bodySnippet = (await response.text().catch(() => '')).slice(0, 240);
        lastError = `HTTP ${response.status}: ${bodySnippet || response.statusText}`;

        // Do not retry 4xx errors other than 429
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }

      if (attempt < totalAttempts) {
        const delayMs = Math.min(250 * 2 ** (attempt - 1), 3000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    this.logger.error(
      {
        requestId: params.approval.id,
        attempts: totalAttempts,
        statusCode: lastStatusCode,
        error: lastError
      },
      'Failed to dispatch n8n alert webhook'
    );

    return {
      sent: false,
      attempts: totalAttempts,
      statusCode: lastStatusCode,
      error: lastError
    };
  }
}
