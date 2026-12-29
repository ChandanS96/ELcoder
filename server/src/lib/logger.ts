import pino from 'pino';

export function createLogger(level: string = 'info') {
  return pino({
    level,
    base: { service: 'elcoder-approval-bridge' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level(label) {
        return { level: label };
      }
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-elcoder-signature"]',
        'req.headers.cookie',
        'headers.authorization',
        'headers["x-elcoder-signature"]',
        'signingSecret',
        'signingSecretEncrypted',
        'SUPABASE_SERVICE_ROLE_KEY',
        'MASTER_ENCRYPTION_KEY',
        'N8N_WEBHOOK_SECRET',
        '*.p256dh',
        '*.auth'
      ],
      censor: '[REDACTED]'
    }
  });
}

export type AppLogger = ReturnType<typeof createLogger>;
