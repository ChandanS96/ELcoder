import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { IdeCallbackDispatcher } from './lib/ideCallback.js';
import { createLogger } from './lib/logger.js';
import { N8nDispatcher } from './lib/n8n.js';
import { RealtimeHub } from './lib/realtime.js';
import { createAdminSupabaseClient } from './lib/supabase.js';
import { createSupabaseTokenVerifier } from './middleware/userAuth.js';
import { SupabaseApprovalRepository } from './repositories/approvalRepository.js';
import { ApprovalService } from './services/approvalService.js';

function bootstrap(): void {
  const env = loadEnv();
  const logger = createLogger(env.LOG_LEVEL);

  const adminSupabase = createAdminSupabaseClient(env);
  const repository = new SupabaseApprovalRepository(adminSupabase);
  const realtime = new RealtimeHub();
  realtime.startHeartbeat(25_000);

  const n8n = new N8nDispatcher(
    {
      enabled: env.N8N_ENABLED,
      webhookUrl: env.N8N_APPROVAL_WEBHOOK_URL,
      secret: env.N8N_WEBHOOK_SECRET,
      pwaBaseUrl: env.PWA_BASE_URL,
      bridgePublicUrl: env.BRIDGE_PUBLIC_URL ?? `http://localhost:${env.PORT}`,
      timeoutMs: env.N8N_REQUEST_TIMEOUT_MS,
      maxRetries: env.N8N_MAX_RETRIES
    },
    logger
  );

  const callbackDispatcher = new IdeCallbackDispatcher(
    {
      allowedHosts: env.CALLBACK_ALLOWED_HOSTS,
      allowHttpLocalhost: env.CALLBACK_ALLOW_HTTP_LOCALHOST,
      timeoutMs: env.CALLBACK_REQUEST_TIMEOUT_MS,
      maxRetries: env.CALLBACK_MAX_RETRIES
    },
    logger
  );

  const service = new ApprovalService(
    repository,
    realtime,
    n8n,
    callbackDispatcher,
    logger,
    {
      masterEncryptionKey: env.MASTER_ENCRYPTION_KEY,
      defaultTtlSeconds: env.DEFAULT_APPROVAL_TTL_SECONDS,
      maxTtlSeconds: env.MAX_APPROVAL_TTL_SECONDS
    }
  );

  const tokenVerifier = createSupabaseTokenVerifier(adminSupabase);
  const app = createApp({
    env,
    logger,
    repository,
    service,
    realtime,
    tokenVerifier
  });

  // Periodic background sweeper marking overdue pending requests expired
  const sweeper = setInterval(() => {
    void service.sweepExpiredApprovals().catch((err) => {
      logger.error({ err }, 'TTL expiry sweep failed');
    });
  }, env.EXPIRY_SWEEP_INTERVAL_MS);
  sweeper.unref();

  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        n8nEnabled: env.N8N_ENABLED,
        corsOrigins: env.CORS_ALLOWED_ORIGINS
      },
      'ELcoder approval bridge server started'
    );
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    clearInterval(sweeper);
    realtime.closeAll();
    server.close((err) => {
      if (err) {
        logger.error({ err }, 'Error closing HTTP server');
        process.exit(1);
      }
      logger.info('HTTP server closed cleanly');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('Forced exit after shutdown timeout');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap();
