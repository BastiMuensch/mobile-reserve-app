import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { createRateLimiter, getClientIp } from '@/lib/rateLimit';

const ipLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxAttempts: 60 });
const CheckSchema = z.object({ token: z.string().min(1).max(500) });

/** Tells the reset page before typing whether a link still works. It never consumes the link. */
export async function POST(request: Request) {
  if (!ipLimiter.check(getClientIp(request)).success) {
    return NextResponse.json({ error: 'Zu viele Versuche. Bitte warten Sie eine Stunde.' }, { status: 429 });
  }
  const parsed = CheckSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ valid: false });
  try {
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash: crypto.createHash('sha256').update(parsed.data.token).digest('hex') },
      select: { usedAt: true, expiresAt: true },
    });
    return NextResponse.json({ valid: Boolean(resetToken && resetToken.usedAt === null && resetToken.expiresAt > new Date()) });
  } catch {
    console.error('Password reset link check failed.');
    return NextResponse.json({ error: 'Der Link konnte nicht geprüft werden.' }, { status: 500 });
  }
}
