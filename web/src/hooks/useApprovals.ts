import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  buildStreamUrl,
  fetchApprovals,
  fetchStreamTicket,
  isNetworkError,
  retryCallback,
  submitDecision
} from '../lib/api';
import {
  enqueueDecision,
  listQueuedDecisions,
  removeQueuedDecision,
  updateQueuedDecisionAttempt
} from '../lib/offlineQueue';
import { mapRealtimeApprovalRow, supabase } from '../lib/supabase';
import type {
  ApprovalDecisionPayload,
  ApprovalRequest,
  ToastItem
} from '../types/approval';

export type RealtimeState = 'connecting' | 'connected' | 'disconnected';

interface UseApprovalsOptions {
  accessToken: string | null;
  userId: string | null;
  isOnline: boolean;
  onToast: (tone: ToastItem['tone'], message: string) => void;
}

function upsertApproval(list: ApprovalRequest[], incoming: ApprovalRequest): ApprovalRequest[] {
  const index = list.findIndex((item) => item.id === incoming.id);
  if (index === -1) {
    return [incoming, ...list].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }
  const next = [...list];
  next[index] = incoming;
  return next;
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui-${crypto.randomUUID()}`;
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function useApprovals({ accessToken, userId, isOnline, onToast }: UseApprovalsOptions) {
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [realtimeState, setRealtimeState] = useState<RealtimeState>('disconnected');
  const [queuedCount, setQueuedCount] = useState(0);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const isFlushingRef = useRef(false);

  const refreshQueueCount = useCallback(async () => {
    try {
      const queued = await listQueuedDecisions();
      setQueuedCount(queued.length);
      return queued;
    } catch {
      return [];
    }
  }, []);

  const loadApprovals = useCallback(
    async (silent = false) => {
      if (!accessToken) return;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const fetched = await fetchApprovals(accessToken);
        const queued = await refreshQueueCount();
        const queuedById = new Map(queued.map((q) => [q.requestId, q]));

        const merged = fetched.map((item) => {
          const pendingAction = queuedById.get(item.id);
          if (!pendingAction) return item;
          return {
            ...item,
            status: pendingAction.decision,
            decisionNote: pendingAction.decisionNote ?? item.decisionNote,
            editedCommand: pendingAction.editedCommand ?? item.editedCommand,
            editedDiffSummary: pendingAction.editedDiffSummary ?? item.editedDiffSummary,
            _pendingSync: true
          };
        });
        setApprovals(merged);
      } catch (err) {
        if (!isNetworkError(err)) {
          onToast(
            'error',
            err instanceof Error ? err.message : 'Failed to fetch approvals'
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [accessToken, onToast, refreshQueueCount]
  );

  const flushOfflineQueue = useCallback(async () => {
    if (!accessToken || !isOnline || isFlushingRef.current) return;
    const queued = await listQueuedDecisions();
    setQueuedCount(queued.length);
    if (queued.length === 0) return;

    isFlushingRef.current = true;
    setFlushingQueue(true);
    let synced = 0;

    try {
      for (const item of queued) {
        try {
          const result = await submitDecision(accessToken, item);
          await removeQueuedDecision(item.idempotencyKey);
          setApprovals((prev) => upsertApproval(prev, result.approval));
          synced += 1;
        } catch (err) {
          if (err instanceof ApiError && [400, 404, 409, 410].includes(err.status)) {
            await removeQueuedDecision(item.idempotencyKey);
            const serverApproval = (err.details as { approval?: ApprovalRequest } | undefined)
              ?.approval;
            if (serverApproval) {
              setApprovals((prev) => upsertApproval(prev, serverApproval));
            }
            onToast('warning', `Queued action discarded: ${err.message}`);
          } else {
            await updateQueuedDecisionAttempt(
              item.idempotencyKey,
              err instanceof Error ? err.message : 'Network error'
            );
            if (isNetworkError(err)) break;
          }
        }
      }
      if (synced > 0) {
        onToast('success', `Synced ${synced} queued decision${synced === 1 ? '' : 's'}`);
      }
      await refreshQueueCount();
    } finally {
      isFlushingRef.current = false;
      setFlushingQueue(false);
    }
  }, [accessToken, isOnline, onToast, refreshQueueCount]);

  const decide = useCallback(
    async (params: Omit<ApprovalDecisionPayload, 'idempotencyKey'>) => {
      if (!accessToken) return;
      const existing = approvals.find((a) => a.id === params.requestId);
      if (!existing) return;

      const payload: ApprovalDecisionPayload = {
        ...params,
        idempotencyKey: makeIdempotencyKey()
      };

      // Snapshot for rollback on failure
      const snapshot = existing;
      const optimistic: ApprovalRequest = {
        ...existing,
        status: payload.decision,
        decisionNote: payload.decisionNote ?? existing.decisionNote,
        editedCommand: payload.editedCommand ?? existing.editedCommand,
        editedDiffSummary: payload.editedDiffSummary ?? existing.editedDiffSummary,
        decidedAt: new Date().toISOString(),
        _optimistic: true,
        _pendingSync: !isOnline
      };

      setApprovals((prev) => upsertApproval(prev, optimistic));

      if (!isOnline) {
        await enqueueDecision({
          ...payload,
          queuedAt: Date.now(),
          attempts: 0
        });
        await refreshQueueCount();
        onToast('info', 'Offline: decision queued and will sync automatically');
        return;
      }

      try {
        const result = await submitDecision(accessToken, payload);
        setApprovals((prev) => upsertApproval(prev, result.approval));
        const label =
          payload.decision === 'approved'
            ? 'Approved'
            : payload.decision === 'rejected'
              ? 'Rejected'
              : 'Edited & Approved';
        onToast('success', `${label} — ${existing.title}`);
      } catch (err) {
        if (isNetworkError(err)) {
          await enqueueDecision({
            ...payload,
            queuedAt: Date.now(),
            attempts: 1,
            lastError: err instanceof Error ? err.message : 'Network error'
          });
          await refreshQueueCount();
          setApprovals((prev) =>
            upsertApproval(prev, { ...optimistic, _pendingSync: true, _optimistic: false })
          );
          onToast('warning', 'Connection lost: decision queued for retry');
          return;
        }

        // Rollback optimistic update on deterministic server rejection
        const serverApproval =
          err instanceof ApiError
            ? (err.details as { approval?: ApprovalRequest } | undefined)?.approval
            : undefined;
        setApprovals((prev) => upsertApproval(prev, serverApproval ?? snapshot));
        onToast(
          'error',
          err instanceof Error ? err.message : 'Could not submit decision — reverted'
        );
      }
    },
    [accessToken, approvals, isOnline, onToast, refreshQueueCount]
  );

  const triggerRetryCallback = useCallback(
    async (requestId: string) => {
      if (!accessToken) return;
      try {
        const updated = await retryCallback(accessToken, requestId);
        setApprovals((prev) => upsertApproval(prev, updated));
        onToast(
          updated.callbackStatus === 'delivered' ? 'success' : 'warning',
          updated.callbackStatus === 'delivered'
            ? 'Callback delivered to IDE runner'
            : `Callback status: ${updated.callbackStatus}`
        );
      } catch (err) {
        onToast('error', err instanceof Error ? err.message : 'Callback retry failed');
      }
    },
    [accessToken, onToast]
  );

  // Initial fetch & online queue flush
  useEffect(() => {
    if (!accessToken) {
      setApprovals([]);
      setRealtimeState('disconnected');
      return;
    }
    void loadApprovals(false);
  }, [accessToken, loadApprovals]);

  useEffect(() => {
    if (isOnline && accessToken) {
      void flushOfflineQueue();
    }
  }, [isOnline, accessToken, flushOfflineQueue]);

  // Dual realtime updates: SSE bridge stream (ticketed) + Supabase Realtime postgres_changes
  useEffect(() => {
    if (!accessToken || !userId || !isOnline) {
      setRealtimeState('disconnected');
      return;
    }

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let reconnectTimer: number | null = null;

    const connectSse = async () => {
      if (cancelled) return;
      setRealtimeState('connecting');
      try {
        const ticket = await fetchStreamTicket(accessToken);
        if (cancelled) return;
        eventSource = new EventSource(buildStreamUrl(ticket));

        eventSource.addEventListener('connected', () => {
          if (!cancelled) setRealtimeState('connected');
        });

        const handleApprovalEvent = (event: MessageEvent) => {
          try {
            const parsed = JSON.parse(event.data) as {
              data?: { approval?: ApprovalRequest };
            };
            const approval = parsed.data?.approval;
            if (approval) {
              setApprovals((prev) => upsertApproval(prev, approval));
            }
          } catch {
            // ignore malformed frame
          }
        };

        eventSource.addEventListener('approval.created', handleApprovalEvent);
        eventSource.addEventListener('approval.updated', handleApprovalEvent);
        eventSource.addEventListener('approval.expired', handleApprovalEvent);
        eventSource.addEventListener('callback.updated', handleApprovalEvent);

        eventSource.onerror = () => {
          eventSource?.close();
          if (cancelled) return;
          setRealtimeState('disconnected');
          reconnectTimer = window.setTimeout(connectSse, 3000);
        };
      } catch {
        if (!cancelled) {
          setRealtimeState('disconnected');
          reconnectTimer = window.setTimeout(connectSse, 5000);
        }
      }
    };

    void connectSse();

    const sbChannel = supabase
      ?.channel(`approvals-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'approval_requests',
          filter: `owner_id=eq.${userId}`
        },
        (payload) => {
          if (payload.new && typeof payload.new === 'object') {
            const mapped = mapRealtimeApprovalRow(payload.new as Record<string, any>);
            setApprovals((prev) => upsertApproval(prev, mapped));
          }
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      eventSource?.close();
      if (sbChannel && supabase) {
        void supabase.removeChannel(sbChannel);
      }
    };
  }, [accessToken, userId, isOnline]);

  return {
    approvals,
    loading,
    refreshing,
    realtimeState,
    queuedCount,
    flushingQueue,
    reload: () => loadApprovals(true),
    decide,
    flushOfflineQueue,
    triggerRetryCallback
  };
}
