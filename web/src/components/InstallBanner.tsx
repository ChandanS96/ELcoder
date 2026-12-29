import { Download, Share, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isIosSafari, isStandaloneMode } from '../lib/pwa';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'elcoder_install_banner_dismissed';

export function InstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (isStandaloneMode() || dismissed) return;

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    if (isIosSafari()) {
      setShowIosHint(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, [dismissed]);

  const handleDismiss = () => {
    setDismissed(true);
    setDeferredPrompt(null);
    setShowIosHint(false);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      handleDismiss();
    } else {
      setDeferredPrompt(null);
    }
  };

  if (dismissed || isStandaloneMode() || (!deferredPrompt && !showIosHint)) {
    return null;
  }

  return (
    <div className="install-banner">
      <div className="install-banner__content">
        <div className="install-banner__title">Install ELcoder on Home Screen</div>
        {deferredPrompt ? (
          <p className="install-banner__text">
            One-tap native launch, offline queueing, and instant approval alerts.
          </p>
        ) : (
          <p className="install-banner__text">
            In Safari, tap <Share size={13} className="inline-icon" /> Share then{' '}
            <strong>Add to Home Screen</strong>.
          </p>
        )}
      </div>
      <div className="install-banner__actions">
        {deferredPrompt && (
          <button type="button" className="btn btn--primary btn--sm" onClick={handleInstall}>
            <Download size={14} /> Install
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={handleDismiss}
          aria-label="Dismiss install banner"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
