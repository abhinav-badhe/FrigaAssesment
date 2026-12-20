import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { probeKeys } from '../services/service.model.ts';

export const modes = ['healthy', 'slow', 'error', 'timeout'] as const;
export type Mode = (typeof modes)[number];
export type Observation = {
  result: 'HEALTHY' | 'DEGRADED' | 'FAILED' | 'UNKNOWN';
  durationMs: number;
  httpStatus?: number;
  failureKind?: 'HTTP' | 'CONNECTION' | 'TIMEOUT';
};
export function registered(key: unknown): key is (typeof probeKeys)[number] {
  return typeof key === 'string' && probeKeys.some((k) => k === key);
}
export function classify(status: number, durationMs: number): Observation {
  if (status < 200 || status >= 300)
    return { result: 'FAILED', durationMs, httpStatus: status, failureKind: 'HTTP' };
  return { result: durationMs > 1000 ? 'DEGRADED' : 'HEALTHY', durationMs, httpStatus: status };
}

// The target address and ephemeral port come exclusively from our own private listener.
// No DNS, proxy agent, URL parsing or redirect following is involved.
export class DemoProbes {
  private states = new Map<string, Mode>();
  private listener = createServer((req, res) => {
    const key = req.url?.slice(1);
    if (req.method !== 'GET' || !registered(key)) {
      res.writeHead(404).end();
      return;
    }
    const mode = this.mode(key);
    const finish = () => res.writeHead(mode === 'error' ? 503 : 200, { Connection: 'close' }).end();
    if (mode === 'timeout') return;
    if (mode === 'slow') {
      const timer = setTimeout(finish, 1100);
      res.once('close', () => clearTimeout(timer));
    } else finish();
  });
  constructor() {
    this.listener.maxConnections = 12;
    this.listener.headersTimeout = 3000;
    this.listener.requestTimeout = 5000;
    this.listener.setTimeout(32000, (s) => s.destroy());
  }
  mode(key: string) {
    return this.states.get(key) ?? 'healthy';
  }
  set(key: string, mode: Mode) {
    if (!registered(key) || !modes.includes(mode)) throw new Error('Invalid simulation');
    this.states.set(key, mode);
  }
  async start() {
    if (this.listener.listening) return;
    this.listener.listen(0, '127.0.0.1');
    await once(this.listener, 'listening');
  }
  async check(key: string, timeout: number, signal: AbortSignal): Promise<Observation> {
    if (!registered(key)) throw new Error('Unknown probe');
    const address = this.listener.address();
    if (!address || typeof address === 'string') throw new Error('Simulator unavailable');
    signal.throwIfAborted();
    const start = performance.now();
    const elapsed = () => Math.ceil(performance.now() - start);
    return new Promise<Observation>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: address.port,
          path: '/' + key,
          agent: false,
          signal,
          method: 'GET',
        },
        (res) => {
          clearTimeout(timer);
          res.resume();
          resolve(classify(res.statusCode ?? 500, elapsed()));
        },
      );
      const timer = setTimeout(() => {
        resolve({ result: 'FAILED', durationMs: elapsed(), failureKind: 'TIMEOUT' });
        req.destroy();
      }, timeout);
      req.once('error', () => {
        clearTimeout(timer);
        if (signal.aborted) reject(signal.reason);
        else resolve({ result: 'FAILED', durationMs: elapsed(), failureKind: 'CONNECTION' });
      });
      req.end();
    });
  }
  async close() {
    this.states.clear();
    if (!this.listener.listening) return;
    const closed = once(this.listener, 'close');
    this.listener.close();
    this.listener.closeAllConnections();
    await closed;
  }
}
