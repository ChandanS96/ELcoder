import { CloudOff, Radio, RefreshCw } from 'lucide-react';
import type { RealtimeState } from '../hooks/useApprovals';

interface ConnectionBarProps {
  isOnline: boolean;
  realtimeState: RealtimeState;
  queuedCount: number;
  flushingQueue: boolean;
  onSyncQueue: () => void;
}

export function ConnectionBar({
  isOnline,
  realtimeState,
  queuedCount,
  flushingQueue,
  onSyncQueue
}: ConnectionBarProps) {
  if (isOnline && realtimeState === 'connected' && queuedCount === 0) {
    return (
      <div className="conn-bar conn-bar--live">
        <span className="status-dot status-dot--live" />
        <span>Live sync active</span>
      </div>
    );
  }

  return (
    <div className={`conn-bar ${!isOnline ? 'conn-bar--offline' : 'conn-bar--warn'}`}>
      <div className="conn-bar__left">
        {!isOnline ? (
          <>
            <CloudOff size={14} />
            <span>Offline mode — actions queue locally</span>
          </>
        ) : (
          <>
            <Radio size={14} />
            <span>
              {realtimeState === 'connecting'
                ? 'Connecting live stream...'
                : 'Realtime reconnecting...'}
            </span>
          </>
        )}
      </div>

      {queuedCount > 0 && (
        <button
          type="button"
          className="conn-bar__sync"
          onClick={onSyncQueue}
          disabled={!isOnline || flushingQueue}
        >
          <RefreshCw size={12} className={flushingQueue ? 'spin' : ''} />
          <span>
            {queuedCount} queued
          </span>
        </button>
      )}
    </div>
  );
}
