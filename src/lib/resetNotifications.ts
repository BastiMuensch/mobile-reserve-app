import type { Prisma } from '@prisma/client';
import { enqueueCancellationEmailInTransaction, notifyAssignmentsCancelled, runIndependentNotificationTasks } from './assignService';
import { unperformedAssignmentWhere } from './assignmentHours';
import { toCanonicalUtcDate } from './dateKey';
import { deliverOutboxIds } from './emailOutbox';
import { enqueueHomeSchoolNotifications } from './homeSchoolNotifications';
import { deploymentSchoolName } from './schoolLocations';

type Cancellation = Parameters<typeof notifyAssignmentsCancelled>[0];

/**
 * Reiht vor dem Löschen aller Bedarfe die Absagen für heutige und künftige Einsätze ein:
 * je Reserve und Einsatzort eine Nachricht, dazu die Hinweise an Stammschulen.
 */
export async function enqueueResetCancellations(
  tx: Prisma.TransactionClient,
  input: { schoolIds: string[]; schulamtId: string | null; reason: string },
): Promise<{ outboxIds: string[]; warnings: string[]; cancellations: Cancellation[] }> {
  const where: Prisma.AssignmentWhereInput = {
    ...unperformedAssignmentWhere(),
    request: { schoolId: { in: input.schoolIds }, status: { not: 'CANCELLED' } },
    status: { in: ['PENDING', 'ACCEPTED'] },
    date: { gte: toCanonicalUtcDate(new Date()) },
  };
  const home = await enqueueHomeSchoolNotifications(tx, { where, event: 'CANCELLED', schulamtId: input.schulamtId });
  const affected = await tx.assignment.findMany({
    where,
    select: {
      date: true, hours: true, teacherId: true,
      teacher: { select: { name: true, email: true, userId: true, user: { select: { email: true } } } },
      request: { select: { schoolId: true, locationId: true, location: { select: { name: true } }, school: { select: { name: true } } } },
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
  });
  const groups = new Map<string, Cancellation>();
  for (const { teacherId, teacher, request, date, hours } of affected) {
    const key = `${teacherId}:${request.schoolId}:${request.locationId ?? ''}`;
    const group = groups.get(key);
    if (group) group.entries.push({ date, hours });
    else groups.set(key, {
      teacher, schoolName: deploymentSchoolName(request), entries: [{ date, hours }],
      schulamtId: input.schulamtId ?? undefined, reason: input.reason,
    });
  }
  const outboxIds = [...home.outboxIds];
  const warnings = [...home.warnings];
  for (const cancellation of groups.values()) {
    const queued = await enqueueCancellationEmailInTransaction(tx, cancellation);
    outboxIds.push(...queued.outboxIds);
    warnings.push(...queued.warnings);
  }
  return { outboxIds, warnings, cancellations: [...groups.values()] };
}

/** Nach dem Commit: vorgemerkte E-Mails zustellen und die betroffenen Reserven per Push informieren. */
export async function deliverResetCancellations(
  queued: Awaited<ReturnType<typeof enqueueResetCancellations>>,
): Promise<string[]> {
  const warnings = [...queued.warnings];
  const delivery = await deliverOutboxIds(queued.outboxIds);
  if (delivery.delivered < queued.outboxIds.length) warnings.push('Mindestens eine E-Mail wurde nicht sofort zugestellt.');
  warnings.push(...await runIndependentNotificationTasks(queued.cancellations.map(cancellation => async () => {
    const result = await notifyAssignmentsCancelled(cancellation);
    return result.warnings.length > 0 ? result.warnings.join(' ') : null;
  })));
  return warnings;
}
