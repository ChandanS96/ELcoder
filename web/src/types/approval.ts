export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'edited_approved'
  | 'expired';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ActionType =
  | 'terminal_command'
  | 'file_patch'
  | 'permission_request'
  | 'composite';

export type CallbackStatus = 'not_required' | 'pending' | 'delivered' | 'failed';

export interface DiffStats {
  filesChanged: number;
  additions: number;
  deletions: number;
}

export interface ApprovalRequest {
  id: string;
  ownerId: string;
  runnerId: string;
  externalId: string;
  idempotencyKey: string;
  title: string;
  projectName: string;
  workspacePath: string | null;
  actionType: ActionType;
  terminalCommand: string | null;
  editedCommand: string | null;
  diffSummary: string | null;
  editedDiffSummary: string | null;
  diffStats: DiffStats;
  riskLevel: RiskLevel;
  status: ApprovalStatus;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionIdempotencyKey: string | null;
  expiresAt: string;
  callbackUrl: string | null;
  callbackStatus: CallbackStatus;
  callbackAttempts: number;
  callbackDeliveredAt: string | null;
  callbackLastError: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  /** Client-only marker when an action is optimistically applied or queued offline */
  _pendingSync?: boolean;
  _optimistic?: boolean;
}

export interface ApprovalDecisionPayload {
  requestId: string;
  decision: 'approved' | 'rejected' | 'edited_approved';
  idempotencyKey: string;
  decisionNote?: string | null;
  editedCommand?: string | null;
  editedDiffSummary?: string | null;
}

export interface QueuedDecision extends ApprovalDecisionPayload {
  queuedAt: number;
  attempts: number;
  lastError?: string;
}

export interface IdeRunner {
  id: string;
  runnerId: string;
  ownerId: string;
  displayName: string;
  allowedCallbackHosts: string[];
  isActive: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info' | 'warning';
  message: string;
}
