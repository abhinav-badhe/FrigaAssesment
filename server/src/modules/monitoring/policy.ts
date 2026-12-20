import type { Observation } from './probe.ts';

export function slotAt(time: number, interval: number) {
  return new Date(Math.floor(time / interval) * interval);
}
export function isStale(last: Date | null | undefined, interval: number, now = Date.now()) {
  return !!last && now - last.getTime() >= 2 * interval;
}
export function streak(
  previous: {
    lastProcessedSlot?: Date | null;
    checkIntervalMs?: number | null;
    failures: number;
    successes: number;
    failureStartedAt?: Date | null;
  },
  sample: { slot: Date; checkedAt: Date; result: Observation['result'] },
  interval: number,
) {
  const contiguous =
    previous.checkIntervalMs === interval &&
    previous.lastProcessedSlot?.getTime() === sample.slot.getTime() - interval;
  const failures = sample.result === 'FAILED' ? (contiguous ? previous.failures : 0) + 1 : 0;
  const successes = sample.result === 'HEALTHY' ? (contiguous ? previous.successes : 0) + 1 : 0;
  return {
    failures,
    successes,
    failureStartedAt: failures > 1 ? previous.failureStartedAt : failures ? sample.checkedAt : null,
    lastProcessedSlot: sample.slot,
    lastCheckedAt: sample.checkedAt,
    checkIntervalMs: interval,
  };
}
