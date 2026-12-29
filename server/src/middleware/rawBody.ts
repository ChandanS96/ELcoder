import type { Request, Response } from 'express';

/**
 * express.json `verify` callback that preserves exact wire bytes for HMAC-SHA256 verification.
 */
export function captureRawBody(
  req: Request,
  _res: Response,
  buf: Buffer,
  _encoding: BufferEncoding
): void {
  if (buf && buf.length > 0) {
    req.rawBody = Buffer.from(buf);
  } else {
    req.rawBody = Buffer.alloc(0);
  }
}
