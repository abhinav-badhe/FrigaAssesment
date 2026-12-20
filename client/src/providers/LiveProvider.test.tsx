import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LiveProvider, ConnectionStatus } from './LiveProvider';

const transport = vi.hoisted(() => {
  const listeners = new Map<string, (value?: unknown) => void>();
  return {
    listeners,
    connected: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: () => listeners.clear(),
    on: (key: string, listener: (value?: unknown) => void) => listeners.set(key, listener),
  };
});
vi.mock('socket.io-client', () => ({ io: () => transport }));
vi.mock('./AuthProvider', () => ({
  useAuth: () => ({ session: { user: { id: 'viewer' }, csrfToken: 'test' } }),
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  transport.connected = false;
});

function setup() {
  vi.useFakeTimers();
  const client = new QueryClient();
  const refresh = vi.spyOn(client, 'invalidateQueries');
  const view = render(
    <QueryClientProvider client={client}>
      <LiveProvider>
        <ConnectionStatus />
      </LiveProvider>
    </QueryClientProvider>,
  );
  function send(name: string, value?: unknown) {
    act(() => {
      transport.listeners.get(name)?.(value);
      vi.advanceTimersByTime(200);
    });
  }
  return { view, send, refresh };
}
it('coalesces bursts and drops duplicate or out-of-order incident and service events', () => {
  const { send, refresh } = setup();
  transport.connected = true;
  send('connect');
  expect(screen.getByText('Live')).toBeTruthy();
  refresh.mockClear();
  act(() => {
    for (const version of [3, 4, 4])
      transport.listeners.get('incident.changed')?.({ id: 'incident', version });
    vi.advanceTimersByTime(200);
  });
  send('incident.changed', { id: 'incident', version: 2 });
  expect(refresh).toHaveBeenCalledTimes(1);
  const sample = { id: 'service', slot: '2026-12-20T06:10:00Z', health: 'HEALTHY' };
  send('service.checked', sample);
  send('service.checked', sample);
  send('service.checked', { ...sample, slot: '2026-12-20T06:09:00Z' });
  expect(refresh).toHaveBeenCalledTimes(2);
});
it('polls while disconnected, reconciles on reconnect and cleans timers and listeners', () => {
  const { view, send, refresh } = setup();
  send('disconnect', 'transport close');
  expect(screen.getByText('Reconnecting')).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(30000);
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  transport.connected = true;
  send('connect');
  expect(refresh).toHaveBeenCalledTimes(2);
  act(() => {
    vi.advanceTimersByTime(30000);
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(transport.listeners.size).toBe(0);
  expect(transport.disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
