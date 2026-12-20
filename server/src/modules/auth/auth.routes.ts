import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Config } from '../../config/env.ts';
import { AppError, validate } from '../../middleware/http.ts';
import { User } from '../users/user.model.ts';
import { loginSchema, registerSchema } from './auth.schema.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { issueSession, clearSession, requireAuth, requireCsrf } from './session.ts';

export function authRoutes(config: Config, registrationEnabled: boolean) {
  const router = Router();
  const limit = rateLimit({
    windowMs: 15 * 60000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.')),
  });
  if (registrationEnabled) {
    router.post('/register', limit, validate(registerSchema), async (req, res) => {
      const { email, name, password } = registerSchema.parse(req.body);
      const user = await User.create({
        name,
        emailNormalized: email,
        passwordHash: await hashPassword(password),
        role: 'VIEWER',
      });
      res.status(201).json({ data: { id: user.id, name, email, role: user.role } });
    });
  }
  router.post('/login', limit, validate(loginSchema), async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await User.findOne({ emailNormalized: email }).select(
      '+passwordHash +sessionVersion',
    );
    const valid = await verifyPassword(user?.passwordHash, password);
    if (!user || !valid)
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    await issueSession(
      res,
      config,
      { id: user.id, email, name: user.name, role: user.role },
      user.sessionVersion,
    );
  });
  router.get('/me', requireAuth(config), (_req, res) => {
    const { user, csrfToken } = res.locals;
    res.json({ data: { user, csrfToken, demoMode: config.DEMO_MODE } });
  });
  router.post('/logout', requireAuth(config), requireCsrf, async (_req, res) => {
    await User.updateOne(
      { _id: res.locals.user.id, sessionVersion: res.locals.sessionVersion },
      { $inc: { sessionVersion: 1 } },
    );
    res.locals.live.revoke(res.locals.user.id);
    clearSession(res, config);
    res.status(204).end();
  });
  return router;
}
