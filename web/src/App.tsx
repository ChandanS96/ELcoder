import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { CheckCircle2, History, Inbox } from 'lucide-react';
import { ApprovalCard } from './components/ApprovalCard';
import { AuthScreen } from './components/AuthScreen';
import { ConnectionBar } from './components/ConnectionBar';
import { EditApproveSheet } from './components/EditApproveSheet';
import { Header } from './components/Header';
import { InstallBanner } from './components/InstallBanner';
import { PairRunnerSheet } from './components/PairRunnerSheet';
import { RejectSheet } from './components/RejectSheet';
import { ToastStack } from './components/ToastStack';
import { useApprovals } from './hooks/useApprovals';
import { useNetworkStatus } from './hooks/useNetworkStatus';
import { useNow } from './hooks/useNow';
import { registerServiceWorker, subscribeToWebPush } from './lib/pwa';
import { supabase } from './lib/supabase';
import type { ApprovalRequest, ToastItem } from './types/approval';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState<'pending' | 'history'>(() => {
    const param = new URLSearchParams(window.location.search).get('tab');
    return param === 'history' ? 'history' : 'pending';
  });
  const [highlightedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('request')
  );
  const [editingTarget, setEditingTarget] = useState<ApprovalRequest | null>(null);
  const [rejectingTarget, setRejectingTarget] = useState<ApprovalRequest | null>(null);
  const [showPairRunner, setShowPairRunner] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isOnline = useNetworkStatus();
  const nowMs = useNow(1000);

  const pushToast = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });

    return () => {
      subscription.subscription.unsubscribe();
    };
  }, []);

  const accessToken = session?.access_token ?? null;
  const userId = session?.user?.id ?? null;

  const {
    approvals,
    loading,
    refreshing,
    realtimeState,
    queuedCount,
    flushingQueue,
    reload,
    decide,
    flushOfflineQueue,
    triggerRetryCallback
  } = useApprovals({
    accessToken,
    userId,
    isOnline,
    onToast: pushToast
  });

  useEffect(() => {
    void registerServiceWorker(() => {
      void flushOfflineQueue();
    });
  }, [flushOfflineQueue]);

  // Deep-link scroll when arriving from WhatsApp / Web Push notification
  useEffect(() => {
    if (!highlightedId || loading) return;
    const el = document.getElementById(`approval-${highlightedId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedId, loading, approvals.length]);

  const { pendingItems, historyItems } = useMemo(() => {
    const pending: ApprovalRequest[] = [];
    const history: ApprovalRequest[] = [];
    for (const item of approvals) {
      const expiredNow =
        item.status === 'pending' && new Date(item.expiresAt).getTime() <= nowMs;
      if (item.status === 'pending' && !expiredNow && !item._pendingSync) {
        pending.push(item);
      } else {
        history.push(item);
      }
    }
    return { pendingItems: pending, historyItems: history };
  }, [approvals, nowMs]);

  const visibleItems = activeTab === 'pending' ? pendingItems : historyItems;

  const pushSupported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    Boolean(import.meta.env.VITE_VAPID_PUBLIC_KEY);

  const handleEnablePush = async () => {
    if (!accessToken) return;
    try {
      const status = await subscribeToWebPush(accessToken);
      if (status === 'subscribed') {
        pushToast('success', 'Push notifications enabled on this device');
      } else if (status === 'denied') {
        pushToast('warning', 'Notification permission denied in browser settings');
      } else {
        pushToast('info', 'Web Push is not configured on this device');
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to enable push');
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
  };

  if (!authReady) {
    return (
      <main className="auth-shell">
        <div className="loading-spinner" aria-label="Loading" />
      </main>
    );
  }

  if (!session) {
    return <AuthScreen />;
  }

  return (
    <div className="app-shell">
      <Header
        pendingCount={pendingItems.length}
        refreshing={refreshing}
        pushSupported={pushSupported}
        onRefresh={() => void reload()}
        onEnablePush={() => void handleEnablePush()}
        onOpenPairRunner={() => setShowPairRunner(true)}
        onSignOut={() => void handleSignOut()}
      />

      <ConnectionBar
        isOnline={isOnline}
        realtimeState={realtimeState}
        queuedCount={queuedCount}
        flushingQueue={flushingQueue}
        onSyncQueue={() => void flushOfflineQueue()}
      />

      <main className="app-main">
        <InstallBanner />

        <nav className="tabs" role="tablist" aria-label="Approval queues">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'pending'}
            className={`tab-btn ${activeTab === 'pending' ? 'tab-btn--active' : ''}`}
            onClick={() => setActiveTab('pending')}
          >
            <Inbox size={15} />
            <span>Pending</span>
            <span className="tab-count">{pendingItems.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            className={`tab-btn ${activeTab === 'history' ? 'tab-btn--active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={15} />
            <span>History</span>
            <span className="tab-count">{historyItems.length}</span>
          </button>
        </nav>

        {loading && approvals.length === 0 ? (
          <div className="empty-state">
            <div className="loading-spinner" />
            <p>Loading approval requests...</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="empty-state">
            <CheckCircle2 size={36} className="empty-state__icon" />
            <h2>{activeTab === 'pending' ? 'All caught up' : 'No history yet'}</h2>
            <p>
              {activeTab === 'pending'
                ? 'New IDE permission requests, commands, and diff summaries will appear here in real time.'
                : 'Completed, rejected, and expired approval decisions will be logged here.'}
            </p>
          </div>
        ) : (
          <div className="card-list">
            {visibleItems.map((item) => (
              <ApprovalCard
                key={item.id}
                approval={item}
                nowMs={nowMs}
                highlighted={item.id === highlightedId}
                onApprove={() =>
                  void decide({
                    requestId: item.id,
                    decision: 'approved'
                  })
                }
                onReject={() => setRejectingTarget(item)}
                onEditApprove={() => setEditingTarget(item)}
                onRetryCallback={() => void triggerRetryCallback(item.id)}
              />
            ))}
          </div>
        )}
      </main>

      {editingTarget && (
        <EditApproveSheet
          approval={editingTarget}
          onClose={() => setEditingTarget(null)}
          onConfirm={({ editedCommand, editedDiffSummary, decisionNote }) => {
            const target = editingTarget;
            setEditingTarget(null);
            void decide({
              requestId: target.id,
              decision: 'edited_approved',
              editedCommand,
              editedDiffSummary,
              decisionNote
            });
          }}
        />
      )}

      {rejectingTarget && (
        <RejectSheet
          approval={rejectingTarget}
          onClose={() => setRejectingTarget(null)}
          onConfirm={(decisionNote) => {
            const target = rejectingTarget;
            setRejectingTarget(null);
            void decide({
              requestId: target.id,
              decision: 'rejected',
              decisionNote
            });
          }}
        />
      )}

      {showPairRunner && accessToken && (
        <PairRunnerSheet
          accessToken={accessToken}
          onClose={() => setShowPairRunner(false)}
          onError={(msg) => pushToast('error', msg)}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
