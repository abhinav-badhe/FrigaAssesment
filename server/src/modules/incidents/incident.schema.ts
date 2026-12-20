import { z } from 'zod';
import { objectId, pagination } from '../../middleware/input.ts';
import { states, severities } from './domain.ts';

export const reportSchema = z.strictObject({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(2000),
  severity: z.enum(severities),
  serviceId: objectId,
});
export const requestKey = z.string().regex(/^[\x21-\x7e]{1,128}$/);
const expectedVersion = z.number().int().nonnegative();
export const assignmentSchema = z.strictObject({ assigneeId: objectId, expectedVersion });
const note = z.string().trim().min(1).max(1000);
export const transitionSchema = z.discriminatedUnion('to', [
  z.strictObject({ to: z.literal('INVESTIGATING'), expectedVersion, note: note.optional() }),
  z.strictObject({ to: z.literal('IDENTIFIED'), expectedVersion, diagnosis: note }),
  z.strictObject({ to: z.literal('MONITORING'), expectedVersion, mitigation: note }),
  z.strictObject({ to: z.literal('RESOLVED'), expectedVersion, rootCause: note, resolution: note }),
]);
export const queueSchema = pagination.extend({
  q: z.string().trim().max(80).optional(),
  severity: z.enum(severities).optional(),
  status: z.enum(states).optional(),
  serviceId: objectId.optional(),
  assigneeId: z.union([objectId, z.literal('unassigned')]).optional(),
  source: z.enum(['MANUAL', 'AUTOMATIC']).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  active: z.enum(['true', 'false']).optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'dueAt', 'code']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type Report = z.infer<typeof reportSchema>;
export type Queue = z.infer<typeof queueSchema>;
