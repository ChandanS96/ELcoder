import { Router } from 'express';
import { z } from 'zod';
import {
  requireN8nHmac,
  requireRunnerHmac,
  type HmacMiddlewareDeps
} from '../middleware/hmacAuth.js';
import type { ApprovalService } from '../services/approvalService.js';

const ingestSchema = z.object({
  externalId: z.string().min(1).max(160),
  idempotencyKey: z.string().min(8).max(160),
  title: z.string().min(1).max(200),
  projectName: z.string().min(1).max(120),
  workspacePath: z.string().max(500).nullable().optional(),
  actionType: z
    .enum(['terminal_command', 'file_patch', 'permission_request', 'composite'])
    .default('composite'),
  terminalCommand: z.string().max(8000).nullable().optional(),
  diffSummary: z.string().max(64000).nullable().optional(),
  diffStats: z
    .object({
      filesChanged: z.number().int().min(0).max(10000),
      additions: z.number().int().min(0).max(1000000),
      deletions: z.number().int().min(0).max(1000000)
    })
    .optional(),
  riskLevel: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  ttlSeconds: z.number().int().min(30).max(3600).optional(),
  callbackUrl: z.string().url().nullable().optional(),
  metadata: z.record(z.unknown()).optional()
});

const callbackAckSchema = z.object({
  requestId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(160).optional(),
  status: z.enum(['received', 'applied', 'ignored']).default('applied'),
  note: z.string().max(500).nullable().optional()
});

const n8nAckSchema = z.object({
  requestId: z.string().uuid(),
  channel: z.enum(['whatsapp', 'web_push', 'sms', 'email']),
  provider: z.string().min(1).max(80),
  status: z.enum(['pending', 'sent', 'delivered', 'failed']),
  providerMessageId: z.string().max(200).nullable().optional(),
  error: z.string().max(1000).nullable().optional(),
  sentAt: z.string().datetime().nullable().optional()
});

export function createWebhooksRouter(
  service: ApprovalService,
  hmacDeps: HmacMiddlewareDeps
): Router {
  const router = Router();
  const runnerAuth = requireRunnerHmac(hmacDeps);
  const n8nAuth = requireN8nHmac(hmacDeps);

  router.post('/ide/approval-request', runnerAuth, async (req, res, next) => {
    try {
      const parsed = ingestSchema.parse(req.body);
      const runner = req.runnerAuth!.runner!;
      const result = await service.ingestApprovalRequest({
        runner,
        input: {
          ...parsed,
          runnerId: runner.runnerId
        }
      });

      res.status(result.deduplicated ? 200 : 201).json({
        deduplicated: result.deduplicated,
        approval: result.approval
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/ide/callback-ack', runnerAuth, async (req, res, next) => {
    try {
      const parsed = callbackAckSchema.parse(req.body);
      const approval = await service.acknowledgeIdeCallback({
        runnerId: req.runnerAuth!.runnerId,
        requestId: parsed.requestId,
        idempotencyKey: parsed.idempotencyKey ?? req.header('x-elcoder-idempotency-key'),
        status: parsed.status,
        note: parsed.note ?? null
      });
      res.status(200).json({ acknowledged: true, approval });
    } catch (err) {
      next(err);
    }
  });

  router.post('/n8n/ack', n8nAuth, async (req, res, next) => {
    try {
      const parsed = n8nAckSchema.parse(req.body);
      await service.recordN8nDeliveryAck({
        requestId: parsed.requestId,
        channel: parsed.channel,
        provider: parsed.provider,
        status: parsed.status,
        providerMessageId: parsed.providerMessageId ?? null,
        error: parsed.error ?? null,
        sentAt: parsed.sentAt ?? null
      });
      res.status(200).json({ acknowledged: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
