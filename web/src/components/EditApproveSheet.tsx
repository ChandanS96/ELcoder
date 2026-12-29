import { useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import type { ApprovalRequest } from '../types/approval';

interface EditApproveSheetProps {
  approval: ApprovalRequest;
  onClose: () => void;
  onConfirm: (params: {
    editedCommand: string | null;
    editedDiffSummary: string | null;
    decisionNote: string | null;
  }) => void;
}

export function EditApproveSheet({ approval, onClose, onConfirm }: EditApproveSheetProps) {
  const [command, setCommand] = useState(approval.terminalCommand ?? '');
  const [diffText, setDiffText] = useState(approval.diffSummary ?? '');
  const [note, setNote] = useState('');

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm({
      editedCommand: approval.terminalCommand !== null ? command.trim() : null,
      editedDiffSummary: approval.diffSummary !== null ? diffText : null,
      decisionNote: note.trim() || null
    });
  };

  const hasContent = Boolean(command.trim() || diffText.trim());

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Edit before approve">
      <div className="sheet">
        <div className="sheet__header">
          <div>
            <h2 className="sheet__title">Edit before Approve</h2>
            <p className="sheet__sub">{approval.title}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="sheet__body">
          {approval.terminalCommand !== null && (
            <label className="field">
              <span className="field__label">Terminal Command</span>
              <textarea
                className="field__textarea field__textarea--mono"
                rows={4}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                placeholder="Edit the command to execute..."
              />
            </label>
          )}

          {approval.diffSummary !== null && (
            <label className="field">
              <span className="field__label">Patch / Diff Summary</span>
              <textarea
                className="field__textarea field__textarea--mono"
                rows={6}
                value={diffText}
                onChange={(e) => setDiffText(e.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </label>
          )}

          <label className="field">
            <span className="field__label">Audit Note (optional)</span>
            <input
              type="text"
              className="field__input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Removed force flag, safe to run"
              maxLength={500}
            />
          </label>

          <div className="sheet__footer">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--amber" disabled={!hasContent}>
              <Check size={16} /> Apply &amp; Approve
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
