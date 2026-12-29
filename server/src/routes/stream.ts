import { Router, type RequestHandler } from 'express';
import { UnauthorizedError } from '../lib/errors.js';
import type { RealtimeHub } from '../lib/realtime.js';

export function createStreamRouter(
  realtime: RealtimeHub,
  userAuth: RequestHandler
): Router {
  const router = Router();

  // Issue a short-lived single-use ticket so browser EventSource never puts JWTs in query URLs
  router.post('/ticket', userAuth, (req, res) => {
    const issued = realtime.issueTicket(req.user!.id);
    res.status(201).json(issued);
  });

  router.get('/', (req, res, next) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : undefined;
    if (!ticket) {
      next(new UnauthorizedError('Missing SSE stream ticket', 'MISSING_STREAM_TICKET'));
      return;
    }

    const userId = realtime.consumeTicket(ticket);
    if (!userId) {
      next(new UnauthorizedError('Invalid or expired SSE stream ticket', 'INVALID_STREAM_TICKET'));
      return;
    }

    const lastEventId =
      req.header('last-event-id') ||
      (typeof req.query.lastEventId === 'string' ? req.query.lastEventId : undefined);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ connected: true, userId })}\n\n`);

    const unsubscribe = realtime.subscribe(userId, res, lastEventId);
    req.on('close', () => {
      unsubscribe();
    });
  });

  return router;
}
