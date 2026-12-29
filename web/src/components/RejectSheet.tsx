import { useState, type FormEvent } from 'react';
import { X, XCircle } from 'lucide-react';
import type { ApprovalRequest } from '../types/approval';

interface RejectSheetProps {
  approval: ApprovalRequest;
  onClose: () => void;
  onConfirm: (decisionNote: string | null) => void;
}

const QUICK_REASONS = [
  'Command looks destructive',
  'Run on staging first',
  'Needs code review',
  'Wrong branch or workspace'
];

export function RejectSheet({ approval, onClose, onConfirm }: RejectSheetProps) {
  const [reason, setReason] = useState('');

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm(reason.trim() || null);
  };

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Reject request">
      <div className="sheet">
        <div className="sheet__header">
          <div>
            <h2 className="sheet__title">Reject Request</h2>
            <p className="sheet__sub">{approval.title}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="sheet__body">
          <div className="chip-group">
            {QUICK_REASONS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`chip ${reason === preset ? 'chip--active' : ''}`}
                onClick={() => setReason(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          <label className="field">
            <span className="field__label">Reason (optional)</span>
            <textarea
              className="field__textarea"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Tell your local agent why this was denied..."
              maxLength={500}
            />
          </label>

          <div className="sheet__footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--danger">
              <XCircle size={16} /> Reject Request
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
