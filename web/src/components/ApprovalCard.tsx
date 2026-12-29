import { useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  FolderGit2,
  Pencil,
  RotateCw,
  Terminal,
  XCircle
} from 'lucide-react';
import { DiffViewer } from './DiffViewer';
import type { ApprovalRequest } from '../types/approval';

interface ApprovalCardProps {
  approval: ApprovalRequest;
  nowMs: number;
  highlighted?: boolean;
  onApprove: () => void;
  onReject: () => void;
  onEditApprove: () => void;
  onRetryCallback: () => void;
}

function formatCountdown(remainingMs: number): string {
  if (remainingMs <= 0) return 'Expired';
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatStatusLabel(status: ApprovalRequest['status']): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'rejected':
      return 'Rejected';
    case 'edited_approved':
      return 'Edited & Approved';
    case 'expired':
      return 'Expired';
    default:
      return 'Pending';
  }
}

export function ApprovalCard({
  approval,
  nowMs,
  highlighted = false,
  onApprove,
  onReject,
  onEditApprove,
  onRetryCallback
}: ApprovalCardProps) {
  const [copied, setCopied] = useState(false);

  const expiresMs = new Date(approval.expiresAt).getTime();
  const remainingMs = expiresMs - nowMs;
  const isExpired = approval.status === 'expired' || (approval.status === 'pending' && remainingMs <= 0);
  const isActionable = approval.status === 'pending' && !isExpired;
  const isUrgent = isActionable && remainingMs <= 60_000;

  const displayedCommand = approval.editedCommand ?? approval.terminalCommand;
  const displayedDiff = approval.editedDiffSummary ?? approval.diffSummary;

  const handleCopyCommand = async () => {
    if (!displayedCommand) return;
    try {
      await navigator.clipboard.writeText(displayedCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard permission failure
    }
  };

  return (
    <article
      id={`approval-${approval.id}`}
      className={`approval-card ${highlighted ? 'approval-card--highlighted' : ''} ${
        approval._pendingSync ? 'approval-card--queued' : ''
      }`}
    >
      <div className="approval-card__top">
        <div className="badge-row">
          <span className={`risk-badge risk-badge--${approval.riskLevel}`}>
            {approval.riskLevel}
          </span>
          <span className={`status-pill status-pill--${isExpired && approval.status === 'pending' ? 'expired' : approval.status}`}>
            {approval._pendingSync ? 'Queued Offline' : formatStatusLabel(isExpired && approval.status === 'pending' ? 'expired' : approval.status)}
          </span>
        </div>

        {isActionable ? (
          <span className={`ttl-pill ${isUrgent ? 'ttl-pill--urgent' : ''}`}>
            <Clock size={12} />
            {formatCountdown(remainingMs)}
          </span>
        ) : (
          <span className="time-meta">
            {new Date(approval.decidedAt ?? approval.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        )}
      </div>

      <h2 className="approval-card__title">{approval.title}</h2>

      <div className="meta-row">
        <span className="meta-item">
          <FolderGit2 size={13} />
          {approval.projectName}
        </span>
        <span className="meta-sep">•</span>
        <span className="meta-item meta-mono">{approval.runnerId}</span>
      </div>

      {approval.workspacePath && (
        <div className="workspace-path">{approval.workspacePath}</div>
      )}

      {displayedCommand && (
        <section className="cmd-box" aria-label="Terminal command">
          <div className="cmd-box__header">
            <span className="cmd-box__label">
              <Terminal size={13} />
              {approval.editedCommand ? 'Edited Command' : 'Terminal Command'}
            </span>
            <button
              type="button"
              className="copy-btn"
              onClick={handleCopyCommand}
              aria-label="Copy command"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <code className="cmd-box__code">$ {displayedCommand}</code>
        </section>
      )}

      {displayedDiff && (
        <DiffViewer
          diff={displayedDiff}
          stats={approval.diffStats}
          edited={Boolean(approval.editedDiffSummary)}
        />
      )}

      {approval.decisionNote && (
        <div className="decision-note">
          <strong>Note:</strong> {approval.decisionNote}
        </div>
      )}

      {isActionable ? (
        <div className="action-bar">
          <button type="button" className="btn btn--danger action-btn" onClick={onReject}>
            <XCircle size={17} />
            <span>Reject</span>
          </button>
          <button
            type="button"
            className="btn btn--amber action-btn"
            onClick={onEditApprove}
          >
            <Pencil size={16} />
            <span>Edit</span>
          </button>
          <button type="button" className="btn btn--approve action-btn" onClick={onApprove}>
            <Check size={18} />
            <span>Approve</span>
          </button>
        </div>
      ) : (
        approval.callbackUrl && (
          <div className="callback-row">
            <span className={`callback-status callback-status--${approval.callbackStatus}`}>
              IDE Callback: {approval.callbackStatus}
              {approval.callbackAttempts > 0 ? ` (${approval.callbackAttempts} try)` : ''}
            </span>
            {approval.callbackStatus === 'failed' && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onRetryCallback}>
                <RotateCw size={13} /> Retry
              </button>
            )}
          </div>
        )
      )}
    </article>
  );
}
