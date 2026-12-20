import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { Wifi, WifiOff, Radio } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/http';
import { useAuth } from './AuthProvider';
import { cn } from '../components/ui/primitives';

type State = 'Connecting' | 'Live' | 'Reconnecting';
const Connection = createContext<State>('Connecting');
const configuredOrigin = import.meta.env.VITE_SOCKET_ORIGIN as string | undefined;
// Never send a one-time ticket over plaintext or to an origin with URL credentials.
const endpoint =
  configuredOrigin &&
  URL.canParse(configuredOrigin) &&
  configuredOrigin.startsWith('https://') &&
  new URL(configuredOrigin).origin === configuredOrigin
    ? configuredOrigin
    : undefined;
export function ConnectionStatus({ compact = false }: { compact?: boolean }) {
  const status = useContext(Connection);
  const Icon = status === 'Live' ? Wifi : status === 'Connecting' ? Radio : WifiOff;
  return (
    <span
      role="status"
      title={
        status === 'Live' ? 'Live updates connected' : status + ' · Refreshing every 30 seconds'
      }
      className={cn(
        'flex items-center gap-2 text-xs font-medium',
        compact ? 'justify-center px-1 py-2' : 'px-3 py-2',
        status === 'Live' ? 'text-good' : 'text-caution',
      )}
    >
      <Icon size={16} />
      <span className={compact ? 'sr-only' : ''}>{status}</span>
    </span>
  );
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const { session } = useAuth();
  const [state, setState] = useState<State>('Connecting');
  useEffect(() => {
    if (!session) return;
    const socket = io(endpoint || undefined, {
      transports: ['websocket'],
      autoConnect: false,
      reconnection: false,
      timeout: 8000,
      forceNew: true,
    });
    let disposed = false,
      delay = 1000;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let flush: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const versions = new Map<string, number>();
    const health = new Map<string, string>();
    const targets = new Set<string>();
    function accepted(key: string, n: number) {
      if (!Number.isFinite(n) || n <= (versions.get(key) ?? -1)) return false;
      if (versions.size >= 512) versions.delete(versions.keys().next().value!);
      versions.set(key, n);
      return true;
    }
    function refresh(...keys: string[]) {
      for (const key of keys) targets.add(key);
      if (flush) return;
      flush = setTimeout(() => {
        flush = undefined;
        const batch = new Set(targets);
        targets.clear();
        void client.invalidateQueries({
          predicate: ({ queryKey: [root, second] }) =>
            batch.has(String(root)) || batch.has(String(root) + ':' + String(second)),
        });
      }, 150);
    }
    const reconcile = () =>
      refresh('incidents', 'services', 'health', 'dashboard', 'members', 'team');
    async function connect() {
      if (disposed || socket.connected || !navigator.onLine) return;
      try {
        if (endpoint) {
          const response = await api.post<{ data: { ticket: string } }>(
            '/realtime/ticket',
            {},
            { signal: controller.signal },
          );
          socket.auth = { ticket: response.data.data.ticket };
        }
        if (!disposed) socket.connect();
      } catch {
        down();
      }
    }
    function down() {
      if (disposed || retry) return;
      setState('Reconnecting');
      retry = setTimeout(() => {
        retry = undefined;
        void connect();
      }, delay);
      delay = Math.min(15000, delay * 2);
    }
    socket.on('connect', () => {
      if (disposed) return;
      setState('Live');
      delay = 1000;
      clearTimeout(retry);
      retry = undefined;
      // Anything may have changed between the last REST read and this connection.
      versions.clear();
      health.clear();
      reconcile();
    });
    socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect')
        void client.invalidateQueries({ queryKey: ['session'] });
      down();
    });
    socket.on('connect_error', (error) => {
      if (error.message === 'Unauthorized')
        void client.invalidateQueries({ queryKey: ['session'] });
      down();
    });
    socket.on('incident.changed', ({ id, version }: { id: string; version: number }) => {
      if (!accepted('incident:' + id, version)) return;
      const current = client.getQueryData<{ version: number }>(['incidents', id]);
      if (!current || current.version < version) refresh('incidents:' + id);
      refresh('incidents:list', 'dashboard', 'services', 'health');
    });
    socket.on('service.checked', (event: { id: string; slot: string; health: string }) => {
      if (!accepted('check:' + event.id, Date.parse(event.slot))) return;
      refresh('health:' + event.id);
      if (health.get(event.id) !== event.health) {
        health.set(event.id, event.health);
        refresh('services:list', 'services:' + event.id);
      }
    });
    socket.on('service.changed', ({ id }: { id: string }) =>
      refresh('services', 'health:' + id, 'dashboard'),
    );
    socket.on('directory.changed', () => refresh('members', 'team'));
    function online() {
      clearTimeout(retry);
      retry = undefined;
      delay = 1000;
      reconcile();
      if (!socket.connected) void connect();
    }
    function offline() {
      socket.disconnect();
      down();
    }
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    const poll = setInterval(() => {
      if (!socket.connected) reconcile();
    }, 30000);
    void connect();
    return () => {
      disposed = true;
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      controller.abort();
      clearInterval(poll);
      clearTimeout(retry);
      clearTimeout(flush);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, session?.user.id, session?.csrfToken]);
  return <Connection.Provider value={state}>{children}</Connection.Provider>;
}
