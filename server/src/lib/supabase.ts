import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AppEnv } from '../config/env.js';

export type TypedSupabaseClient = SupabaseClient;

/**
 * Service-role client for trusted bridge operations (HMAC webhook ingestion,
 * nonce consumption, TTL expiration sweeping, delivery tracking).
 * NEVER pass untrusted user input directly without explicit owner scoping.
 */
export function createAdminSupabaseClient(env: AppEnv): TypedSupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}

/**
 * User-scoped client that forwards the caller's verified Supabase JWT so
 * PostgreSQL Row-Level Security (RLS) policies execute as that user.
 */
export function createUserSupabaseClient(env: AppEnv, accessToken: string): TypedSupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}
