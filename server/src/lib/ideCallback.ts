import { signRequest } from './crypto.js';
import type { AppLogger } from './logger.js';
import type { ApprovalRequest, IdeCallbackPayload } from '../types/approval.js';

export interface CallbackDeliveryResult {
  delivered: boolean;
  attempts: number;
  statusCode?: number;
  error?: string;
}

export interface IdeCallbackConfig {
  allowedHosts: string[];
  allowHttpLocalhost: boolean;
  timeoutMs: number;
  maxRetries: number;
}

function isLocalhostHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

/**
 * Validates callback URL against SSRF rules and explicit host allowlists.
 */
export function validateCallbackUrl(
  rawUrl: string,
  allowedHosts: string[],
  allowHttpLocalhost: boolean,
  runnerAllowedHosts: string[] = []
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid callback URL format');
  }

  const hostname = parsed.hostname.toLowerCase();
  const isHttps = parsed.protocol === 'https:';
  const isAllowedLocalHttp =
    parsed.protocol === 'http:' && allowHttpLocalhost && isLocalhostHost(hostname);

  if (!isHttps && !isAllowedLocalHttp) {
    throw new Error('Callback URL must use HTTPS (or HTTP localhost when explicitly enabled)');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Callback URL must not contain embedded credentials');
  }

  const combinedAllowed = new Set(
    [...allowedHosts, ...runnerAllowedHosts].map((h) => h.trim().toLowerCase()).filter(Boolean)
  );

  if (combinedAllowed.size === 0 || !combinedAllowed.has(hostname)) {
    throw new Error(`Callback host "${hostname}" is not in the allowlist`);
  }

  return parsed;
}

export function buildIdeCallbackPayload(approval: ApprovalRequest): IdeCallbackPayload {
  return {
    event: approval.status === 'expired' ? 'approval.expired' : 'approval.decided',
    requestId: approval.id,
    externalId: approval.externalId,
    runnerId: approval.runnerId,
    status: approval.status,
    decisionIdempotencyKey: approval.decisionIdempotencyKey,
    terminalCommand: approval.terminalCommand,
    editedCommand: approval.editedCommand,
    diffSummary: approval.diffSummary,
    editedDiffSummary: approval.editedDiffSummary,
    decisionNote: approval.decisionNote,
    decidedBy: approval.decidedBy,
    decidedAt: approval.decidedAt,
    expiresAt: approval.expiresAt,
    deliveredAt: new Date().toISOString()
  };
}

export class IdeCallbackDispatcher {
  constructor(
    private readonly config: IdeCallbackConfig,
    private readonly logger: AppLogger,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async deliverDecision(params: {
    approval: ApprovalRequest;
    runnerSecret: string;
    runnerAllowedHosts: string[];
  }): Promise<CallbackDeliveryResult> {
    if (!params.approval.callbackUrl) {
      return { delivered: false, attempts: 0, error: 'no_callback_url' };
    }

    let url: URL;
    try {
      url = validateCallbackUrl(
        params.approval.callbackUrl,
        this.config.allowedHosts,
        this.config.allowHttpLocalhost,
        params.runnerAllowedHosts
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'invalid_callback_url';
      this.logger.warn(
        { requestId: params.approval.id, callbackUrl: params.approval.callbackUrl, error: message },
        'Blocked IDE callback URL by SSRF policy'
      );
      return { delivered: false, attempts: 0, error: message };
    }

    const payload = buildIdeCallbackPayload(params.approval);
    const rawBody = JSON.stringify(payload);
    const totalAttempts = this.config.maxRetries + 1;
    let lastError = 'unknown_error';
    let lastStatusCode: number | undefined;

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        const signedHeaders = signRequest({
          runnerId: params.approval.runnerId,
          secret: params.runnerSecret,
          method: 'POST',
          path: url.pathname,
          rawBody
        });

        const idempotencyKey =
          params.approval.decisionIdempotencyKey ?? `${params.approval.id}:${params.approval.status}`;

        const response = await this.fetchImpl(url.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-elcoder-idempotency-key': idempotencyKey,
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
              runnerId: params.approval.runnerId,
              status: params.approval.status,
              attempt
            },
            'IDE callback delivered'
          );
          return { delivered: true, attempts: attempt, statusCode: response.status };
        }

        const snippet = (await response.text().catch(() => '')).slice(0, 240);
        lastError = `HTTP ${response.status}: ${snippet || response.statusText}`;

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
        runnerId: params.approval.runnerId,
        attempts: totalAttempts,
        statusCode: lastStatusCode,
        error: lastError
      },
      'IDE callback delivery failed'
    );

    return {
      delivered: false,
      attempts: totalAttempts,
      statusCode: lastStatusCode,
      error: lastError
    };
  }
}
