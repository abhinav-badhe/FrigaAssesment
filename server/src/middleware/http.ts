import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import pino from 'pino';
import type { ZodType } from 'zod';

export const logger = pino({
  enabled: process.env.NODE_ENV !== 'test',
  redact: [
    'password',
    'passwordHash',
    'cookie',
    'authorization',
    'JWT_SECRET',
    'MONGODB_URI',
    'TEST_MONGODB_URI',
  ],
});

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const requestLog: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  const start = performance.now();
  res.once('finish', () => {
    if (process.env.NODE_ENV !== 'test')
      logger.info({
        requestId,
        method: req.method,
        route: req.route?.path ?? 'unmatched',
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      });
  });
  next();
};
export function validate(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) throw new AppError(400, 'INVALID_INPUT', 'Check the submitted fields.');
    req.body = result.data;
    next();
  };
}
function normalize(error: unknown) {
  if (error instanceof AppError) return error;
  if (error && typeof error === 'object') {
    if ('code' in error && error.code === 11000)
      return new AppError(409, 'DUPLICATE', 'This record already exists.');
    if ('status' in error && error.status === 413)
      return new AppError(413, 'BODY_TOO_LARGE', 'Request body too large.');
    if ('status' in error && (error.status === 400 || error.status === 415))
      return new AppError(400, 'INVALID_BODY', 'Invalid request body.');
  }
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong.');
}
export const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) return next(error);
  const { code, message, status } = normalize(error);
  const requestId = res.locals.requestId;
  if (status >= 500)
    logger.error({ requestId, code, errorType: error instanceof Error ? error.name : 'Unknown' });
  res.status(status).json({ error: { code, message, requestId } });
};
