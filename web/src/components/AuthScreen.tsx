import { useState, type FormEvent } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export function AuthScreen() {
  const [mode, setMode] = useState<'password' | 'magic'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) return;

    setSubmitting(true);
    setError(null);
    setMessage(null);

    try {
      if (mode === 'magic') {
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: email.trim(),
          options: {
            emailRedirectTo: window.location.origin
          }
        });
        if (otpError) throw otpError;
        setMessage('Magic sign-in link sent. Open it on this device to continue.');
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password
        });
        if (signInError) throw signInError;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand__icon brand__icon--lg">
            <ShieldCheck size={24} />
          </div>
          <h1>ELcoder Approvals</h1>
          <p>Sign in with your Supabase account to review and authorize remote IDE actions.</p>
        </div>

        {!isSupabaseConfigured ? (
          <div className="auth-alert auth-alert--error">
            Missing <code>VITE_SUPABASE_URL</code> or <code>VITE_SUPABASE_ANON_KEY</code>.
            Configure your environment variables and rebuild the PWA.
          </div>
        ) : (
          <>
            <div className="segmented" role="tablist" aria-label="Sign-in method">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'password'}
                className={`segmented__btn ${mode === 'password' ? 'segmented__btn--active' : ''}`}
                onClick={() => setMode('password')}
              >
                Password
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'magic'}
                className={`segmented__btn ${mode === 'magic' ? 'segmented__btn--active' : ''}`}
                onClick={() => setMode('magic')}
              >
                <Sparkles size={13} /> Magic Link
              </button>
            </div>

            <form onSubmit={handleSubmit} className="auth-form">
              <label className="field">
                <span className="field__label">Email</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  className="field__input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                />
              </label>

              {mode === 'password' && (
                <label className="field">
                  <span className="field__label">Password</span>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    className="field__input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </label>
              )}

              {error && <div className="auth-alert auth-alert--error">{error}</div>}
              {message && <div className="auth-alert auth-alert--success">{message}</div>}

              <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
                {submitting
                  ? 'Signing in...'
                  : mode === 'magic'
                    ? 'Send Magic Link'
                    : 'Sign In'}
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
