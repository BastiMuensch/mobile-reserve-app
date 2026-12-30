import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { createRateLimiter, getClientIp } from '@/lib/rateLimit';
import bcrypt from 'bcryptjs';
import { runSerializable } from '@/lib/serializableTransaction';
import { deliverResetCancellations, enqueueResetCancellations } from '@/lib/resetNotifications';

const resetLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxAttempts: 3 }); // 3 per hour

export async function POST(request: Request) {
  const userSession = await getSessionUser();
  if (!userSession || userSession.role !== 'SCHULAMT') {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  const ip = getClientIp(request);
  const { success } = resetLimiter.check(ip);
  if (!success) {
    return NextResponse.json(
      { error: 'Zu viele Reset-Versuche. Bitte warten Sie eine Stunde.' },
      { status: 429 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const { confirmationPhrase, password } = body;

    if (confirmationPhrase !== 'RESET') {
      return NextResponse.json(
        { error: 'Ungültige Bestätigungsphrase. Bitte geben Sie exakt "RESET" ein.' },
        { status: 400 }
      );
    }

    if (!password || typeof password !== 'string') {
      return NextResponse.json(
        { error: 'Passwortbestätigung erforderlich.' },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userSession.id }
    });

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return NextResponse.json(
        { error: 'Passwort ist nicht korrekt.' },
        { status: 403 }
      );
    }
    // A real app would archive these to a different table.
    // For this prototype, we'll delete the assignments, requests, and absences.
    const schools = await prisma.school.findMany({ where: { schulamtId: userSession.id }, select: { id: true } });
    const schoolIds = schools.map(s => s.id);

    const teachers = await prisma.teacher.findMany({ where: { stammschuleId: { in: schoolIds } }, select: { id: true } });
    const teacherIds = teachers.map(t => t.id);

    const queued = await runSerializable(async tx => {
      const queued = await enqueueResetCancellations(tx, {
        schoolIds, schulamtId: userSession.id, reason: 'Das Schulamt hat alle Bedarfe und Einsätze zurückgesetzt.',
      });
      await tx.absence.deleteMany({ where: { teacherId: { in: teacherIds } } });
      await tx.leavePeriod.deleteMany({ where: { teacherId: { in: teacherIds } } });
      await tx.assignment.deleteMany({ where: { request: { schoolId: { in: schoolIds } } } });
      await tx.request.deleteMany({ where: { schoolId: { in: schoolIds } } });
      // Noch nicht freigegebene Registrierungen bleiben offen; ihr Zugang ist weiterhin gesperrt.
      await tx.teacher.updateMany({
        where: { stammschuleId: { in: schoolIds }, status: { not: 'PENDING' } },
        data: { status: 'ACTIVE' }
      });
      return queued;
    }, { timeout: 30_000 });
    const warnings = await deliverResetCancellations(queued);

    return NextResponse.json({ success: true, message: "System reset successfully.", notificationWarning: warnings.length > 0, notificationWarnings: warnings.length ? warnings : undefined });
  } catch {
    return NextResponse.json({ error: 'Die Daten konnten nicht zurückgesetzt werden.' }, { status: 500 });
  }
}
