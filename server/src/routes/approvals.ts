import { Router } from 'express';
import { z } from 'zod';
import { BadRequestError } from '../lib/errors.js';
import { requireRunnerHmac, type HmacMiddlewareDeps } from '../middleware/hmacAuth.js';
import type { RequestHandler } from 'express';
import type { ApprovalService } from '../services/approvalService.js';

const uuidParam = z.string().uuid('Invalid approval request UUID');

const listQuerySchema = z.object({
  status: z
    .enum(['pending', 'approved', 'rejected', 'edited_approved', 'expired', 'history'])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});

const decisionBodySchema = z.object({
  decision: z.enum(['approved', 'rejected', 'edited_approved']),
  idempotencyKey: z.string().min(8).max(160).optional(),
  decisionNote: z.string().max(1000).nullable().optional(),
  editedCommand: z.string().max(8000).nullable().optional(),
  editedDiffSummary: z.string().max(64000).nullable().optional()
});

export function createApprovalsRouter(
  service: ApprovalService,
  userAuth: RequestHandler,
  hmacDeps: HmacMiddlewareDeps
): Router {
  const router = Router();
  const runnerAuth = requireRunnerHmac(hmacDeps);

  // Runner-signed idempotent pull callback endpoint
  router.get('/:id/callback', runnerAuth, async (req, res, next) => {
    try {
      const id = uuidParam.parse(req.params.id);
      const payload = await service.getCallbackPayloadForRunner(req.runnerAuth!.runnerId, id);
      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  });

  // All remaining routes require authenticated Supabase user JWT (RLS enforced)
  router.use(userAuth);

  router.get('/', async (req, res, next) => {
    try {
      const query = listQuerySchema.parse(req.query);
      const approvals = await service.listApprovals(req.userSupabase!, query);
      res.status(200).json({ approvals });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const id = uuidParam.parse(req.params.id);
      const detail = await service.getApprovalDetail(req.userSupabase!, id);
      res.status(200).json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/decision', async (req, res, next) => {
    try {
      const id = uuidParam.parse(req.params.id);
      const parsed = decisionBodySchema.parse(req.body);
      const idempotencyKey =
        parsed.idempotencyKey ?? req.header('idempotency-key')?.trim() ?? req.header('x-idempotency-key')?.trim();

      if (!idempotencyKey || idempotencyKey.length < 8) {
        throw new BadRequestError(
          'Provide idempotencyKey in request body or Idempotency-Key header (min 8 chars)',
          'MISSING_IDEMPOTENCY_KEY'
        );
      }

      const result = await service.decideApproval(req.userSupabase!, {
        requestId: id,
        decision: parsed.decision,
        idempotencyKey,
        decisionNote: parsed.decisionNote ?? null,
        editedCommand: parsed.editedCommand ?? null,
        editedDiffSummary: parsed.editedDiffSummary ?? null
      });

      res.status(200).json({
        idempotentReplay: result.idempotentReplay,
        approval: result.approval
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/retry-callback', async (req, res, next) => {
    try {
      const id = uuidParam.parse(req.params.id);
      const approval = await service.retryIdeCallback(req.userSupabase!, id);
      res.status(200).json({ approval });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
