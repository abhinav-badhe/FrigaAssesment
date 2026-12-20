import { Router } from 'express';
import { parse, objectId } from '../../middleware/input.ts';
import { requireCsrf, requireRole } from '../auth/session.ts';
import {
  reportSchema,
  assignmentSchema,
  transitionSchema,
  queueSchema,
  requestKey,
} from './incident.schema.ts';
import {
  getIncident,
  detail,
  listIncidents,
  reportIncident,
  assign,
  advance,
} from './incident.service.ts';

export const incidentRoutes = Router();
const writers = [requireRole('ADMIN', 'ENGINEER'), requireCsrf];
incidentRoutes.get('/', async (req, res) => {
  res.json(await listIncidents(parse(queueSchema, req.query)));
});
incidentRoutes.get('/:id', async (req, res) => {
  res.json({ data: detail(await getIncident(parse(objectId, req.params.id))) });
});
incidentRoutes.post('/', ...writers, async (req, res) => {
  const key = parse(requestKey, req.get('Idempotency-Key'));
  const { doc, created } = await reportIncident(
    parse(reportSchema, req.body),
    res.locals.user.id,
    key,
  );
  res.status(created ? 201 : 200).json({ data: detail(doc) });
});
incidentRoutes.patch('/:id/assignment', ...writers, async (req, res) => {
  const { assigneeId, expectedVersion } = parse(assignmentSchema, req.body);
  const { user, sessionVersion } = res.locals;
  const result = await assign(
    parse(objectId, req.params.id),
    user,
    sessionVersion,
    assigneeId,
    expectedVersion,
  );
  res.json({ data: detail(result) });
});
incidentRoutes.post('/:id/transitions', ...writers, async (req, res) => {
  const result = await advance(
    parse(objectId, req.params.id),
    res.locals.user,
    parse(transitionSchema, req.body),
  );
  res.json({ data: detail(result) });
});
