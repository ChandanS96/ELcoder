import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null;

/**
 * Maps a raw Supabase Realtime `approval_requests` row (snake_case)
 * into our frontend camelCase `ApprovalRequest` model.
 */
export function mapRealtimeApprovalRow(row: Record<string, any>) {
  const stats = (row.diff_stats ?? {}) as Record<string, unknown>;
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
