import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppEnv } from '../config/env.js';
import { UnauthorizedError } from '../lib/errors.js';
import { createUserSupabaseClient, type TypedSupabaseClient } from '../lib/supabase.js';

export interface AuthenticatedUser {
  id: string;
  email?: string;
  accessToken: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      userSupabase?: TypedSupabaseClient;
    }
  }
}

export interface UserTokenVerifier {
  verifyToken(accessToken: string): Promise<{ id: string; email?: string } | null>;
}

export function createSupabaseTokenVerifier(
  adminClient: TypedSupabaseClient
): UserTokenVerifier {
  return {
    async verifyToken(accessToken: string) {
      const { data, error } = await adminClient.auth.getUser(accessToken);
      if (error || !data.user) {
        return null;
      }
      return {
        id: data.user.id,
        email: data.user.email
      };
    }
  };
}

export function requireUserAuth(env: AppEnv, verifier: UserTokenVerifier): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new UnauthorizedError('Missing Bearer access token', 'MISSING_TOKEN');
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        throw new UnauthorizedError('Empty Bearer access token', 'MISSING_TOKEN');
      }

      const user = await verifier.verifyToken(token);
      if (!user) {
        throw new UnauthorizedError('Invalid or expired session token', 'INVALID_TOKEN');
      }

      req.user = { ...user, accessToken: token };
      req.userSupabase = createUserSupabaseClient(env, token);
      next();
    } catch (err) {
      next(err);
    }
  };
}
