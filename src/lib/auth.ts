import { cookies } from 'next/headers';
import { prisma } from './prisma';
import { jwtVerify, SignJWT } from 'jose';
import { isWebRole } from './webRoles';

function getKey() {
  const secretKey = process.env.JWT_SECRET;
  if (!secretKey) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return new TextEncoder().encode(secretKey);
}

type SessionPayload = { id: string; sessionVersion: number };

export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;
/** The Schulamt account sees all personal data and can create full backups. */
export const AUTHORITY_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export function sessionMaxAgeSeconds(role: string): number {
  return role === 'SCHULAMT' ? AUTHORITY_SESSION_MAX_AGE_SECONDS : SESSION_MAX_AGE_SECONDS;
}

export type SessionUserOptions = {
  /**
   * Permit the minimal authenticated state required to replace a temporary
   * password. All regular API routes must keep the default (`false`).
   */
  allowPasswordChangeRequired?: boolean;
};

export async function signToken(payload: SessionPayload, maxAgeSeconds = SESSION_MAX_AGE_SECONDS) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSeconds}s`)
    .sign(getKey());
}

/** Issue a matching token and cookie from a Route Handler or Server Action. */
export async function setSessionCookie(payload: SessionPayload, role: string) {
  const maxAge = sessionMaxAgeSeconds(role);
  const token = await signToken(payload, maxAge);
  (await cookies()).set('session_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge,
  });
}

export async function verifyToken(token: string): Promise<SessionPayload | null> {
  const session = await readToken(token);
  return session && { id: session.id, sessionVersion: session.sessionVersion };
}

async function readToken(token: string): Promise<(SessionPayload & { issuedAt: number }) | null> {
  try {
    const { payload } = await jwtVerify(token, getKey());
    if (typeof payload.id !== 'string' || typeof payload.sessionVersion !== 'number') {
      return null;
    }
    return { id: payload.id, sessionVersion: payload.sessionVersion, issuedAt: payload.iat ?? 0 };
  } catch {
    return null;
  }
}

/** Also ends tokens issued with a longer lifetime before the role's limit was shortened. */
function isSessionTooOld(issuedAt: number, role: string): boolean {
  return Date.now() / 1000 - issuedAt > sessionMaxAgeSeconds(role);
}

/**
 * Lightweight session lookup – used in all API routes for auth checks.
 * Only fetches school/teacher IDs + role; no heavy assignment joins.
 */
export async function getSessionUser(options: SessionUserOptions = {}) {
  const cookieStore = await cookies();
  const token = cookieStore.get('session_token')?.value;
  if (!token) return null;

  const payload = await readToken(token);
  if (!payload || !payload.id) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.id },
    include: {
      school: { select: { id: true, schulamtId: true } },
      teachers: { select: { id: true, schoolYear: true, status: true, stammschule: { select: { schulamtId: true } } } },
    },
  });

  // Tokens are intentionally tied to an account version. This invalidates every
  // existing browser session after a password reset and immediately blocks pending
  // or deactivated accounts, even when their JWT has not yet expired.
  // A single installation is operated by exactly one Schulamt. Historic ADMIN
  // records stay in the database for compatibility, but must not retain a
  // browser session after the technical web-admin was retired.
  if (!user || !isWebRole(user.role) || !user.isActive || user.sessionVersion !== payload.sessionVersion) return null;
  if (isSessionTooOld(payload.issuedAt, user.role)) return null;
  if (user.role === 'TEACHER' && user.teachers.some(teacher => teacher.status === 'PENDING')) return null;
  if (user.mustChangePassword && !options.allowPasswordChangeRequired) return null;
  return user;
}

/**
 * Full session lookup – only used by /api/auth/me to hydrate the client session.
 * Einsatzdaten werden getrennt geladen und nicht in jede Session-Antwort eingebettet.
 */
export async function getFullSessionUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get('session_token')?.value;
  if (!token) return null;

  const payload = await readToken(token);
  if (!payload || !payload.id) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.id },
    include: {
      school: { include: { locations: { orderBy: { name: 'asc' } } } },
      teachers: true,
    },
  });

  if (!user || !isWebRole(user.role) || !user.isActive || user.sessionVersion !== payload.sessionVersion) return null;
  if (isSessionTooOld(payload.issuedAt, user.role)) return null;
  if (user.role === 'TEACHER' && user.teachers.some(teacher => teacher.status === 'PENDING')) return null;
  return user;
}
