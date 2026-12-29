import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  isTimestampWithinSkew,
  signRequest,
  verifyHmacSignature
} from '../lib/crypto.js';
import { validateCallbackUrl } from '../lib/ideCallback.js';

describe('HMAC-SHA256 signing & verification', () => {
  const secret = 'super-secret-runner-signing-key-value';
  const rawBody = JSON.stringify({ action: 'deploy', command: 'npm run migrate' });

  it('verifies a valid canonical signature', () => {
    const headers = signRequest({
      runnerId: 'runner-01',
      secret,
      method: 'POST',
      path: '/api/v1/webhooks/ide/approval-request',
      rawBody,
      timestamp: '1700000000',
      nonce: '0123456789abcdef0123456789abcdef'
    });

    const ok = verifyHmacSignature({
      method: 'POST',
      path: '/api/v1/webhooks/ide/approval-request?foo=bar',
      timestamp: headers['x-elcoder-timestamp'],
      nonce: headers['x-elcoder-nonce'],
      rawBody,
      providedSignature: headers['x-elcoder-signature'],
      secret
    });

    expect(ok).toBe(true);
  });

  it('rejects tampered body, wrong secret, or malformed signature', () => {
    const headers = signRequest({
      runnerId: 'runner-01',
      secret,
      method: 'POST',
      path: '/api/v1/webhooks/ide/approval-request',
      rawBody,
      timestamp: '1700000000',
      nonce: '0123456789abcdef0123456789abcdef'
    });

    expect(
      verifyHmacSignature({
        method: 'POST',
        path: '/api/v1/webhooks/ide/approval-request',
        timestamp: headers['x-elcoder-timestamp'],
        nonce: headers['x-elcoder-nonce'],
        rawBody: rawBody + ' ',
        providedSignature: headers['x-elcoder-signature'],
        secret
      })
    ).toBe(false);

    expect(
      verifyHmacSignature({
        method: 'POST',
        path: '/api/v1/webhooks/ide/approval-request',
        timestamp: headers['x-elcoder-timestamp'],
        nonce: headers['x-elcoder-nonce'],
        rawBody,
        providedSignature: headers['x-elcoder-signature'],
        secret: 'wrong-secret'
      })
    ).toBe(false);

    expect(
      verifyHmacSignature({
        method: 'POST',
        path: '/api/v1/webhooks/ide/approval-request',
        timestamp: headers['x-elcoder-timestamp'],
        nonce: headers['x-elcoder-nonce'],
        rawBody,
        providedSignature: 'sha256=not-hex',
        secret
      })
    ).toBe(false);
  });

  it('enforces timestamp skew limits', () => {
    const nowMs = 1_700_000_000_000;
    expect(isTimestampWithinSkew('1700000000', 300, nowMs)).toBe(true);
    expect(isTimestampWithinSkew('1700000299', 300, nowMs)).toBe(true);
    expect(isTimestampWithinSkew('1700000301', 300, nowMs)).toBe(false);
    expect(isTimestampWithinSkew('1699999699', 300, nowMs)).toBe(false);
    expect(isTimestampWithinSkew('invalid', 300, nowMs)).toBe(false);
  });
});

describe('AES-256-GCM secret encryption', () => {
  const masterKey = crypto.randomBytes(32).toString('hex');

  it('round-trips plaintext secret and detects tampering', () => {
    const secret = 'runner-hmac-secret-abc123';
    const encrypted = encryptSecret(secret, masterKey);
    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted, masterKey)).toBe(secret);

    const parts = encrypted.split(':');
    parts[3] = Buffer.from('tampered-ciphertext').toString('base64');
    expect(() => decryptSecret(parts.join(':'), masterKey)).toThrow();
  });
});

describe('SSRF callback URL validation', () => {
  it('permits allowlisted HTTPS hosts and optional HTTP localhost', () => {
    expect(
      validateCallbackUrl('https://runner.elcoder.dev/cb', ['runner.elcoder.dev'], false).hostname
    ).toBe('runner.elcoder.dev');

    expect(
      validateCallbackUrl('http://127.0.0.1:4312/cb', ['127.0.0.1'], true).hostname
    ).toBe('127.0.0.1');
  });

  it('blocks disallowed hosts, non-HTTPS remote URLs, and embedded credentials', () => {
    expect(() =>
      validateCallbackUrl('http://169.254.169.254/latest/meta-data', ['runner.elcoder.dev'], false)
    ).toThrow();

    expect(() =>
      validateCallbackUrl('https://evil.example.com/cb', ['runner.elcoder.dev'], false)
    ).toThrow();

    expect(() =>
      validateCallbackUrl('https://user:pass@runner.elcoder.dev/cb', ['runner.elcoder.dev'], false)
    ).toThrow();
  });
});
