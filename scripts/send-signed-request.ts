/**
 * Local IDE / Agent Runner simulator that sends a real HMAC-SHA256 signed
 * approval request to the ELcoder bridge API and optionally starts a local
 * callback listener that verifies the signed decision callback.
 *
 * Usage:
 *   RUNNER_ID=laptop-01 RUNNER_SECRET=<secret> BRIDGE_URL=http://localhost:8080 \
 *     npx --prefix server tsx scripts/send-signed-request.ts
 */
import crypto from 'node:crypto';
import http from 'node:http';

const BRIDGE_URL = (process.env.BRIDGE_URL || 'http://localhost:8080').replace(/\/$/, '');
const RUNNER_ID = process.env.RUNNER_ID || '';
const RUNNER_SECRET = process.env.RUNNER_SECRET || '';
const CALLBACK_PORT = Number(process.env.CALLBACK_PORT || 4312);
const WAIT_FOR_CALLBACK = process.env.WAIT_FOR_CALLBACK !== 'false';

if (!RUNNER_ID || !RUNNER_SECRET) {
  console.error('Error: RUNNER_ID and RUNNER_SECRET environment variables are required.');
  console.error('Pair a runner via the PWA or POST /api/v1/runners to obtain a signing secret.');
  process.exit(1);
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function sign(method: string, path: string, rawBody: string) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(16).toString('hex');
  const canonical = [method.toUpperCase(), path, timestamp, nonce, sha256Hex(rawBody)].join('\n');
  const signature = `sha256=${crypto.createHmac('sha256', RUNNER_SECRET).update(canonical, 'utf8').digest('hex')}`;
  return {
    'x-elcoder-runner-id': RUNNER_ID,
    'x-elcoder-timestamp': timestamp,
    'x-elcoder-nonce': nonce,
    'x-elcoder-signature': signature
  };
}

function verifySignature(method: string, path: string, headers: http.IncomingHttpHeaders, rawBody: string): boolean {
  const timestamp = String(headers['x-elcoder-timestamp'] || '');
  const nonce = String(headers['x-elcoder-nonce'] || '');
  const provided = String(headers['x-elcoder-signature'] || '').replace(/^sha256=/, '');
  if (!timestamp || !nonce || !/^[0-9a-f]{64}$/i.test(provided)) return false;

  const canonical = [method.toUpperCase(), path, timestamp, nonce, sha256Hex(rawBody)].join('\n');
  const expected = crypto.createHmac('sha256', RUNNER_SECRET).update(canonical, 'utf8').digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'));
}

async function main() {
  let server: http.Server | null = null;
  const callbackPath = '/ide/decision-callback';

  if (WAIT_FOR_CALLBACK) {
    server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url?.startsWith(callbackPath)) {
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const ok = verifySignature('POST', callbackPath, req.headers, raw);
          if (!ok) {
            console.error('Rejected callback: invalid HMAC signature');
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_signature' }));
            return;
          }
          const payload = JSON.parse(raw);
          console.log('\n[Callback Received & Verified]');
          console.log(JSON.stringify(payload, null, 2));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ received: true }));
          setTimeout(() => {
            server?.close();
            process.exit(0);
          }, 250);
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(CALLBACK_PORT, '127.0.0.1', resolve));
    console.log(`Listening for signed IDE callback on http://127.0.0.1:${CALLBACK_PORT}${callbackPath}`);
  }

  const externalId = `task-${Date.now()}`;
  const payload = {
    externalId,
    idempotencyKey: `idem-${externalId}-${crypto.randomBytes(4).toString('hex')}`,
    title: 'Run database migration & restart worker',
    projectName: 'elcoder-api',
    workspacePath: '/workspace/elcoder-api',
    actionType: 'composite',
    terminalCommand: 'npx prisma migrate deploy && systemctl reload elcoder-worker',
    diffSummary: [
      'diff --git a/prisma/schema.prisma b/prisma/schema.prisma',
      '--- a/prisma/schema.prisma',
      '+++ b/prisma/schema.prisma',
      '@@ -41,6 +41,10 @@ model Session {',
      '   id        String   @id @default(cuid())',
      '   userId    String',
      '+  deviceId  String?',
      '+  lastIp    String?',
      '   expiresAt DateTime',
      '-  revoked   Boolean  @default(false)',
      '+  revokedAt DateTime?',
      ' }'
    ].join('\n'),
    diffStats: {
      filesChanged: 1,
      additions: 3,
      deletions: 1
    },
    riskLevel: 'high',
    ttlSeconds: 300,
    callbackUrl: WAIT_FOR_CALLBACK ? `http://127.0.0.1:${CALLBACK_PORT}${callbackPath}` : null
  };

  const apiPath = '/api/v1/webhooks/ide/approval-request';
  const rawBody = JSON.stringify(payload);
  const headers = sign('POST', apiPath, rawBody);

  const response = await fetch(`${BRIDGE_URL}${apiPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers
    },
    body: rawBody
  });

  const text = await response.text();
  console.log(`\nBridge responded HTTP ${response.status}:`);
  console.log(text);

  if (!response.ok) {
    server?.close();
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
