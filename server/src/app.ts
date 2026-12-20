import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import type { Config } from './config/env.ts';
import { isReady, databaseAvailable } from './database/connection.ts';
import { requestLog, handleError, AppError } from './middleware/http.ts';
import { trustedOrigin } from './modules/auth/session.ts';
import { authRoutes } from './modules/auth/auth.routes.ts';
import { userRoutes } from './modules/users/users.routes.ts';
import { incidentRoutes } from './modules/incidents/incident.routes.ts';
import { serviceRoutes } from './modules/services/service.routes.ts';
import { dashboardRoute } from './modules/dashboard/dashboard.ts';
import { requireAuth } from './modules/auth/session.ts';

export function createApp(config: Config) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLog, helmet());
  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  app.get('/readyz', async (_req, res) => {
    const ready = await isReady();
    res
      .set('Cache-Control', 'no-store')
      .status(ready ? 200 : 503)
      .json({ status: ready ? 'ready' : 'unavailable' });
  });
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  api.use(
    rateLimit({
      limit: 180,
      windowMs: 60000,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests.')),
    }),
  );
  api.use(trustedOrigin(config), express.json({ limit: '16kb', strict: true }), cookieParser());
  api.get('/config', (_req, res) => res.json({ data: { registrationEnabled: config.DEMO_MODE } }));
  api.use(['/auth', '/users', '/incidents', '/services', '/dashboard'], (_req, _res, next) => {
    if (!databaseAvailable())
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database unavailable. Try again shortly.');
    next();
  });
  api.use('/auth', authRoutes(config));
  api.use('/users', userRoutes(config));
  api.use('/services', requireAuth(config), serviceRoutes);
  api.use('/incidents', requireAuth(config), incidentRoutes);
  api.get('/dashboard', requireAuth(config), dashboardRoute);
  app.use('/api/v1', api);
  const missing = () => new AppError(404, 'NOT_FOUND', 'Resource not found.');
  app.use('/api', (_req, _res, next) => next(missing()));
  const client = fileURLToPath(new URL('../../client/dist/', import.meta.url));
  if (config.NODE_ENV === 'production' && existsSync(client + 'index.html')) {
    app.use(express.static(client));
    app.get('/{*path}', (_req, res) => res.sendFile(client + 'index.html'));
  }
  app.use((_req, _res, next) => next(missing()));
  app.use(handleError);
  return app;
}
