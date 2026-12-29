import type { TypedSupabaseClient } from '../lib/supabase.js';
import type {
  ApprovalEvent,
  ApprovalRequest,
  ApprovalStatus,
  CallbackStatus,
  DecideApprovalInput,
  DecisionOutcome,
  DeliveryStatus,
  DiffStats,
  IdeRunner,
  IdeRunnerWithSecret,
  IngestApprovalInput,
  NotificationDelivery,
  PushSubscriptionRecord
} from '../types/approval.js';

type Row = Record<string, any>;

function mapApprovalRow(row: Row): ApprovalRequest {
  const stats = (row.diff_stats ?? {}) as Partial<DiffStats>;
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    runnerId: String(row.runner_id),
    externalId: String(row.external_id),
    idempotencyKey: String(row.idempotency_key),
    title: String(row.title),
    projectName: String(row.project_name),
    workspacePath: row.workspace_path ?? null,
    actionType: row.action_type,
    terminalCommand: row.terminal_command ?? null,
    editedCommand: row.edited_command ?? null,
    diffSummary: row.diff_summary ?? null,
    editedDiffSummary: row.edited_diff_summary ?? null,
    diffStats: {
      filesChanged: Number(stats.filesChanged ?? 0),
      additions: Number(stats.additions ?? 0),
      deletions: Number(stats.deletions ?? 0)
    },
    riskLevel: row.risk_level,
    status: row.status,
    decisionNote: row.decision_note ?? null,
    decidedBy: row.decided_by ?? null,
    decidedAt: row.decided_at ?? null,
    decisionIdempotencyKey: row.decision_idempotency_key ?? null,
    expiresAt: String(row.expires_at),
    callbackUrl: row.callback_url ?? null,
    callbackStatus: row.callback_status,
    callbackAttempts: Number(row.callback_attempts ?? 0),
    callbackDeliveredAt: row.callback_delivered_at ?? null,
    callbackLastError: row.callback_last_error ?? null,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function mapEventRow(row: Row): ApprovalEvent {
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    ownerId: String(row.owner_id),
    eventType: String(row.event_type),
    actorType: row.actor_type,
    actorId: String(row.actor_id),
    payload: (row.payload ?? {}) as Record<string, unknown>,
    createdAt: String(row.created_at)
  };
}

function mapDeliveryRow(row: Row): NotificationDelivery {
  return {
    id: String(row.id),
    requestId: String(row.request_id),
    ownerId: String(row.owner_id),
    channel: row.channel,
    provider: String(row.provider),
    status: row.status,
    providerMessageId: row.provider_message_id ?? null,
    attempts: Number(row.attempts ?? 0),
    lastError: row.last_error ?? null,
    sentAt: row.sent_at ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function mapRunnerRow(row: Row): IdeRunner {
  return {
    id: String(row.id),
    runnerId: String(row.runner_id),
    ownerId: String(row.owner_id),
    displayName: String(row.display_name),
    allowedCallbackHosts: Array.isArray(row.allowed_callback_hosts)
      ? row.allowed_callback_hosts.map(String)
      : [],
    isActive: Boolean(row.is_active),
    lastSeenAt: row.last_seen_at ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function mapRunnerWithSecretRow(row: Row): IdeRunnerWithSecret {
  return {
    ...mapRunnerRow(row),
    signingSecretEncrypted: String(row.signing_secret_encrypted),
    secretKeyVersion: Number(row.secret_key_version ?? 1)
  };
}

function mapPushSubscriptionRow(row: Row): PushSubscriptionRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    userAgent: row.user_agent ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

export interface ApprovalRepository {
  ping(): Promise<void>;
  getRunnerByRunnerId(runnerId: string): Promise<IdeRunnerWithSecret | null>;
  listRunnersForUser(userClient: TypedSupabaseClient): Promise<IdeRunner[]>;
  createRunner(params: {
    ownerId: string;
    runnerId: string;
    displayName: string;
    signingSecretEncrypted: string;
    allowedCallbackHosts: string[];
  }): Promise<IdeRunner>;
  touchRunnerLastSeen(runnerId: string): Promise<void>;
  consumeNonce(runnerId: string, nonce: string, ttlSeconds: number): Promise<boolean>;

  findApprovalByRunnerIdempotency(
    runnerId: string,
    idempotencyKey: string
  ): Promise<ApprovalRequest | null>;
  createApproval(params: {
    ownerId: string;
    input: IngestApprovalInput;
    expiresAt: string;
  }): Promise<ApprovalRequest>;
  getApprovalByIdAdmin(requestId: string): Promise<ApprovalRequest | null>;
  getApprovalByIdForUser(
    userClient: TypedSupabaseClient,
    requestId: string
  ): Promise<{
    request: ApprovalRequest;
    events: ApprovalEvent[];
    deliveries: NotificationDelivery[];
  } | null>;
  listApprovalsForUser(
    userClient: TypedSupabaseClient,
    params: { status?: ApprovalStatus | 'history'; limit: number }
  ): Promise<ApprovalRequest[]>;

  decideApprovalForUser(
    userClient: TypedSupabaseClient,
    input: DecideApprovalInput
  ): Promise<DecisionOutcome>;
  expireOverdueApprovals(limit?: number): Promise<ApprovalRequest[]>;

  recordEvent(params: {
    requestId: string;
    ownerId: string;
    eventType: string;
    actorType: 'runner' | 'user' | 'system' | 'n8n';
    actorId: string;
    payload?: Record<string, unknown>;
  }): Promise<void>;

  updateCallbackState(params: {
    requestId: string;
    status: CallbackStatus;
    attempts: number;
    deliveredAt?: string | null;
    lastError?: string | null;
  }): Promise<ApprovalRequest>;

  upsertNotificationDelivery(params: {
    requestId: string;
    ownerId: string;
    channel: NotificationDelivery['channel'];
    provider: string;
    status: DeliveryStatus;
    providerMessageId?: string | null;
    attempts?: number;
    lastError?: string | null;
    sentAt?: string | null;
  }): Promise<NotificationDelivery>;

  listPushSubscriptionsForOwner(ownerId: string): Promise<PushSubscriptionRecord[]>;
  upsertPushSubscriptionForUser(
    userClient: TypedSupabaseClient,
    params: {
      ownerId: string;
      endpoint: string;
      p256dh: string;
      auth: string;
      userAgent?: string | null;
    }
  ): Promise<PushSubscriptionRecord>;
  deletePushSubscriptionForUser(
    userClient: TypedSupabaseClient,
    endpoint: string
  ): Promise<void>;
}

export class SupabaseApprovalRepository implements ApprovalRepository {
  constructor(private readonly adminClient: TypedSupabaseClient) {}

  async ping(): Promise<void> {
    const { error } = await this.adminClient
      .from('approval_requests')
      .select('id', { head: true, count: 'exact' })
      .limit(1);
    if (error) throw error;
  }

  async getRunnerByRunnerId(runnerId: string): Promise<IdeRunnerWithSecret | null> {
    const { data, error } = await this.adminClient
      .from('ide_runners')
      .select('*')
      .eq('runner_id', runnerId)
      .maybeSingle();
    if (error) throw error;
    return data ? mapRunnerWithSecretRow(data) : null;
  }

  async listRunnersForUser(userClient: TypedSupabaseClient): Promise<IdeRunner[]> {
    const { data, error } = await userClient
      .from('ide_runners')
      .select('id, runner_id, owner_id, display_name, allowed_callback_hosts, is_active, last_seen_at, created_at, updated_at')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map(mapRunnerRow);
  }

  async createRunner(params: {
    ownerId: string;
    runnerId: string;
    displayName: string;
    signingSecretEncrypted: string;
    allowedCallbackHosts: string[];
  }): Promise<IdeRunner> {
    const { data, error } = await this.adminClient
      .from('ide_runners')
      .insert({
        owner_id: params.ownerId,
        runner_id: params.runnerId,
        display_name: params.displayName,
        signing_secret_encrypted: params.signingSecretEncrypted,
        allowed_callback_hosts: params.allowedCallbackHosts
      })
      .select('id, runner_id, owner_id, display_name, allowed_callback_hosts, is_active, last_seen_at, created_at, updated_at')
      .single();
    if (error) throw error;
    return mapRunnerRow(data);
  }

  async touchRunnerLastSeen(runnerId: string): Promise<void> {
    const { error } = await this.adminClient
      .from('ide_runners')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('runner_id', runnerId);
    if (error) throw error;
  }

  async consumeNonce(runnerId: string, nonce: string, ttlSeconds: number): Promise<boolean> {
    const { data, error } = await this.adminClient.rpc('consume_webhook_nonce', {
      p_runner_id: runnerId,
      p_nonce: nonce,
      p_ttl_seconds: ttlSeconds
    });
    if (error) throw error;
    return Boolean(data);
  }

  async findApprovalByRunnerIdempotency(
    runnerId: string,
    idempotencyKey: string
  ): Promise<ApprovalRequest | null> {
    const { data, error } = await this.adminClient
      .from('approval_requests')
      .select('*')
      .eq('runner_id', runnerId)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();
    if (error) throw error;
    return data ? mapApprovalRow(data) : null;
  }

  async createApproval(params: {
    ownerId: string;
    input: IngestApprovalInput;
    expiresAt: string;
  }): Promise<ApprovalRequest> {
    const { data, error } = await this.adminClient
      .from('approval_requests')
      .insert({
        owner_id: params.ownerId,
        runner_id: params.input.runnerId,
        external_id: params.input.externalId,
        idempotency_key: params.input.idempotencyKey,
        title: params.input.title,
        project_name: params.input.projectName,
        workspace_path: params.input.workspacePath ?? null,
        action_type: params.input.actionType,
        terminal_command: params.input.terminalCommand ?? null,
        diff_summary: params.input.diffSummary ?? null,
        diff_stats: params.input.diffStats ?? { filesChanged: 0, additions: 0, deletions: 0 },
        risk_level: params.input.riskLevel,
        status: 'pending',
        expires_at: params.expiresAt,
        callback_url: params.input.callbackUrl ?? null,
        callback_status: params.input.callbackUrl ? 'pending' : 'not_required',
        metadata: params.input.metadata ?? {}
      })
      .select('*')
      .single();
    if (error) throw error;
    return mapApprovalRow(data);
  }

  async getApprovalByIdAdmin(requestId: string): Promise<ApprovalRequest | null> {
    const { data, error } = await this.adminClient
      .from('approval_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();
    if (error) throw error;
    return data ? mapApprovalRow(data) : null;
  }

  async getApprovalByIdForUser(
    userClient: TypedSupabaseClient,
    requestId: string
  ): Promise<{
    request: ApprovalRequest;
    events: ApprovalEvent[];
    deliveries: NotificationDelivery[];
  } | null> {
    const { data: reqRow, error: reqErr } = await userClient
      .from('approval_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();
    if (reqErr) throw reqErr;
    if (!reqRow) return null;

    const [{ data: eventRows, error: evErr }, { data: deliveryRows, error: delErr }] =
      await Promise.all([
        userClient
          .from('approval_events')
          .select('*')
          .eq('request_id', requestId)
          .order('created_at', { ascending: true }),
        userClient
          .from('notification_deliveries')
          .select('*')
          .eq('request_id', requestId)
          .order('created_at', { ascending: false })
      ]);

    if (evErr) throw evErr;
    if (delErr) throw delErr;

    return {
      request: mapApprovalRow(reqRow),
      events: (eventRows ?? []).map(mapEventRow),
      deliveries: (deliveryRows ?? []).map(mapDeliveryRow)
    };
  }

  async listApprovalsForUser(
    userClient: TypedSupabaseClient,
    params: { status?: ApprovalStatus | 'history'; limit: number }
  ): Promise<ApprovalRequest[]> {
    let query = userClient
      .from('approval_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(params.limit, 1), 100));

    if (params.status === 'history') {
      query = query.neq('status', 'pending');
    } else if (params.status) {
      query = query.eq('status', params.status);
    }

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []).map(mapApprovalRow);
  }

  async decideApprovalForUser(
    userClient: TypedSupabaseClient,
    input: DecideApprovalInput
  ): Promise<DecisionOutcome> {
    const { data, error } = await userClient.rpc('decide_approval_request', {
      p_request_id: input.requestId,
      p_decision: input.decision,
      p_idempotency_key: input.idempotencyKey,
      p_decision_note: input.decisionNote ?? null,
      p_edited_command: input.editedCommand ?? null,
      p_edited_diff_summary: input.editedDiffSummary ?? null
    });
    if (error) throw error;

    const payload = (data ?? {}) as { outcome?: DecisionOutcome['outcome']; request?: Row };
    return {
      outcome: payload.outcome ?? 'not_found',
      request: payload.request ? mapApprovalRow(payload.request) : undefined
    };
  }

  async expireOverdueApprovals(limit: number = 100): Promise<ApprovalRequest[]> {
    const { data, error } = await this.adminClient.rpc('expire_overdue_approvals', {
      p_limit: limit
    });
    if (error) throw error;
    return Array.isArray(data) ? data.map(mapApprovalRow) : [];
  }

  async recordEvent(params: {
    requestId: string;
    ownerId: string;
    eventType: string;
    actorType: 'runner' | 'user' | 'system' | 'n8n';
    actorId: string;
    payload?: Record<string, unknown>;
  }): Promise<void> {
    const { error } = await this.adminClient.from('approval_events').insert({
      request_id: params.requestId,
      owner_id: params.ownerId,
      event_type: params.eventType,
      actor_type: params.actorType,
      actor_id: params.actorId,
      payload: params.payload ?? {}
    });
    if (error) throw error;
  }

  async updateCallbackState(params: {
    requestId: string;
    status: CallbackStatus;
    attempts: number;
    deliveredAt?: string | null;
    lastError?: string | null;
  }): Promise<ApprovalRequest> {
    const { data, error } = await this.adminClient
      .from('approval_requests')
      .update({
        callback_status: params.status,
        callback_attempts: params.attempts,
        callback_delivered_at: params.deliveredAt ?? null,
        callback_last_error: params.lastError ?? null
      })
      .eq('id', params.requestId)
      .select('*')
      .single();
    if (error) throw error;
    return mapApprovalRow(data);
  }

  async upsertNotificationDelivery(params: {
    requestId: string;
    ownerId: string;
    channel: NotificationDelivery['channel'];
    provider: string;
    status: DeliveryStatus;
    providerMessageId?: string | null;
    attempts?: number;
    lastError?: string | null;
    sentAt?: string | null;
  }): Promise<NotificationDelivery> {
    const { data, error } = await this.adminClient
      .from('notification_deliveries')
      .upsert(
        {
          request_id: params.requestId,
          owner_id: params.ownerId,
          channel: params.channel,
          provider: params.provider,
          status: params.status,
          provider_message_id: params.providerMessageId ?? null,
          attempts: params.attempts ?? 1,
          last_error: params.lastError ?? null,
          sent_at: params.sentAt ?? null
        },
        { onConflict: 'request_id,channel' }
      )
      .select('*')
      .single();
    if (error) throw error;
    return mapDeliveryRow(data);
  }

  async listPushSubscriptionsForOwner(ownerId: string): Promise<PushSubscriptionRecord[]> {
    const { data, error } = await this.adminClient
      .from('push_subscriptions')
      .select('*')
      .eq('owner_id', ownerId);
    if (error) throw error;
    return (data ?? []).map(mapPushSubscriptionRow);
  }

  async upsertPushSubscriptionForUser(
    userClient: TypedSupabaseClient,
    params: {
      ownerId: string;
      endpoint: string;
      p256dh: string;
      auth: string;
      userAgent?: string | null;
    }
  ): Promise<PushSubscriptionRecord> {
    const { data, error } = await userClient
      .from('push_subscriptions')
      .upsert(
        {
          owner_id: params.ownerId,
          endpoint: params.endpoint,
          p256dh: params.p256dh,
          auth: params.auth,
          user_agent: params.userAgent ?? null
        },
        { onConflict: 'endpoint' }
      )
      .select('*')
      .single();
    if (error) throw error;
    return mapPushSubscriptionRow(data);
  }

  async deletePushSubscriptionForUser(
    userClient: TypedSupabaseClient,
    endpoint: string
  ): Promise<void> {
    const { error } = await userClient
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', endpoint);
    if (error) throw error;
  }
}
