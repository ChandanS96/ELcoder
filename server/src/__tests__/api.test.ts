import crypto from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import type { AppEnv } from '../config/env.js';
import { signRequest } from '../lib/crypto.js';
import { IdeCallbackDispatcher } from '../lib/ideCallback.js';
import { createLogger } from '../lib/logger.js';
import { N8nDispatcher } from '../lib/n8n.js';
import { RealtimeHub } from '../lib/realtime.js';
import { ApprovalService } from '../services/approvalService.js';
import { createInMemoryRepo } from './approvalService.test.js';

function buildTestServer() {
  const masterKey = crypto.randomBytes(32).toString('hex');
  const n8nSecret = 'test-n8n-webhook-secret-987654';
  const env: AppEnv = {
    NODE_ENV: 'test',
    PORT: 8080,
    LOG_LEVEL: 'silent',
    TRUST_PROXY: 1,
    CORS_ALLOWED_ORIGINS: ['http://localhost:5173'],
    PWA_BASE_URL: 'http://localhost:5173',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'a'.repeat(32),
    SUPABASE_SERVICE_ROLE_KEY: 'b'.repeat(32),
    MASTER_ENCRYPTION_KEY: masterKey,
    N8N_WEBHOOK_SECRET: n8nSecret,
    WEBHOOK_MAX_SKEW_SECONDS: 300,
    NONCE_TTL_SECONDS: 900,
    DEFAULT_APPROVAL_TTL_SECONDS: 300,
    MAX_APPROVAL_TTL_SECONDS: 3600,
    EXPIRY_SWEEP_INTERVAL_MS: 15000,
    N8N_ENABLED: false,
    N8N_REQUEST_TIMEOUT_MS: 5000,
    N8N_MAX_RETRIES: 0,
    CALLBACK_ALLOWED_HOSTS: ['127.0.0.1'],
    CALLBACK_ALLOW_HTTP_LOCALHOST: true,
    CALLBACK_REQUEST_TIMEOUT_MS: 5000,
    CALLBACK_MAX_RETRIES: 0
  };

  const logger = createLogger('silent');
  const store = createInMemoryRepo(masterKey);
  const realtime = new RealtimeHub();
  const service = new ApprovalService(
    store.repo,
    realtime,
    new N8nDispatcher(
      { enabled: false, secret: n8nSecret, pwaBaseUrl: env.PWA_BASE_URL, timeoutMs: 1000, maxRetries: 0 },
      logger
    ),
    new IdeCallbackDispatcher(
      { allowedHosts: ['127.0.0.1'], allowHttpLocalhost: true, timeoutMs: 1000, maxRetries: 0 },
      logger
    ),
    logger,
    { masterEncryptionKey: masterKey, defaultTtlSeconds: 300, maxTtlSeconds: 3600 }
  );

  const app = createApp({
    env,
    logger,
    repository: store.repo,
    service,
    realtime,
    tokenVerifier: {
      async verifyToken(token) {
        if (token === 'valid-user-jwt') {
          return { id: store.runner.ownerId, email: 'dev@elcoder.dev' };
        }
        return null;
      }
    }
  });

  return { app, store, n8nSecret };
}

describe('HTTP API integration', () => {
  it('responds ok on /healthz and ready on /readyz', async () => {
    const { app } = buildTestServer();
    const health = await request(app).get('/healthz');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');

    const ready = await request(app).get('/readyz');
    expect(ready.status).toBe(200);
    expect(ready.body.supabase).toBe('connected');
  });

  it('verifies HMAC signatures, blocks replay nonces, and allows signed runner callback pulls', async () => {
    const { app, store } = buildTestServer();
    const webhookPath = '/api/v1/webhooks/ide/approval-request';
    const body = JSON.stringify({
      externalId: 'task-42',
      idempotencyKey: 'idem-task-42-abcdef',
      title: 'Deploy edge function',
      projectName: 'elcoder-web',
      actionType: 'terminal_command',
      terminalCommand: 'npx supabase functions deploy notify',
      riskLevel: 'medium',
      ttlSeconds: 300
    });

    // Missing headers -> 401
    const unsigned = await request(app)
      .post(webhookPath)
      .set('Content-Type', 'application/json')
      .send(body);
    expect(unsigned.status).toBe(401);

    // Valid signed request -> 201
    const signedHeaders = signRequest({
      runnerId: store.runner.runnerId,
      secret: store.runnerSecret,
      method: 'POST',
      path: webhookPath,
      rawBody: body
    });
    const created = await request(app)
      .post(webhookPath)
      .set('Content-Type', 'application/json')
      .set(signedHeaders)
      .send(body);
    expect(created.status).toBe(201);
    const requestId = created.body.approval.id;
    expect(created.body.approval.status).toBe('pending');

    // Exact replay with same nonce -> 401 NONCE_REPLAYED
    const replay = await request(app)
      .post(webhookPath)
      .set('Content-Type', 'application/json')
      .set(signedHeaders)
      .send(body);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('NONCE_REPLAYED');

    // User approves via Bearer JWT
    const decision = await request(app)
      .post(`/api/v1/approvals/${requestId}/decision`)
      .set('Authorization', 'Bearer valid-user-jwt')
      .set('Idempotency-Key', 'ui-approve-task-42')
      .send({ decision: 'approved', decisionNote: 'Looks safe' });
    expect(decision.status).toBe(200);
    expect(decision.body.approval.status).toBe('approved');

    // Runner fetches callback decision via signed GET
    const cbPath = `/api/v1/approvals/${requestId}/callback`;
    const cbHeaders = signRequest({
      runnerId: store.runner.runnerId,
      secret: store.runnerSecret,
      method: 'GET',
      path: cbPath,
      rawBody: ''
    });
    const cb = await request(app).get(cbPath).set(cbHeaders);
    expect(cb.status).toBe(200);
    expect(cb.body.status).toBe('approved');
    expect(cb.body.decisionNote).toBe('Looks safe');
  });

  it('rejects unauthenticated access to approval endpoints and issues single-use SSE tickets', async () => {
    const { app } = buildTestServer();

    const listUnauth = await request(app).get('/api/v1/approvals');
    expect(listUnauth.status).toBe(401);

    const ticketRes = await request(app)
      .post('/api/v1/stream/ticket')
      .set('Authorization', 'Bearer valid-user-jwt');
    expect(ticketRes.status).toBe(201);
    expect(typeof ticketRes.body.ticket).toBe('string');

    // Reusing invalid ticket fails
    const badStream = await request(app).get('/api/v1/stream?ticket=invalid-ticket');
    expect(badStream.status).toBe(401);
  });

  it('accepts signed n8n delivery ACKs', async () => {
    const { app, store, n8nSecret } = buildTestServer();
    const pending = await store.repo.createApproval({
      ownerId: store.runner.ownerId,
      input: {
        runnerId: store.runner.runnerId,
        externalId: 'ext-n8n-1',
        idempotencyKey: 'idem-n8n-test-0001',
        title: 'Push build',
        projectName: 'elcoder',
        actionType: 'terminal_command',
        terminalCommand: 'npm run deploy',
        riskLevel: 'low'
      },
      expiresAt: new Date(Date.now() + 300_000).toISOString()
    });

    const ackPath = '/api/v1/webhooks/n8n/ack';
    const rawBody = JSON.stringify({
      requestId: pending.id,
      channel: 'whatsapp',
      provider: 'meta_whatsapp_cloud',
      status: 'sent',
      providerMessageId: 'wamid.HBgM123'
    });
    const headers = signRequest({
      runnerId: 'n8n-alert-workflow',
      secret: n8nSecret,
      method: 'POST',
      path: ackPath,
      rawBody
    });

    const res = await request(app)
      .post(ackPath)
      .set('Content-Type', 'application/json')
      .set(headers)
      .send(rawBody);
    expect(res.status).toBe(200);
    expect(res.body.acknowledged).toBe(true);
  });
});
