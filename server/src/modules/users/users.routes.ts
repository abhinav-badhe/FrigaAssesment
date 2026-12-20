import { Router } from 'express';
import { z } from 'zod';
import type { Config } from '../../config/env.ts';
import { requireAuth, requireCsrf, requireRole } from '../auth/session.ts';
import { AppError, validate } from '../../middleware/http.ts';
import { User, roles } from './user.model.ts';
import { changeRole } from './roles.ts';

const roleBody = z.strictObject({ role: z.enum(roles) });
const pagination = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export function userRoutes(config: Config) {
  const router = Router();
  router.get('/', requireAuth(config), async (req, res) => {
    const query = pagination.safeParse(req.query);
    if (!query.success) throw new AppError(400, 'INVALID_QUERY', 'Invalid page or limit.');
    const { page, limit } = query.data;
    const admin = res.locals.user.role === 'ADMIN';
    const filter = admin ? {} : { role: { $in: ['ADMIN', 'ENGINEER'] as const } };
    const [users, total] = await Promise.all([
      User.find(filter)
        .select('name role')
        .sort({ name: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      User.countDocuments(filter),
    ]);
    res.json({
      data: users.map(({ id, name, role }) => (admin ? { id, name, role } : { id, name })),
      meta: { page, limit, total },
    });
  });
  router.patch(
    '/:id/role',
    requireAuth(config),
    requireRole('ADMIN'),
    requireCsrf,
    validate(roleBody),
    async (req, res) => {
      const id = req.params.id;
      if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))
        throw new AppError(400, 'INVALID_ID', 'Invalid user ID.');
      const { role } = roleBody.parse(req.body);
      const data = await changeRole(res.locals.user.id, res.locals.sessionVersion, id, role);
      res.locals.live.revoke(data.id);
      res.locals.live.directoryChanged();
      res.json({ data });
    },
  );
  return router;
}
