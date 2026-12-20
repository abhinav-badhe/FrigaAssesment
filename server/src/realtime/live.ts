import { randomBytes } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { parse } from 'cookie';
import { Server } from 'socket.io';
import type { Config } from '../config/env.ts';
import { authenticate, cookieName } from '../modules/auth/session.ts';
import { User } from '../modules/users/user.model.ts';
import { AppError } from '../middleware/http.ts';

declare module 'express-serve-static-core' {
  interface Locals {
    live: LiveUpdates;
  }
}
type Identity = Awaited<ReturnType<typeof authenticate>>;
type Events = {
  'incident.changed': (event: { id: string; version: number }) => void;
  'service.checked': (event: { id: string; slot: string; health: string }) => void;
  'service.changed': (event: { id: string }) => void;
  'directory.changed': () => void;
};
type SocketServer = Server<
  Record<string, never>,
  Events,
  Record<string, never>,
  { session: Identity }
>;

export class LiveUpdates {
  private io?: SocketServer;
  private tickets = new Map<string, { session: Identity; until: number }>();
  private sweep?: NodeJS.Timeout;
  private verifying = false;
  private attempts = 0;
  private resetAt = 0;

  // A short-lived, single-use handle bridges a same-origin REST proxy to a separate WebSocket host.
  issue(session: Identity) {
    if (this.tickets.size >= 512)
      throw new AppError(429, 'RATE_LIMITED', 'Try reconnecting shortly.');
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(ticket, { session, until: Date.now() + 15000 });
    return ticket;
  }
  private async consume(ticket: unknown) {
    if (typeof ticket !== 'string') throw new Error('Unauthorized');
    const item = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!item || item.until <= Date.now()) throw new Error('Expired');
    const { session } = item;
    if (!(await User.exists({ _id: session.identity.id, sessionVersion: session.version })))
      throw new Error('Revoked');
    return session;
  }
  attach(server: HttpServer, config: Config) {
    if (this.io) return;
    const io: SocketServer = new Server(server, {
      transports: ['websocket'],
      serveClient: false,
      maxHttpBufferSize: 4096,
      connectTimeout: 5000,
      allowRequest: (req, done) => {
        const now = Date.now();
        if (now >= this.resetAt) {
          this.resetAt = now + 60000;
          this.attempts = 0;
        }
        const allowed =
          req.headers.origin === config.APP_ORIGIN &&
          ++this.attempts <= 240 &&
          io.engine.clientsCount < 256;
        done(null, allowed);
      },
    });
    this.io = io;
    io.use(async (socket, next) => {
      try {
        if (Object.keys(socket.handshake.auth).some((k) => k !== 'ticket'))
          throw new Error('Invalid handshake');
        const token = parse(socket.handshake.headers.cookie ?? '')[cookieName];
        const session =
          socket.handshake.auth.ticket !== undefined
            ? await this.consume(socket.handshake.auth.ticket)
            : await authenticate(config, token);
        if (session.expires <= Date.now()) throw new Error('Expired');
        socket.data.session = session;
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
    io.on('connection', (socket) => {
      const { identity, expires } = socket.data.session;
      void socket.join(identity.id);
      const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, expires - Date.now()));
      socket.once('disconnect', () => clearTimeout(expiry));
      // This channel is read-only: clients cannot publish changes or select rooms.
      socket.use(() => {
        socket.disconnect(true);
      });
    });
    this.sweep = setInterval(() => {
      for (const [key, value] of this.tickets)
        if (value.until <= Date.now()) this.tickets.delete(key);
      const sockets = [...io.sockets.sockets.values()];
      if (!sockets.length || this.verifying) return;
      this.verifying = true;
      const ids = [...new Set(sockets.map((s) => s.data.session.identity.id))];
      void User.find({ _id: { $in: ids } })
        .select('_id +sessionVersion')
        .then((users) => {
          const versions = new Map(users.map((u) => [String(u._id), u.sessionVersion]));
          for (const socket of sockets) {
            const s = socket.data.session;
            if (versions.get(s.identity.id) !== s.version) socket.disconnect(true);
          }
        })
        .catch(() => {
          for (const socket of sockets) socket.disconnect(true);
        })
        .finally(() => {
          this.verifying = false;
        });
    }, 15000);
    this.sweep.unref();
  }
  revoke(id: string) {
    for (const [key, item] of this.tickets)
      if (item.session.identity.id === id) this.tickets.delete(key);
    this.io?.in(id).disconnectSockets(true);
  }
  incident(doc: { _id: unknown; version: number }) {
    this.io?.emit('incident.changed', { id: String(doc._id), version: doc.version });
  }
  checked(id: string, slot: Date, health: string) {
    this.io?.emit('service.checked', { id, slot: slot.toISOString(), health });
  }
  service(id: string) {
    this.io?.emit('service.changed', { id });
  }
  directoryChanged() {
    this.io?.emit('directory.changed');
  }
  async close() {
    clearInterval(this.sweep);
    this.tickets.clear();
    this.io?.disconnectSockets(true);
    await this.io?.close();
    this.io = undefined;
  }
}
