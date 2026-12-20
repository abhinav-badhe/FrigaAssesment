import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Badge, Pager, Sla } from './Common';
import { available } from './Workflow';
import type { Incident } from '../api/incidents';
import { eventName, sourceLabel } from '../pages/Details';
import { Modal } from './ui/primitives';

afterEach(cleanup);
it('keeps the incident source independent of simulation status', () => {
  expect(sourceLabel({ source: 'MANUAL' })).toBe('Manual');
  expect(sourceLabel({ source: 'MANUAL', simulated: true })).toBe('Manual · Simulation');
  expect(sourceLabel({ source: 'AUTOMATIC', simulated: true })).toBe('Automatic · Simulation');
});
const doc: Incident = {
  id: 'record',
  title: 'Order failure',
  description: 'Orders fail at checkout',
  serviceId: 'orders',
  reporterId: 'reporter',
  assigneeId: null,
  code: 'INC-1234ABCD',
  version: 0,
  severity: 'HIGH',
  source: 'MANUAL',
  status: 'OPEN',
  events: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  dueAt: '2026-01-01T04:00:00Z',
  resolvedAt: null,
  remainingMs: 14400000,
  resolutionMs: null,
  overdue: false,
  breached: null,
  rootCause: null,
  resolution: null,
  firstFailureAt: null,
  recoveryConfirmedAt: null,
};
it('shows the SLA boundary and breach in words, not only color', () => {
  const deadline = Date.parse(doc.dueAt);
  const view = render(<Sla row={doc} now={deadline} />);
  expect(screen.getByText(/left/)).toBeTruthy();
  view.rerender(<Sla row={doc} now={deadline + 1} />);
  expect(screen.getByText(/overdue/)).toBeTruthy();
  view.rerender(
    <Sla row={{ ...doc, resolvedAt: doc.dueAt, breached: false }} now={deadline + 1} />,
  );
  expect(screen.getByText('Met SLA')).toBeTruthy();
});
it('exposes severity and status labels', () => {
  render(
    <>
      <Badge value="CRITICAL" />
      <Badge value="INVESTIGATING" />
    </>,
  );
  expect(screen.getByText('Critical')).toBeTruthy();
  expect(screen.getByText('Investigating')).toBeTruthy();
});
it('disables the final page and returns to the previous page', () => {
  let page = 2;
  render(
    <Pager
      meta={{ page, limit: 10, total: 11 }}
      go={(n) => {
        page = n;
      }}
    />,
  );
  fireEvent.click(screen.getByLabelText('Next page'));
  expect(page).toBe(2);
  fireEvent.click(screen.getByLabelText('Previous page'));
  expect(page).toBe(1);
});
it('only permits a bystander to claim an unassigned incident', () => {
  const actor = { id: 'engineer', role: 'ENGINEER' };
  expect(available(doc, actor)).toEqual(['CLAIM']);
  expect(available({ ...doc, assigneeId: 'other' }, actor)).toEqual([]);
  expect(available({ ...doc, assigneeId: actor.id }, actor)).toContain('INVESTIGATING');
  expect(available(doc, { ...actor, role: 'VIEWER' })).toEqual([]);
});
it('requires recovery for automatic resolution and hides mutations after closing', () => {
  const actor = { id: 'admin', role: 'ADMIN' };
  const current: Incident = {
    ...doc,
    source: 'AUTOMATIC',
    status: 'MONITORING',
    assigneeId: 'owner',
  };
  expect(available(current, actor)).not.toContain('RESOLVED');
  expect(available({ ...current, recoveryConfirmedAt: doc.dueAt }, actor)).toContain('RESOLVED');
  expect(available({ ...current, status: 'RESOLVED' }, actor)).toEqual([]);
});
it('distinguishes reassignments in the activity feed', () => {
  expect(
    eventName({
      type: 'ASSIGNED',
      from: 'OPEN',
      to: 'OPEN',
      at: doc.createdAt,
      actorType: 'USER',
      actorId: 'admin',
      previousAssigneeId: 'first',
      assigneeId: 'second',
    }),
  ).toBe('Reassigned incident');
});
it('exposes the dialog name and closes on Escape', () => {
  let closed = false;
  render(
    <Modal
      title="Change role"
      description="Review this change"
      onClose={() => {
        closed = true;
      }}
    >
      <button>Save changes</button>
    </Modal>,
  );
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Change role' }), { key: 'Escape' });
  expect(closed).toBe(true);
});
