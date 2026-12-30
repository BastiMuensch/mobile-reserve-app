import type { Prisma } from '@prisma/client';
import { unperformedAssignmentWhere } from './assignmentHours';
import { toCanonicalUtcDate } from './dateKey';
import { requestLifecyclePlan } from './requestLifecycle';

/** Geleistet: aktive Einsätze vergangener Tage sowie jede gemeldete oder freigegebene Arbeit. */
function performedAssignmentWhere(today: Date): Prisma.AssignmentWhereInput {
  return {
    OR: [
      { status: { in: ['PENDING', 'ACCEPTED'] }, date: { lt: today } },
      { actualHours: { gt: 0 } },
      { actualAdditionalMinutes: { gt: 0 } },
      { hourCorrections: { some: { status: 'PENDING', OR: [{ proposedHours: { gt: 0 } }, { additionalMinutes: { gt: 0 } }] } } },
    ],
  };
}

/**
 * Löscht die Bedarfe einer Schule ohne geleistete Einsätze. Bedarfe mit geleisteten
 * Einsätzen bleiben samt Stundenmeldungen als Nachweis erhalten; laufen sie noch, enden
 * sie und ihre künftigen Einsätze werden storniert.
 */
export async function deleteSchoolRequests(
  tx: Prisma.TransactionClient,
  input: { schoolId: string; actorId: string; now?: Date },
): Promise<{ deletedRequests: number; keptRequests: number }> {
  const now = input.now ?? new Date();
  const today = toCanonicalUtcDate(now);
  const performed = performedAssignmentWhere(today);
  const kept = await tx.request.findMany({
    where: { schoolId: input.schoolId, assignments: { some: performed } },
    select: {
      id: true, date: true, endDate: true, isOpenEnded: true, status: true,
      assignments: { where: performed, orderBy: { date: 'desc' }, take: 1, select: { date: true } },
    },
  });
  const keptIds = kept.map(request => request.id);
  await tx.assignment.deleteMany({ where: { request: { schoolId: input.schoolId, id: { notIn: keptIds } } } });
  const deleted = await tx.request.deleteMany({ where: { schoolId: input.schoolId, id: { notIn: keptIds } } });

  for (const request of kept) {
    if (request.status === 'CANCELLED' || request.status === 'ENDED') continue;
    const running = request.isOpenEnded && !request.endDate || toCanonicalUtcDate(request.endDate ?? request.date) >= today;
    if (!running) continue;
    const { lastDay: plannedLastDay } = requestLifecyclePlan(request, { action: 'CANCEL' }, now);
    const lastPerformed = toCanonicalUtcDate(request.assignments[0].date);
    const lastDay = lastPerformed > plannedLastDay ? lastPerformed : plannedLastDay;
    const cancelled = await tx.assignment.updateMany({
      where: { ...unperformedAssignmentWhere(), requestId: request.id, status: { in: ['PENDING', 'ACCEPTED'] }, date: { gte: today } },
      data: { status: 'REJECTED' },
    });
    await tx.request.update({
      where: { id: request.id },
      data: { status: 'ENDED', endDate: lastDay, endedAt: now, isOpenEnded: false },
    });
    await tx.requestLifecycleEvent.create({ data: {
      requestId: request.id, action: 'CANCEL', actorId: input.actorId, lastDay,
      previousEndDate: request.endDate, wasOpenEnded: request.isOpenEnded, cancelledAssignments: cancelled.count,
    } });
  }
  return { deletedRequests: deleted.count, keptRequests: kept.length };
}
