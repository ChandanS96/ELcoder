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

export type DeliveryStatus = 'pending' | 'sent' | 'delivered' | 'failed';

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
}

export interface ApprovalEvent {
  id: string;
  requestId: string;
  ownerId: string;
  eventType: string;
  actorType: 'runner' | 'user' | 'system' | 'n8n';
  actorId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationDelivery {
  id: string;
  requestId: string;
  ownerId: string;
  channel: 'n8n_dispatch' | 'whatsapp' | 'web_push' | 'sms' | 'email';
  provider: string;
  status: DeliveryStatus;
  providerMessageId: string | null;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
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

export interface IdeRunnerWithSecret extends IdeRunner {
  signingSecretEncrypted: string;
  secretKeyVersion: number;
}

export interface PushSubscriptionRecord {
  id: string;
  ownerId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IngestApprovalInput {
  runnerId: string;
  externalId: string;
  idempotencyKey: string;
  title: string;
  projectName: string;
  workspacePath?: string | null;
  actionType: ActionType;
  terminalCommand?: string | null;
  diffSummary?: string | null;
  diffStats?: DiffStats;
  riskLevel: RiskLevel;
  ttlSeconds?: number;
  callbackUrl?: string | null;
  metadata?: Record<string, unknown>;
}

export interface DecideApprovalInput {
  requestId: string;
  decision: 'approved' | 'rejected' | 'edited_approved';
  idempotencyKey: string;
  decisionNote?: string | null;
  editedCommand?: string | null;
  editedDiffSummary?: string | null;
}

export interface DecisionOutcome {
  outcome:
    | 'decided'
    | 'idempotent_replay'
    | 'conflict'
    | 'expired'
    | 'not_found'
    | 'unauthorized'
    | 'invalid_decision'
    | 'invalid_idempotency_key';
  request?: ApprovalRequest;
}

export interface IdeCallbackPayload {
  event: 'approval.decided' | 'approval.expired';
  requestId: string;
  externalId: string;
  runnerId: string;
  status: ApprovalStatus;
  decisionIdempotencyKey: string | null;
  terminalCommand: string | null;
  editedCommand: string | null;
  diffSummary: string | null;
  editedDiffSummary: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  expiresAt: string;
  deliveredAt: string;
}

export interface RealtimeMessage {
  event:
    | 'approval.created'
    | 'approval.updated'
    | 'approval.expired'
    | 'delivery.updated'
    | 'callback.updated';
  id: string;
  timestamp: string;
  data: Record<string, unknown>;
}
