import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { setSessionCookie } from '@/lib/auth';
import { createRateLimiter, getClientIp } from '@/lib/rateLimit';
import { isWebRole } from '@/lib/webRoles';
import { z } from 'zod';

const LoginSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
});

// Tight limit per account and origin. Keyed by email alone, anyone could lock a
// known account from outside by sending a few wrong passwords.
const accountOriginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 5 });

// Backstop against guessing one account from many addresses. A single address
// cannot reach it, because the IP limit below applies first.
const accountLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 100 });

// IP-based rate limiter (broader limit per IP). Offices and schools often share
// one address, so a successful login gives its attempt back.
const ipLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 20 });

// Valid bcrypt hash of a random value that was never stored. Comparing against it
// keeps the response time for unknown accounts equal to that of known ones.
const UNKNOWN_ACCOUNT_HASH = '$2b$12$0aas3FeYbVZ5L6PFQvX8eejgU5EqJXXVwlACTOcSxEME2WDkSVTAy';

// Deliberately identical for a wrong password, an unknown address and a reserve
// that is still waiting for approval; the text must not reveal which one applies.
const INVALID_LOGIN_MESSAGE = 'E-Mail-Adresse oder Passwort stimmt nicht. Nach einer neuen Registrierung ist die Anmeldung erst möglich, wenn das Schulamt Sie freigegeben hat.';

export async function POST(request: Request) {
  try {
    // IP-based rate limiting
    const ip = getClientIp(request);
    const { success: ipAllowed } = ipLimiter.check(ip);
    if (!ipAllowed) {
      return NextResponse.json(
        { error: 'Zu viele Anmeldeversuche von dieser Adresse. Bitte warten Sie 15 Minuten.' },
        { status: 429 }
      );
    }

    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > 8 * 1024) {
      return NextResponse.json({ error: 'Ungültige Anmeldedaten.' }, { status: 413 });
    }
    const parsed = LoginSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Ungültige Anmeldedaten.' }, { status: 400 });
    }
    const { password } = parsed.data;
    const normalizedEmail = parsed.data.email.toLowerCase();

    const originKey = `${normalizedEmail}\n${ip}`;
    if (!accountOriginLimiter.check(originKey).success || !accountLimiter.check(normalizedEmail).success) {
      return NextResponse.json(
        { error: 'Zu viele Anmeldeversuche. Bitte warten Sie 15 Minuten.' },
        { status: 429 }
      );
    }

    // Only fetch the fields needed to verify credentials first. The full
    // assignment tree is only loaded after the password has been verified,
    // so failed login attempts don't pay for that expensive query.
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, password: true, sessionVersion: true, isActive: true, role: true },
    });

    // No plaintext fallback – all passwords must be hashed.
    const storedHash = user?.password.startsWith('$2') ? user.password : null;
    const isMatch = await bcrypt.compare(password, storedHash ?? UNKNOWN_ACCOUNT_HASH) && storedHash !== null;

    if (!user || !isMatch || !user.isActive) {
      return NextResponse.json({ error: INVALID_LOGIN_MESSAGE }, { status: 401 });
    }

    // `ADMIN` remains a valid stored value for legacy installations, but it
    // intentionally has no regular web surface in the single-instance model.
    if (!isWebRole(user.role)) {
      return NextResponse.json({ error: 'Dieses technische Konto kann sich nicht an der Weboberfläche anmelden. Die Kontowiederherstellung erfolgt ausschließlich über den Server.' }, { status: 403 });
    }

    const fullUser = await prisma.user.findUnique({
      where: { id: user.id },
      include: {
        school: { include: { locations: { orderBy: { name: 'asc' } } } },
        // Einsatzdaten lädt das Lehrkraft-Dashboard über seinen geschützten,
        // aktualisierbaren Endpunkt; sie gehören nicht in die Login-Antwort.
        teachers: true,
      }
    });

    // A reset may complete while bcrypt is checking the previous hash. Never
    // grant that previous credential the reset account's newer session version.
    if (!fullUser || !fullUser.isActive || !isWebRole(fullUser.role) ||
        fullUser.password !== user.password || fullUser.sessionVersion !== user.sessionVersion) {
      return NextResponse.json({ error: INVALID_LOGIN_MESSAGE }, { status: 401 });
    }
    if (fullUser.role === 'TEACHER' && fullUser.teachers.some(teacher => teacher.status === 'PENDING')) {
      return NextResponse.json({ error: INVALID_LOGIN_MESSAGE }, { status: 401 });
    }

    await setSessionCookie({ id: user.id, sessionVersion: user.sessionVersion }, fullUser.role);
    accountOriginLimiter.reset(originKey);
    accountLimiter.reset(normalizedEmail);
    ipLimiter.refund(ip);

    const { password: storedPassword, ...userWithoutPassword } = fullUser;
    // Password is intentionally stripped before the session payload is returned.
    void storedPassword;
    return NextResponse.json({ success: true, user: userWithoutPassword });

  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Die Anmeldung ist gerade nicht möglich. Bitte versuchen Sie es später erneut.' }, { status: 500 });
  }
}
