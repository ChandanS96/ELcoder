import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import type { AppLogger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
      requestId: req.requestId
    }
  });
};

export function createErrorHandler(logger: AppLogger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (err instanceof ZodError) {
      logger.warn(
        { requestId: req.requestId, path: req.path, issues: err.issues },
        'Request validation failed'
      );
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request payload failed validation',
          details: err.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message
          })),
          requestId: req.requestId
        }
      });
      return;
    }

    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON payload',
          requestId: req.requestId
        }
      });
      return;
    }

    if (err instanceof AppError) {
      const logPayload = {
        requestId: req.requestId,
        code: err.code,
        statusCode: err.statusCode,
        path: req.path,
        userId: req.user?.id,
        runnerId: req.runnerAuth?.runnerId,
        err: err.statusCode >= 500 ? err : undefined
      };
      if (err.statusCode >= 500) {
        logger.error(logPayload, err.message);
      } else {
        logger.warn(logPayload, err.message);
      }

      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.expose ? err.message : 'Internal server error',
          details: err.expose ? err.details : undefined,
          requestId: req.requestId
        }
      });
      return;
    }

    logger.error(
      {
        requestId: req.requestId,
        path: req.path,
        method: req.method,
        err
      },
      'Unhandled server error'
    );

    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        requestId: req.requestId
      }
    });
  };
}
