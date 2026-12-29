import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { ApprovalRepository } from '../repositories/approvalRepository.js';
import type { ApprovalService } from '../services/approvalService.js';

const pushSubscribeSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(10).max(512),
    auth: z.string().min(6).max(512)
  })
});

const pushUnsubscribeSchema = z.object({
  endpoint: z.string().url().max(2048)
});

const createRunnerSchema = z.object({
  runnerId: z
    .string()
    .regex(/^[a-zA-Z0-9._-]{3,80}$/, 'runnerId must be 3-80 chars (letters, digits, ., _, -)'),
  displayName: z.string().min(1).max(120),
  allowedCallbackHosts: z.array(z.string().min(1).max(255)).max(20).default([])
});

export function createDevicesRouter(
  repo: ApprovalRepository,
  service: ApprovalService,
  userAuth: RequestHandler
): Router {
  const router = Router();
  router.use(userAuth);

  router.post('/push/subscribe', async (req, res, next) => {
    try {
      const parsed = pushSubscribeSchema.parse(req.body);
      const subscription = await repo.upsertPushSubscriptionForUser(req.userSupabase!, {
        ownerId: req.user!.id,
        endpoint: parsed.endpoint,
        p256dh: parsed.keys.p256dh,
        auth: parsed.keys.auth,
        userAgent: req.header('user-agent') ?? null
      });
      res.status(201).json({ subscription });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/push/subscribe', async (req, res, next) => {
    try {
      const parsed = pushUnsubscribeSchema.parse(req.body);
      await repo.deletePushSubscriptionForUser(req.userSupabase!, parsed.endpoint);
      res.status(200).json({ removed: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/runners', async (req, res, next) => {
    try {
      const runners = await repo.listRunnersForUser(req.userSupabase!);
      res.status(200).json({ runners });
    } catch (err) {
      next(err);
    }
  });

  router.post('/runners', async (req, res, next) => {
    try {
      const parsed = createRunnerSchema.parse(req.body);
      const created = await service.pairRunner({
        ownerId: req.user!.id,
        runnerId: parsed.runnerId,
        displayName: parsed.displayName,
        allowedCallbackHosts: parsed.allowedCallbackHosts
      });
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
