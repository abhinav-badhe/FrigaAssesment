import { AppError } from '../../middleware/http.ts';
import { Incident } from '../incidents/incident.model.ts';
import { User, type Role } from './user.model.ts';

// The single server process serializes team changes and future owner assignments.
// Recheck the actor after waiting, not just at the HTTP boundary.
let pending = Promise.resolve();
export function withTeamLock<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
export function changeRole(actor: string, version: number, id: string, role: Role) {
  return withTeamLock(async () => {
    if (!(await User.exists({ _id: actor, role: 'ADMIN', sessionVersion: version })))
      throw new AppError(403, 'FORBIDDEN', 'Admin access required.');
    const target = await User.findById(id);
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Team member not found.');
    if (target.role === role)
      throw new AppError(409, 'UNCHANGED_ROLE', 'This role is already assigned.');
    if (target.role === 'ADMIN' && !(await User.exists({ _id: { $ne: id }, role: 'ADMIN' })))
      throw new AppError(409, 'LAST_ADMIN', 'The team must have an Admin.');
    if (
      role === 'VIEWER' &&
      (await Incident.exists({ assigneeId: id, status: { $ne: 'RESOLVED' } }))
    )
      throw new AppError(409, 'ACTIVE_OWNER', 'Reassign active incidents first.');
    const updated = await User.findOneAndUpdate(
      { _id: id, role: target.role },
      { $set: { role }, $inc: { sessionVersion: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated) throw new AppError(409, 'ROLE_CONFLICT', 'Refresh the team list and try again.');
    return { id: updated.id, name: updated.name, role: updated.role };
  });
}
