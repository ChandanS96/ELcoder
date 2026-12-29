import crypto from 'node:crypto';

export interface SignedHeaders {
  'x-elcoder-runner-id': string;
  'x-elcoder-timestamp': string;
  'x-elcoder-nonce': string;
  'x-elcoder-signature': string;
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function buildCanonicalString(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string | Buffer;
}): string {
  const normalizedMethod = params.method.toUpperCase();
  const normalizedPath = params.path.split('?')[0] || '/';
  const bodyDigest = sha256Hex(params.rawBody);
  return [normalizedMethod, normalizedPath, params.timestamp, params.nonce, bodyDigest].join('\n');
}

export function computeHmacSignature(canonical: string, secret: string): string {
  const hex = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  return `sha256=${hex}`;
}

export function verifyHmacSignature(params: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  rawBody: string | Buffer;
  providedSignature: string;
  secret: string;
}): boolean {
  const normalizedProvided = params.providedSignature.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]{64}$/i.test(normalizedProvided)) {
    return false;
  }

  const canonical = buildCanonicalString({
    method: params.method,
    path: params.path,
    timestamp: params.timestamp,
    nonce: params.nonce,
    rawBody: params.rawBody
  });

  const expectedHex = crypto.createHmac('sha256', params.secret).update(canonical, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(normalizedProvided, 'hex');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function isTimestampWithinSkew(
  timestampHeader: string,
  maxSkewSeconds: number,
  nowMs: number = Date.now()
): boolean {
  if (!/^\d{10,13}$/.test(timestampHeader.trim())) {
    return false;
  }
  const numeric = Number(timestampHeader);
  if (!Number.isFinite(numeric)) {
    return false;
  }
  const tsSeconds = timestampHeader.length >= 13 ? numeric / 1000 : numeric;
  const nowSeconds = nowMs / 1000;
  return Math.abs(nowSeconds - tsSeconds) <= maxSkewSeconds;
}

export function generateNonce(bytes: number = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateRunnerSecret(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function signRequest(params: {
  runnerId: string;
  secret: string;
  method: string;
  path: string;
  rawBody: string | Buffer;
  timestamp?: string;
  nonce?: string;
}): SignedHeaders {
  const timestamp = params.timestamp ?? String(Math.floor(Date.now() / 1000));
  const nonce = params.nonce ?? generateNonce(16);
  const canonical = buildCanonicalString({
    method: params.method,
    path: params.path,
    timestamp,
    nonce,
    rawBody: params.rawBody
  });
  const signature = computeHmacSignature(canonical, params.secret);
  return {
    'x-elcoder-runner-id': params.runnerId,
    'x-elcoder-timestamp': timestamp,
    'x-elcoder-nonce': nonce,
    'x-elcoder-signature': signature
  };
}

/**
 * Encrypts a runner HMAC secret using AES-256-GCM.
 * Format: v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>
 */
export function encryptSecret(plaintext: string, masterKeyHex: string): string {
  const key = Buffer.from(masterKeyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('Master encryption key must be exactly 32 bytes');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), authTag.toString('base64'), encrypted.toString('base64')].join(':');
}

/**
 * Decrypts a v1 AES-256-GCM encrypted runner HMAC secret.
 */
export function decryptSecret(envelope: string, masterKeyHex: string): string {
  const key = Buffer.from(masterKeyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('Master encryption key must be exactly 32 bytes');
  }
  const parts = envelope.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret envelope format');
  }
  const [, ivB64, tagB64, ciphertextB64] = parts;
  const iv = Buffer.from(ivB64!, 'base64');
  const authTag = Buffer.from(tagB64!, 'base64');
  const ciphertext = Buffer.from(ciphertextB64!, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
