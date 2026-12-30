import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { runSerializable } from '@/lib/serializableTransaction';
import { deleteSchoolRequests } from '@/lib/schoolReset';
import { deliverResetCancellations, enqueueResetCancellations } from '@/lib/resetNotifications';

export async function POST(request: Request) {
  const userSession = await getSessionUser();
  if (!userSession || userSession.role !== 'SCHOOL' || !userSession.schoolId) {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  try {
    const data = await request.json();
    
    // Validate confirmation (school name)
    const school = await prisma.school.findUnique({ where: { id: userSession.schoolId } });
    if (!school || data.confirmationName !== school.name) {
      return NextResponse.json({ error: 'Bestätigungsname stimmt nicht überein.' }, { status: 400 });
    }

    const queued = await runSerializable(async tx => {
      const queued = await enqueueResetCancellations(tx, {
        schoolIds: [school.id], schulamtId: school.schulamtId, reason: 'Die Schule hat ihre Bedarfsmeldungen gelöscht.',
      });
      const result = await deleteSchoolRequests(tx, { schoolId: school.id, actorId: userSession.id });
      return { ...queued, ...result };
    }, { timeout: 30_000 });
    const warnings = await deliverResetCancellations(queued);

    return NextResponse.json({ success: true, deletedRequests: queued.deletedRequests, keptRequests: queued.keptRequests, notificationWarning: warnings.length > 0, notificationWarnings: warnings.length ? warnings : undefined });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      return NextResponse.json({ error: 'Wegen gleichzeitiger Änderungen wurde nichts gelöscht. Bitte versuchen Sie es erneut.' }, { status: 409 });
    }
    console.error('Reset error:', error);
    return NextResponse.json({ error: 'Ein Fehler ist aufgetreten' }, { status: 500 });
  }
}
