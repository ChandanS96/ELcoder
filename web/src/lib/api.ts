import type {
  ApprovalDecisionPayload,
  ApprovalRequest,
  IdeRunner
} from '../types/approval';

const API_BASE_URL = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'http://localhost:8080'
).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function apiRequest<T>(
  path: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers ?? {})
    }
  });

  const text = await response.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `HTTP ${response.status} ${response.statusText}`,
      json?.error?.details
    );
  }

  return json as T;
}

export async function fetchApprovals(
  accessToken: string,
  status?: 'pending' | 'history'
): Promise<ApprovalRequest[]> {
  const query = status ? `?status=${encodeURIComponent(status)}&limit=100` : '?limit=100';
  const data = await apiRequest<{ approvals: ApprovalRequest[] }>(
    `/api/v1/approvals${query}`,
    accessToken
  );
  return data.approvals;
}

export async function submitDecision(
  accessToken: string,
  payload: ApprovalDecisionPayload
): Promise<{ approval: ApprovalRequest; idempotentReplay: boolean }> {
  return apiRequest<{ approval: ApprovalRequest; idempotentReplay: boolean }>(
    `/api/v1/approvals/${encodeURIComponent(payload.requestId)}/decision`,
    accessToken,
    {
      method: 'POST',
      headers: {
        'Idempotency-Key': payload.idempotencyKey
      },
      body: JSON.stringify({
        decision: payload.decision,
        idempotencyKey: payload.idempotencyKey,
        decisionNote: payload.decisionNote ?? null,
        editedCommand: payload.editedCommand ?? null,
        editedDiffSummary: payload.editedDiffSummary ?? null
      })
    }
  );
}

export async function retryCallback(
  accessToken: string,
  requestId: string
): Promise<ApprovalRequest> {
  const data = await apiRequest<{ approval: ApprovalRequest }>(
    `/api/v1/approvals/${encodeURIComponent(requestId)}/retry-callback`,
    accessToken,
    { method: 'POST' }
  );
  return data.approval;
}

export async function fetchStreamTicket(accessToken: string): Promise<string> {
  const data = await apiRequest<{ ticket: string; expiresInSeconds: number }>(
    '/api/v1/stream/ticket',
    accessToken,
    { method: 'POST' }
  );
  return data.ticket;
}

export function buildStreamUrl(ticket: string): string {
  return `${API_BASE_URL}/api/v1/stream?ticket=${encodeURIComponent(ticket)}`;
}

export async function fetchRunners(accessToken: string): Promise<IdeRunner[]> {
  const data = await apiRequest<{ runners: IdeRunner[] }>('/api/v1/runners', accessToken);
  return data.runners;
}

export async function pairIdeRunner(
  accessToken: string,
  params: { runnerId: string; displayName: string; allowedCallbackHosts: string[] }
): Promise<{ runner: IdeRunner; signingSecret: string }> {
  return apiRequest<{ runner: IdeRunner; signingSecret: string }>(
    '/api/v1/runners',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(params)
    }
  );
}

export async function savePushSubscription(
  accessToken: string,
  subscription: PushSubscriptionJSON
): Promise<void> {
  await apiRequest('/api/v1/push/subscribe', accessToken, {
    method: 'POST',
    body: JSON.stringify(subscription)
  });
}

export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504;
  }
  return error instanceof TypeError;
}
