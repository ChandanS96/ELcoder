import { useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, X } from 'lucide-react';
import { pairIdeRunner } from '../lib/api';

interface PairRunnerSheetProps {
  accessToken: string;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function PairRunnerSheet({ accessToken, onClose, onError }: PairRunnerSheetProps) {
  const [runnerId, setRunnerId] = useState('dev-laptop-01');
  const [displayName, setDisplayName] = useState('Primary Dev Machine');
  const [allowedHosts, setAllowedHosts] = useState('localhost,127.0.0.1');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ runnerId: string; signingSecret: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const hosts = allowedHosts
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      const created = await pairIdeRunner(accessToken, {
        runnerId: runnerId.trim(),
        displayName: displayName.trim(),
        allowedCallbackHosts: hosts
      });
      setResult({
        runnerId: created.runner.runnerId,
        signingSecret: created.signingSecret
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to pair runner');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.signingSecret);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="sheet-backdrop" role="dialog" aria-modal="true" aria-label="Pair IDE runner">
      <div className="sheet">
        <div className="sheet__header">
          <div>
            <h2 className="sheet__title">Pair IDE Runner</h2>
            <p className="sheet__sub">Generates an AES-256-GCM encrypted HMAC-SHA256 key</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {result ? (
          <div className="sheet__body">
            <div className="auth-alert auth-alert--success">
              Runner <strong>{result.runnerId}</strong> paired. Copy this signing secret now — it will not be shown again.
            </div>
            <div className="cmd-box">
              <div className="cmd-box__header">
                <span className="cmd-box__label">
                  <KeyRound size={13} /> RUNNER_SECRET
                </span>
                <button type="button" className="copy-btn" onClick={handleCopy}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <code className="cmd-box__code">{result.signingSecret}</code>
            </div>
            <div className="sheet__footer">
              <button type="button" className="btn btn--primary btn--block" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="sheet__body">
            <label className="field">
              <span className="field__label">Runner ID</span>
              <input
                type="text"
                className="field__input field__input--mono"
                required
                pattern="[a-zA-Z0-9._-]{3,80}"
                value={runnerId}
                onChange={(e) => setRunnerId(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">Display Name</span>
              <input
                type="text"
                className="field__input"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">Allowed Callback Hosts (comma-separated)</span>
              <input
                type="text"
                className="field__input field__input--mono"
                value={allowedHosts}
                onChange={(e) => setAllowedHosts(e.target.value)}
                placeholder="localhost,127.0.0.1"
              />
            </label>
            <div className="sheet__footer">
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={submitting}>
                {submitting ? 'Pairing...' : 'Generate Key'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
