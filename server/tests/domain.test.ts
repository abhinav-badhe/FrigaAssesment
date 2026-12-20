import { it, expect } from 'vitest';
import {
  deadline,
  states,
  timing,
  transition,
  type Status,
} from '../src/modules/incidents/domain.ts';

const start = new Date('2026-01-31T23:00:00Z');
const allowed = [
  'OPEN:INVESTIGATING',
  'INVESTIGATING:IDENTIFIED',
  'IDENTIFIED:MONITORING',
  'MONITORING:INVESTIGATING',
  'MONITORING:RESOLVED',
];
for (const status of states)
  for (const to of states) {
    const edge = status + ':' + to;
    it((allowed.includes(edge) ? 'allows ' : 'rejects ') + edge, () => {
      const run = () =>
        transition(
          { status, source: 'MANUAL', assigneeId: 'owner' },
          {
            to,
            diagnosis: 'Diagnosis',
            mitigation: 'Mitigation',
            rootCause: 'Cause',
            resolution: 'Resolution',
          },
          start,
        );
      if (allowed.includes(edge)) expect(run().changes.status).toBe(to);
      else expect(run).toThrow(/not allowed/);
    });
  }
it('requires a diagnosis, mitigation and resolution details independently of transport validation', () => {
  for (const [from, to] of [
    ['INVESTIGATING', 'IDENTIFIED'],
    ['IDENTIFIED', 'MONITORING'],
    ['MONITORING', 'RESOLVED'],
  ] as [Status, Status][]) {
    expect(() =>
      transition({ status: from, source: 'MANUAL', assigneeId: 'owner' }, { to }, start),
    ).toThrow(/required/);
  }
});
it('freezes all SLA targets in elapsed hours and treats equality as on time', () => {
  for (const [severity, hours] of Object.entries({ CRITICAL: 1, HIGH: 4, MEDIUM: 12, LOW: 24 })) {
    const dueAt = deadline(start, severity as Parameters<typeof deadline>[1]);
    expect(dueAt.getTime() - start.getTime()).toBe(hours * 3600000);
    const record = { createdAt: start, dueAt };
    const late = new Date(dueAt.getTime() + 1);
    expect(timing(record, dueAt)).toMatchObject({
      overdue: false,
      remainingMs: 0,
      breached: null,
      resolutionMs: null,
    });
    expect(timing(record, late).overdue).toBe(true);
    expect(timing({ ...record, resolvedAt: dueAt }, late)).toMatchObject({
      breached: false,
      resolutionMs: hours * 3600000,
      remainingMs: null,
    });
    expect(timing({ ...record, resolvedAt: late }, late)).toMatchObject({
      overdue: false,
      breached: true,
    });
  }
});
