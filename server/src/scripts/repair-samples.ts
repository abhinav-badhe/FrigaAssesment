import { Incident } from '../modules/incidents/incident.model.ts';
import { Service } from '../modules/services/service.model.ts';
import { User } from '../modules/users/user.model.ts';
import type { Types } from 'mongoose';

// These two imports used placeholder IDs before the demo directory existed.
// Restrict repairs to their exact keys, including the original synthetic marker.
const imported = /^(?:db-check-(?:checkout|search)|sample-batch-1-[0-5]-[0-2])$/;

export async function repairSamples() {
  const samples = await Incident.find({
    source: 'MANUAL',
    simulated: true,
    fixtureKey: imported,
  }).lean();
  const result = { incidents: 0, services: 0 };
  if (!samples.length) return result;

  const reporter = await User.findOne({ fixtureKey: 'admin', role: 'ADMIN' }).orFail();
  const engineers = await User.find({
    fixtureKey: { $in: ['engineer1', 'engineer2'] },
    role: 'ENGINEER',
  }).sort({ fixtureKey: 1 });
  if (!engineers.length) throw new Error('Missing demo engineer');
  const services = await Service.find({
    _id: { $in: samples.map((sample) => sample.serviceId) },
    name: /^\[Test\] /,
    probeKey: { $exists: false },
  }).lean();
  const ids = services.map((service) => service.createdBy);
  for (const sample of samples) {
    if (sample.reporterId) ids.push(sample.reporterId);
    if (sample.assigneeId) ids.push(sample.assigneeId);
    for (const event of sample.events) {
      if (event.actorId) ids.push(event.actorId);
      if (event.assigneeId) ids.push(event.assigneeId);
      if (event.previousAssigneeId) ids.push(event.previousAssigneeId);
    }
  }
  const existing = new Set((await User.find({ _id: { $in: ids } }).select('_id')).map((u) => u.id));
  for (const service of services) {
    if (existing.has(String(service.createdBy))) continue;
    const change = await Service.collection.updateOne(
      { _id: service._id, createdBy: service.createdBy, name: service.name },
      { $set: { createdBy: reporter._id } },
    );
    result.services += change.modifiedCount;
  }
  for (const [position, sample] of samples.entries()) {
    const owner = engineers[position % engineers.length]!;
    const fields: Record<string, Types.ObjectId> = {};
    function replace(path: string, current: Types.ObjectId | null | undefined, id: Types.ObjectId) {
      if (current && !existing.has(String(current))) fields[path] = id;
    }
    replace('reporterId', sample.reporterId, reporter._id);
    replace('assigneeId', sample.assigneeId, owner._id);
    sample.events.forEach((event, index) => {
      const path = 'events.' + index + '.';
      if (event.actorType === 'USER')
        replace(
          path + 'actorId',
          event.actorId,
          event.type === 'TRANSITIONED' ? owner._id : reporter._id,
        );
      replace(path + 'assigneeId', event.assigneeId, owner._id);
      replace(path + 'previousAssigneeId', event.previousAssigneeId, owner._id);
    });
    if (!Object.keys(fields).length) continue;
    // Only this offline repair may correct immutable references. Preserve the timeline and timestamps.
    const change = await Incident.collection.updateOne(
      { _id: sample._id, version: sample.version, fixtureKey: sample.fixtureKey, simulated: true },
      { $set: fields },
    );
    if (!change.matchedCount) throw new Error('Sample changed during repair. Retry preparation.');
    result.incidents += change.modifiedCount;
  }
  return result;
}
