import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  decryptSecret,
  isTimestampWithinSkew,
  verifyHmacSignature
} from '../lib/crypto.js';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import type { ApprovalRepository } from '../repositories/approvalRepository.js';
import type { IdeRunnerWithSecret } from '../types/approval.js';

export interface RunnerAuthContext {
  runnerId: string;
  runner?: IdeRunnerWithSecret;
  nonce: string;
  timestamp: string;
}

declare global {
  namespace Express {
    interface Request {
      runnerAuth?: RunnerAuthContext;
    }
  }
}

export interface HmacMiddlewareDeps {
  repository: ApprovalRepository;
  masterEncryptionKey: string;
  n8nWebhookSecret: string;
  maxSkewSeconds: number;
  nonceTtlSeconds: number;
}

function extractHmacHeaders(req: Request) {
  const runnerId = req.header('x-elcoder-runner-id')?.trim();
  const timestamp = req.header('x-elcoder-timestamp')?.trim();
  const nonce = req.header('x-elcoder-nonce')?.trim();
  const signature = req.header('x-elcoder-signature')?.trim();

  if (!runnerId || !timestamp || !nonce || !signature) {
    throw new UnauthorizedError(
      'Missing required HMAC headers (x-elcoder-runner-id, x-elcoder-timestamp, x-elcoder-nonce, x-elcoder-signature)',
      'MISSING_SIGNATURE_HEADERS'
    );
  }

  if (nonce.length < 12 || nonce.length > 160) {
    throw new UnauthorizedError('Invalid nonce length', 'INVALID_NONCE');
  }

  return { runnerId, timestamp, nonce, signature };
}

/**
 * Verifies HMAC-SHA256 signature, clock skew, and atomic replay-protected nonce
 * for paired local IDE / agent runners.
 */
export function requireRunnerHmac(deps: HmacMiddlewareDeps): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const { runnerId, timestamp, nonce, signature } = extractHmacHeaders(req);

      if (!isTimestampWithinSkew(timestamp, deps.maxSkewSeconds)) {
        throw new UnauthorizedError('Webhook timestamp outside allowed skew window', 'TIMESTAMP_EXPIRED');
      }

      const runner = await deps.repository.getRunnerByRunnerId(runnerId);
      if (!runner) {
        throw new UnauthorizedError('Unknown runner identity', 'UNKNOWN_RUNNER');
      }
      if (!runner.isActive) {
        throw new ForbiddenError('IDE runner is deactivated', 'RUNNER_DISABLED');
      }

      const secret = decryptSecret(runner.signingSecretEncrypted, deps.masterEncryptionKey);
      const rawBody = req.rawBody ?? Buffer.alloc(0);
      const canonicalPath = req.originalUrl.split('?')[0] || req.path;

      const isValid = verifyHmacSignature({
        method: req.method,
        path: canonicalPath,
        timestamp,
        nonce,
        rawBody,
        providedSignature: signature,
        secret
      });

      if (!isValid) {
        throw new UnauthorizedError('Invalid HMAC-SHA256 signature', 'INVALID_SIGNATURE');
      }

      const nonceFresh = await deps.repository.consumeNonce(runnerId, nonce, deps.nonceTtlSeconds);
      if (!nonceFresh) {
        throw new UnauthorizedError('Replay detected: nonce already used', 'NONCE_REPLAYED');
      }

      req.runnerAuth = { runnerId, runner, nonce, timestamp };
      await deps.repository.touchRunnerLastSeen(runnerId).catch(() => undefined);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Verifies HMAC-SHA256 signature, timestamp skew, and nonce for inbound n8n callbacks.
 */
export function requireN8nHmac(deps: HmacMiddlewareDeps): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const { runnerId, timestamp, nonce, signature } = extractHmacHeaders(req);

      if (!isTimestampWithinSkew(timestamp, deps.maxSkewSeconds)) {
        throw new UnauthorizedError('Webhook timestamp outside allowed skew window', 'TIMESTAMP_EXPIRED');
      }

      const rawBody = req.rawBody ?? Buffer.alloc(0);
      const canonicalPath = req.originalUrl.split('?')[0] || req.path;

      const isValid = verifyHmacSignature({
        method: req.method,
        path: canonicalPath,
        timestamp,
        nonce,
        rawBody,
        providedSignature: signature,
        secret: deps.n8nWebhookSecret
      });

      if (!isValid) {
        throw new UnauthorizedError('Invalid n8n HMAC-SHA256 signature', 'INVALID_SIGNATURE');
      }

      const nonceScope = `n8n:${runnerId}`;
      const nonceFresh = await deps.repository.consumeNonce(nonceScope, nonce, deps.nonceTtlSeconds);
      if (!nonceFresh) {
        throw new UnauthorizedError('Replay detected: nonce already used', 'NONCE_REPLAYED');
      }

      req.runnerAuth = { runnerId, nonce, timestamp };
      next();
    } catch (err) {
      next(err);
    }
  };
}
