import { Bell, LogOut, Plus, RefreshCw, ShieldCheck } from 'lucide-react';

interface HeaderProps {
  pendingCount: number;
  refreshing: boolean;
  pushSupported: boolean;
  onRefresh: () => void;
  onEnablePush: () => void;
  onOpenPairRunner: () => void;
  onSignOut: () => void;
}

export function Header({
  pendingCount,
  refreshing,
  pushSupported,
  onRefresh,
  onEnablePush,
  onOpenPairRunner,
  onSignOut
}: HeaderProps) {
  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand__icon">
          <ShieldCheck size={19} />
        </div>
        <div>
          <div className="brand__row">
            <h1 className="brand__title">ELcoder</h1>
            {pendingCount > 0 && (
              <span className="brand__badge" aria-label={`${pendingCount} pending`}>
                {pendingCount}
              </span>
            )}
          </div>
          <p className="brand__sub">Remote IDE Approval Bridge</p>
        </div>
      </div>

      <div className="header-actions">
        {pushSupported && (
          <button
            type="button"
            className="icon-btn"
            onClick={onEnablePush}
            aria-label="Enable push notifications"
            title="Enable push alerts"
          >
            <Bell size={17} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={onOpenPairRunner}
          aria-label="Pair IDE runner"
          title="Pair IDE runner"
        >
          <Plus size={18} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label="Refresh approvals"
          title="Refresh"
        >
          <RefreshCw size={17} className={refreshing ? 'spin' : ''} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onSignOut}
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut size={17} />
        </button>
      </div>
    </header>
  );
}
