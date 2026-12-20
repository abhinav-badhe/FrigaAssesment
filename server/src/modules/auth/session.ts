import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { RequestHandler, Response } from 'express';
import type { Config } from '../../config/env.ts';
import { AppError } from '../../middleware/http.ts';
import { User, type Role } from '../users/user.model.ts';

export const cookieName = 'incidentflow_session';
const issuer = 'incidentflow-api';
const audience = 'incidentflow-web';
const invalidSession = () => new AppError(401, 'UNAUTHENTICATED', 'Please sign in again.');
type Identity = { id: string; role: Role; name: string; email: string };
declare module 'express-serve-static-core' {
  interface Locals {
    socketSession: Awaited<ReturnType<typeof authenticate>>;
    user: Identity;
    csrfToken: string;
    sessionVersion: number;
    requestId: string;
  }
}

function cookieOptions(config: Config) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.NODE_ENV === 'production',
    path: '/',
  };
}
function csrf(config: Config, id: string) {
  return createHmac('sha256', Buffer.from(config.JWT_SECRET, 'hex'))
    .update('csrf:' + id)
    .digest('hex');
}
export async function issueSession(res: Response, config: Config, user: Identity, version: number) {
  const jti = randomUUID();
  const token = await new SignJWT({ version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(issuer)
    .setAudience(audience)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(config.SESSION_MINUTES + 'm')
    .sign(Buffer.from(config.JWT_SECRET, 'hex'));
  res.cookie(cookieName, token, {
    ...cookieOptions(config),
    maxAge: config.SESSION_MINUTES * 60000,
  });
  res.json({ data: { user, csrfToken: csrf(config, jti), demoMode: config.DEMO_MODE } });
}
export function clearSession(res: Response, config: Config) {
  res.clearCookie(cookieName, cookieOptions(config));
}
export async function authenticate(config: Config, token: unknown) {
  if (typeof token !== 'string') throw invalidSession();
  const verified = await jwtVerify(token, Buffer.from(config.JWT_SECRET, 'hex'), {
    issuer,
    audience,
    algorithms: ['HS256'],
    maxTokenAge: config.SESSION_MINUTES * 60,
    requiredClaims: ['exp', 'jti', 'sub', 'iat'],
  }).catch(() => {
    throw invalidSession();
  });
  const { sub, jti, version, exp } = verified.payload;
  if (
    !exp ||
    !sub ||
    !/^[a-f\d]{24}$/.test(sub) ||
    typeof jti !== 'string' ||
    !jti ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  )
    throw invalidSession();
  const user = await User.findOne({ _id: sub, sessionVersion: version });
  if (!user) throw invalidSession();
  return {
    identity: { id: sub, name: user.name, email: user.emailNormalized, role: user.role },
    version,
    jti,
    expires: exp * 1000,
  };
}
export function requireAuth(config: Config): RequestHandler {
  return async (req, res, next) => {
    res.locals.socketSession = await authenticate(config, req.cookies?.[cookieName]);
    const { identity, version, jti } = res.locals.socketSession;
    res.locals.user = identity;
    res.locals.sessionVersion = version;
    res.locals.csrfToken = csrf(config, jti);
    next();
  };
}
export function requireRole(...roles: Role[]): RequestHandler {
  return (_req, res, next) => {
    if (!roles.includes(res.locals.user.role))
      throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions.');
    next();
  };
}
export function trustedOrigin(config: Config): RequestHandler {
  return (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin') !== config.APP_ORIGIN)
      throw new AppError(403, 'INVALID_ORIGIN', 'Untrusted origin.');
    next();
  };
}
export const requireCsrf: RequestHandler = (req, res, next) => {
  const actual = Buffer.from(req.get('X-CSRF-Token') ?? '');
  const expected = Buffer.from(res.locals.csrfToken);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new AppError(403, 'INVALID_CSRF', 'Invalid CSRF token.');
  next();
};
