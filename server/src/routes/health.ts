import { Router } from 'express';
import type { ApprovalRepository } from '../repositories/approvalRepository.js';

export function createHealthRouter(repo: ApprovalRepository): Router {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'elcoder-approval-bridge',
      timestamp: new Date().toISOString()
    });
  });

  router.get('/readyz', async (req, res) => {
    try {
      await repo.ping();
      res.status(200).json({
        status: 'ready',
        supabase: 'connected',
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      req.log?.error({ err, requestId: req.requestId }, 'Readiness check failed');
      res.status(503).json({
        status: 'unavailable',
        supabase: 'disconnected',
        requestId: req.requestId
      });
    }
  });

  return router;
}
