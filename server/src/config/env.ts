import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Load server/.env first if present, falling back to repo root .env
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const booleanFromString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true' || val === '1';
  });

const csvList = z.string().transform((val) =>
  val
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(1),

  CORS_ALLOWED_ORIGINS: csvList.default('http://localhost:5173,http://127.0.0.1:5173'),
  PWA_BASE_URL: z.string().url().default('http://localhost:5173'),
  BRIDGE_PUBLIC_URL: z.string().url().optional(),

  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(20),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

  MASTER_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'MASTER_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)'),
  N8N_WEBHOOK_SECRET: z.string().min(16, 'N8N_WEBHOOK_SECRET must be at least 16 characters'),

  WEBHOOK_MAX_SKEW_SECONDS: z.coerce.number().int().min(30).max(1800).default(300),
  NONCE_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  DEFAULT_APPROVAL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  MAX_APPROVAL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600),
  EXPIRY_SWEEP_INTERVAL_MS: z.coerce.number().int().min(5000).max(300000).default(15000),

  N8N_ENABLED: booleanFromString.default(false),
  N8N_APPROVAL_WEBHOOK_URL: z.string().url().optional(),
  N8N_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  N8N_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(3),

  CALLBACK_ALLOWED_HOSTS: csvList.default('localhost,127.0.0.1'),
  CALLBACK_ALLOW_HTTP_LOCALHOST: booleanFromString.default(false),
  CALLBACK_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  CALLBACK_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(3)
}).superRefine((data, ctx) => {
  if (data.N8N_ENABLED && !data.N8N_APPROVAL_WEBHOOK_URL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['N8N_APPROVAL_WEBHOOK_URL'],
      message: 'N8N_APPROVAL_WEBHOOK_URL is required when N8N_ENABLED=true'
    });
  }
  if (data.NONCE_TTL_SECONDS < data.WEBHOOK_MAX_SKEW_SECONDS * 2) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['NONCE_TTL_SECONDS'],
      message: 'NONCE_TTL_SECONDS must be at least 2x WEBHOOK_MAX_SKEW_SECONDS'
    });
  }
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }
  return parsed.data;
}
