import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser, setSessionCookie } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const headers = { 'Cache-Control': 'no-store' };
const BodySchema = z.object({ keepPushEndpoint: z.string().max(2048).optional() }).strict();

/**
 * Ends every other session of the account, for example after losing a device.
 * The current browser gets a cookie for the new session version. Push
 * subscriptions of the other devices are removed as well, since they would
 * otherwise keep receiving notifications without a session.
 */
export async function POST(request: Request) {
  try {
    const session = await getSessionUser();
    if (!session) return NextResponse.json({ error: 'Nicht angemeldet.' }, { status: 401, headers });

    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Ungültige Eingabe.' }, { status: 400, headers });
    const { keepPushEndpoint } = parsed.data;

    const revoked = await prisma.$transaction(async tx => {
      // Compare-and-swap: a concurrent password reset must not be overtaken.
      const updated = await tx.user.updateMany({
        where: { id: session.id, isActive: true, sessionVersion: session.sessionVersion },
        data: { sessionVersion: { increment: 1 } },
      });
      if (updated.count !== 1) return false;
      await tx.pushSubscription.deleteMany({
        where: { userId: session.id, ...(keepPushEndpoint ? { endpoint: { not: keepPushEndpoint } } : {}) },
      });
      return true;
    });
    if (!revoked) {
      return NextResponse.json({ error: 'Das Konto wurde in der Zwischenzeit geändert. Bitte melden Sie sich erneut an.' }, { status: 409, headers });
    }

    await setSessionCookie({ id: session.id, sessionVersion: session.sessionVersion + 1 }, session.role);
    return NextResponse.json({ success: true }, { headers });
  } catch {
    console.error('Revoking other sessions failed.');
    return NextResponse.json({ error: 'Ein Fehler ist aufgetreten.' }, { status: 500, headers });
  }
}
