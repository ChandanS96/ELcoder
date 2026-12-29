import crypto from 'node:crypto';
import type { Response } from 'express';
import type { RealtimeMessage } from '../types/approval.js';

interface StreamTicket {
  userId: string;
  expiresAt: number;
}

interface ClientConnection {
  id: string;
  userId: string;
  res: Response;
}

/**
 * In-process user-scoped SSE realtime hub with single-use stream tickets
 * (so JWTs never appear in query strings) and Last-Event-ID replay buffer.
 */
export class RealtimeHub {
  private readonly connections = new Map<string, Set<ClientConnection>>();
  private readonly tickets = new Map<string, StreamTicket>();
  private readonly replayBuffer = new Map<string, RealtimeMessage[]>();
  private readonly maxReplayPerUser = 50;
  private readonly ticketTtlMs = 30_000;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  startHeartbeat(intervalMs: number = 25_000): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      this.broadcastHeartbeat();
      this.pruneExpiredTickets();
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  issueTicket(userId: string): { ticket: string; expiresInSeconds: number } {
    this.pruneExpiredTickets();
    const ticket = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(ticket, {
      userId,
      expiresAt: Date.now() + this.ticketTtlMs
    });
    return {
      ticket,
      expiresInSeconds: Math.floor(this.ticketTtlMs / 1000)
    };
  }

  consumeTicket(ticket: string): string | null {
    const entry = this.tickets.get(ticket);
    if (!entry) return null;
    this.tickets.delete(ticket);
    if (entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry.userId;
  }

  subscribe(userId: string, res: Response, lastEventId?: string): () => void {
    const connection: ClientConnection = {
      id: crypto.randomUUID(),
      userId,
      res
    };

    let userSet = this.connections.get(userId);
    if (!userSet) {
      userSet = new Set();
      this.connections.set(userId, userSet);
    }
    userSet.add(connection);

    // Send missed events if client reconnects with Last-Event-ID
    if (lastEventId) {
      const history = this.replayBuffer.get(userId) ?? [];
      const lastIdx = history.findIndex((m) => m.id === lastEventId);
      if (lastIdx >= 0) {
        const missed = history.slice(lastIdx + 1);
        for (const msg of missed) {
          this.writeSseFrame(res, msg);
        }
      }
    }

    return () => {
      const set = this.connections.get(userId);
      if (!set) return;
      set.delete(connection);
      if (set.size === 0) {
        this.connections.delete(userId);
      }
    };
  }

  publish(
    userId: string,
    event: RealtimeMessage['event'],
    data: Record<string, unknown>
  ): RealtimeMessage {
    const message: RealtimeMessage = {
      id: crypto.randomUUID(),
      event,
      timestamp: new Date().toISOString(),
      data
    };

    // Append to bounded per-user replay buffer
    let history = this.replayBuffer.get(userId);
    if (!history) {
      history = [];
      this.replayBuffer.set(userId, history);
    }
    history.push(message);
    if (history.length > this.maxReplayPerUser) {
      history.splice(0, history.length - this.maxReplayPerUser);
    }

    const userSet = this.connections.get(userId);
    if (userSet) {
      for (const conn of userSet) {
        this.writeSseFrame(conn.res, message);
      }
    }

    return message;
  }

  closeAll(): void {
    this.stopHeartbeat();
    for (const set of this.connections.values()) {
      for (const conn of set) {
        conn.res.end();
      }
    }
    this.connections.clear();
  }

  private writeSseFrame(res: Response, message: RealtimeMessage): void {
    if (res.writableEnded || res.destroyed) return;
    res.write(`id: ${message.id}\n`);
    res.write(`event: ${message.event}\n`);
    res.write(`data: ${JSON.stringify(message)}\n\n`);
  }

  private broadcastHeartbeat(): void {
    const ping = `: heartbeat ${new Date().toISOString()}\n\n`;
    for (const set of this.connections.values()) {
      for (const conn of set) {
        if (!conn.res.writableEnded && !conn.res.destroyed) {
          conn.res.write(ping);
        }
      }
    }
  }

  private pruneExpiredTickets(): void {
    const now = Date.now();
    for (const [token, info] of this.tickets.entries()) {
      if (info.expiresAt <= now) {
        this.tickets.delete(token);
      }
    }
  }
}
