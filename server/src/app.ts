import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { AppEnv } from './config/env.js';
import type { AppLogger } from './lib/logger.js';
import type { RealtimeHub } from './lib/realtime.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { captureRawBody } from './middleware/rawBody.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { requireUserAuth, type UserTokenVerifier } from './middleware/userAuth.js';
import type { ApprovalRepository } from './repositories/approvalRepository.js';
import { createApprovalsRouter } from './routes/approvals.js';
import { createDevicesRouter } from './routes/devices.js';
import { createHealthRouter } from './routes/health.js';
import { createStreamRouter } from './routes/stream.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import type { ApprovalService } from './services/approvalService.js';

export interface AppDependencies {
  env: AppEnv;
  logger: AppLogger;
  repository: ApprovalRepository;
  service: ApprovalService;
  realtime: RealtimeHub;
  tokenVerifier: UserTokenVerifier;
}

export function createApp(deps: AppDependencies): Express {
  const { env, logger, repository, service, realtime, tokenVerifier } = deps;
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestIdMiddleware);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.requestId,
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      autoLogging: {
        ignore: (req) => req.url === '/healthz'
      }
    })
  );

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );

  const allowedOrigins = new Set(env.CORS_ALLOWED_ORIGINS);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Idempotency-Key',
        'X-Idempotency-Key',
        'X-Request-Id',
        'Last-Event-ID',
        'X-Elcoder-Runner-Id',
        'X-Elcoder-Timestamp',
        'X-Elcoder-Nonce',
        'X-Elcoder-Signature'
      ]
    })
  );

  app.use(
    express.json({
      limit: '256kb',
      verify: captureRawBody
    })
  );

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests, please retry shortly'
      }
    }
  });

  app.use(createHealthRouter(repository));

  const hmacDeps = {
    repository,
    masterEncryptionKey: env.MASTER_ENCRYPTION_KEY,
    n8nWebhookSecret: env.N8N_WEBHOOK_SECRET,
    maxSkewSeconds: env.WEBHOOK_MAX_SKEW_SECONDS,
    nonceTtlSeconds: env.NONCE_TTL_SECONDS
  };

  const userAuth = requireUserAuth(env, tokenVerifier);

  app.use('/api/v1', apiLimiter);
  app.use('/api/v1/webhooks', createWebhooksRouter(service, hmacDeps));
  app.use('/api/v1/approvals', createApprovalsRouter(service, userAuth, hmacDeps));
  app.use('/api/v1/stream', createStreamRouter(realtime, userAuth));
  app.use('/api/v1', createDevicesRouter(repository, service, userAuth));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
