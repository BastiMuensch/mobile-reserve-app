import { deploymentSchool, type SchoolLocationData } from './schoolLocations';
import { canUseDistanceFallback, requireTeachingSuitability } from './matchingSuitability';
import { canTeacherWorkAtSchool } from '@/lib/teacherSchoolEligibility';
import { Prisma } from '@prisma/client';
import { toLocalDateKey, daysCoveredByLeave, canTeacherCoverRequestHours } from '@/lib/matching';
import { recalculateRequestStatus } from '@/lib/leaveService';
import { sendEmail, generateIcalEvent } from '@/lib/email';
import { enqueueEmailInTransaction } from '@/lib/emailOutbox';
import { sendPushNotification } from '@/lib/push';
import { getSchoolYearForDate } from '@/lib/schoolYear';
import { isValidDateKey, parseDateKeyStrict, toCanonicalUtcDate } from '@/lib/dateKey';
import { getOpenRequestDays, getRequestCoverageStatus } from '@/lib/requestDays';
import { enqueueHomeSchoolNotifications } from '@/lib/homeSchoolNotifications';
import { assignmentLessonHours, assignmentStartHour, resolveAssignmentLessonHours } from '@/lib/assignmentTiming';
import { hasAssignmentBookingConflict } from '@/lib/assignmentBooking';
import { emailDate, requestEmailDetails, requestEmailLabel, type EmailRequest } from './requestEmail';

/**
 * Der Kern einer Zuweisung: prüfen, anlegen, benachrichtigen.
 *
 * Lag bisher vollständig in /api/assign. Die Sammel-Besetzung (Idealbesetzung) gibt
 * mehrere Zuweisungen auf einmal frei und braucht exakt dieselben Prüfungen – zwei
 * Kopien derselben Regeln wären eine Einladung, dass die eine irgendwann strenger ist
 * als die andere.
 */

/** Die Lehrkraft ist an mindestens einem der Zieltage bereits verplant. */
export class DoubleBookingError extends Error {
  conflictDateKeys: string[];
  constructor(conflictDateKeys: string[]) {
    super('Double booking detected');
    this.name = 'DoubleBookingError';
    this.conflictDateKeys = conflictDateKeys;
  }
}

/**
 * Die Lehrkraft ist an mindestens einem der Zieltage längerfristig abwesend
 * (Mutterschutz, Elternzeit, ...). Das Matching blendet solche Lehrkräfte bereits aus;
 * hier wird der Weg an der Kandidatenliste vorbei abgesichert.
 */
export class OnLeaveError extends Error {
  leaveDateKeys: string[];
  constructor(leaveDateKeys: string[]) {
    super('Teacher is on leave');
    this.name = 'OnLeaveError';
    this.leaveDateKeys = leaveDateKeys;
  }
}

/** Die Lehrkraft hat für mindestens einen Zieltag einen ungeplanten Ausfall gemeldet. */
export class AbsenceConflictError extends Error {
  dateKeys: string[];
  constructor(dateKeys: string[]) {
    super('Teacher has reported absence');
    this.name = 'AbsenceConflictError';
    this.dateKeys = dateKeys;
  }
}

/** Die Einsatzschule liegt außerhalb der verbindlichen Einschränkung. */
export class OnlyStammschuleError extends Error {
  constructor() {
    super('Diese Lehrkraft darf ausschließlich an ihrer Stammschule eingesetzt werden.');
    this.name = 'OnlyStammschuleError';
  }
}

/** Die Lehrkraft ist nicht im Status ACTIVE. */
export class TeacherInactiveError extends Error {
  status: string;
  constructor(status: string) {
    super(`Teacher is not active (status: ${status})`);
    this.name = 'TeacherInactiveError';
    this.status = status;
  }
}

/** Angefragte Stunden überschreiten den noch offenen Bedarf. */
export class HoursExceededError extends Error {
  dateKey: string;
  requestedHours: number;
  openHours: number;
  constructor(dateKey: string, requestedHours: number, openHours: number) {
    super(`Requested hours (${requestedHours}) exceed open hours (${openHours}) for ${dateKey}`);
    this.name = 'HoursExceededError';
    this.dateKey = dateKey;
    this.requestedHours = requestedHours;
    this.openHours = openHours;
  }
}

/** Derselbe Tag kommt mehrfach im Zuweisungs-Payload vor. */
export class DuplicateDayInPayloadError extends Error {
  constructor() {
    super('Duplicate day in assignment payload');
    this.name = 'DuplicateDayInPayloadError';
  }
}

/** Mandantenprüfung fehlgeschlagen (Schulamt-Konflikt). */
export class TenantMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantMismatchError';
  }
}

/** Ein Tag liegt außerhalb des Zeitraums der Anforderung. */
export class OutsidePeriodError extends Error {
  dateKey: string;
  constructor(dateKey: string) {
    super('Date outside request period');
    this.name = 'OutsidePeriodError';
    this.dateKey = dateKey;
  }
}

/** Die gewählte Jahreszeile der Lehrkraft passt nicht zum Einsatztag. */
export class SchoolYearMismatchError extends Error {
  constructor() {
    super('Teacher belongs to a different school year');
    this.name = 'SchoolYearMismatchError';
  }
}

/** Ein ausdrücklich als nicht besetzbar abgeschlossener Bedarf darf nicht implizit wieder aufleben. */
export class RequestNotAssignableError extends Error {
  status: string;
  constructor(status: string) {
    super(`Request is not assignable (status: ${status})`);
    this.name = 'RequestNotAssignableError';
    this.status = status;
  }
}

export type AssignmentEntry = { date: string | Date; hours: number; lessonHours?: string | null };

export type AssignServiceResult = {
  createdCount: number;
  entries: AssignmentEntry[];
  warning?: string;
  cancelledHoursByDate?: { date: string; hours: number }[];
};

export class PlanningSettingsChangedError extends Error {
  constructor(message = 'Die Einstellung „Mangel an Reserven“ wurde geändert. Bitte die Reservensuche oder Idealbesetzung neu laden.') {
    super(message);
    this.name = 'PlanningSettingsChangedError';
  }
}

/**
 * Kombiniert Personen- und Zeitraumfilter bewusst mit AND. Zwei OR-Schlüssel im
 * selben JavaScript-Objekt würden sich gegenseitig überschreiben und könnten dadurch
 * eine Abwesenheit einer anderen Lehrkraft als Konflikt behandeln.
 */
export function buildTeacherLeaveOverlapWhere(
  teacherId: string,
  userId: string | null,
  rangeStart: Date,
  rangeEnd: Date
): Prisma.LeavePeriodWhereInput {
  return {
    AND: [
      userId
        ? {
            OR: [
              { teacherId },
              { teacher: { userId } },
            ],
          }
        : { teacherId },
      { startDate: { lte: rangeEnd } },
      { OR: [{ endDate: null }, { endDate: { gte: rangeStart } }] },
    ],
  };
}

/** "12.05.2026" aus einem lokalen Tagesschlüssel – für Fehlermeldungen und E-Mails. */
export function formatDateKey(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('de-DE');
}

function getUtcWeekRange(date: Date): { weekStart: Date; weekEnd: Date; weekKey: string } {
  const day = date.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMon = (day + 6) % 7;
  const weekStart = new Date(date);
  weekStart.setUTCDate(date.getUTCDate() - diffToMon);
  weekStart.setUTCHours(0, 0, 0, 0);

  const weekEnd = new Date(weekStart);
  weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
  weekEnd.setUTCHours(23, 59, 59, 999);

  return { weekStart, weekEnd, weekKey: weekStart.toISOString().slice(0, 10) };
}

/**
 * Legt die Zuweisungen einer Lehrkraft für eine Anforderung an – innerhalb einer bereits
 * geöffneten Transaktion, damit der Aufrufer mehrere Zuweisungen gemeinsam abbrechen
 * kann. Wirft bei Konflikten die definierten Fehlerklassen.
 */
export async function validateAndCreateAssignments(
  tx: Prisma.TransactionClient,
  input: { requestId: string; teacherId: string; entries: AssignmentEntry[]; schulamtId?: string; allowTimetableOverride?: boolean; allowSuitabilityOverride?: boolean; distanceFallback?: boolean; expectedReserveShortageMode?: boolean; expectedGeneralMatchingEnabled?: boolean }
): Promise<AssignServiceResult> {
  const { requestId, teacherId, entries, schulamtId } = input;
  if (entries.length === 0) return { createdCount: 0, entries: [] };

  // 1. Eingaben strikt validieren und kanonisieren
  const parsedEntries: { dateKey: string; canonicalDate: Date; hours: number }[] = [];
  for (const entry of entries) {
    const rawDate = typeof entry.date === 'string'
      ? entry.date
      : toLocalDateKey(toCanonicalUtcDate(entry.date));
    if (!isValidDateKey(rawDate)) {
      throw new Error(`Ungültiger Datumsschlüssel: ${rawDate}`);
    }
    const canonicalDate = parseDateKeyStrict(rawDate);
    if (!canonicalDate) {
      throw new Error(`Ungültiges Datum: ${rawDate}`);
    }
    if (typeof entry.hours !== 'number' || entry.hours <= 0 || !Number.isInteger(entry.hours)) {
      throw new Error(`Ungültige Stundenzahl für ${rawDate}: ${entry.hours}`);
    }
    parsedEntries.push({ dateKey: rawDate, canonicalDate, hours: entry.hours });
  }

  // Doppelte Tage im selben Payload ablehnen
  const dateKeys = parsedEntries.map(e => e.dateKey);
  if (new Set(dateKeys).size !== dateKeys.length) {
    throw new DuplicateDayInPayloadError();
  }

  // 2. Anforderung und Lehrkraft innerhalb der Transaktion laden
  const request = await tx.request.findUnique({
    where: { id: requestId },
    include: {
      school: { select: { id: true, schulamtId: true } },
      assignments: {
        where: { status: { in: ['PENDING', 'ACCEPTED'] } },
        select: { date: true, hours: true, lessonHours: true, status: true, cancelledHours: true },
      },
    },
  });
  if (!request) throw new Error(`Anforderung ${requestId} nicht gefunden.`);

  const coverageStatus = getRequestCoverageStatus(request, request.assignments);
  if (coverageStatus !== 'PENDING' && coverageStatus !== 'PARTIALLY_FILLED') {
    throw new RequestNotAssignableError(coverageStatus);
  }

  if (schulamtId && request.school.schulamtId !== schulamtId) {
    throw new TenantMismatchError('Forbidden: Anforderung gehört nicht zu Ihrem Schulamt.');
  }

  const teacher = await tx.teacher.findUnique({
    where: { id: teacherId },
    include: { stammschule: { select: { id: true, schulamtId: true } } },
  });
  if (!teacher) throw new Error(`Lehrkraft ${teacherId} nicht gefunden.`);

  if (schulamtId && teacher.stammschule?.schulamtId !== schulamtId) {
    throw new TenantMismatchError('Forbidden: Lehrkraft gehört nicht zu Ihrem Schulamt.');
  }

  if (!canTeacherWorkAtSchool(teacher, request.schoolId)) {
    throw new OnlyStammschuleError();
  }

  // Nur ACTIVE zulassen
  if (teacher.status !== 'ACTIVE') {
    throw new TeacherInactiveError(teacher.status);
  }
  const profile = request.school.schulamtId ? await tx.schulamtProfile.findUnique({
    where: { userId: request.school.schulamtId },
    select: { reserveShortageMode: true, generalMatchingEnabled: true, specialistRequestsEnabled: true },
  }) : null;
  if (input.expectedGeneralMatchingEnabled !== undefined && input.expectedGeneralMatchingEnabled !== (profile?.generalMatchingEnabled === true)) {
    throw new PlanningSettingsChangedError('Die Einstellung „Besetzungsvorschläge“ wurde geändert. Bitte die Suche neu laden.');
  }
  const confirmedFallback = input.distanceFallback === true && canUseDistanceFallback(teacher, request, profile ?? {});
  requireTeachingSuitability(teacher, request, input.allowSuitabilityOverride || confirmedFallback, profile ?? {});

  // 3. Schuljahres- und Zeitraumprüfung
  const periodStart = toCanonicalUtcDate(request.date);
  const periodEnd = request.endDate
    ? toCanonicalUtcDate(request.endDate)
    : (request.isOpenEnded ? null : periodStart);

  const timetableConflictDates: string[] = [];
  for (const entry of parsedEntries) {
    if (getSchoolYearForDate(entry.canonicalDate) !== teacher.schoolYear) {
      throw new SchoolYearMismatchError();
    }
    if (entry.canonicalDate < periodStart || (periodEnd && entry.canonicalDate > periodEnd)) {
      throw new OutsidePeriodError(entry.dateKey);
    }
    const alreadyAssignedHours = request.assignments.reduce((sum, assignment) =>
      ['PENDING', 'ACCEPTED'].includes(assignment.status) && toLocalDateKey(toCanonicalUtcDate(assignment.date)) === entry.dateKey
        ? sum + assignment.hours : sum, 0);
    if (!canTeacherCoverRequestHours(teacher, request, entry.canonicalDate, entry.hours, alreadyAssignedHours)) {
      timetableConflictDates.push(entry.dateKey);
    }
  }
  // Ausschließlich die ausdrücklich bestätigte Einzelzuweisung darf vom regulären
  // Einsatzplan abweichen. Automatische Vorschläge und Sammel-Freigaben bleiben strikt.
  if (timetableConflictDates.length > 0 && !input.allowTimetableOverride) {
    throw new TimetableConflictError(timetableConflictDates);
  }

  // 4. Sicherstellen, dass Stunden den noch offenen Bedarf je Tag nicht überschreiten
  const openDays = getOpenRequestDays(request, request.assignments);
  const openHoursByDay = new Map(openDays.map(d => [d.date, d.hours]));
  for (const entry of parsedEntries) {
    const openForDay = openHoursByDay.get(entry.dateKey) ?? 0;
    if (entry.hours > openForDay) {
      throw new HoursExceededError(entry.dateKey, entry.hours, openForDay);
    }
  }

  // Resolve immutable lesson snapshots before checking the teacher's day. A day
  // stays bound to one site; only known, disjoint blocks on other requests share it.
  const proposedEntries = parsedEntries.map(entry => ({
    ...entry,
    lessonHours: resolveAssignmentLessonHours({
      request, teacher, date: entry.canonicalDate, hours: entry.hours,
      existing: request.assignments.filter(assignment => toLocalDateKey(toCanonicalUtcDate(assignment.date)) === entry.dateKey),
      allowTimetableOverride: input.allowTimetableOverride,
    }),
  }));

  // 5. Doppelbuchungsprüfung
  const canonicalDates = parsedEntries.map(e => e.canonicalDate);
  const existingAssignments = await tx.assignment.findMany({
    where: {
      teacherId,
      status: { not: 'REJECTED' },
      date: { in: canonicalDates },
    },
    select: { id: true, requestId: true, date: true, hours: true, lessonHours: true, status: true, request: { select: { status: true, schoolId: true, locationId: true } } },
  });
  const conflictKeys = proposedEntries.filter(entry => hasAssignmentBookingConflict(existingAssignments, {
    date: entry.canonicalDate, hours: entry.hours, lessonHours: entry.lessonHours,
    requestId, schoolId: request.schoolId, locationId: request.locationId,
  })).map(entry => entry.dateKey);
  if (conflictKeys.length > 0) {
    throw new DoubleBookingError(conflictKeys);
  }
  // Legacy imports can leave an active assignment on a cancelled request.
  // Retire these rows only inside the successful assignment transaction.
  const cancelledIds = existingAssignments.filter(assignment => assignment.status === 'CANCELLED' || assignment.request?.status === 'CANCELLED').map(assignment => assignment.id);
  if (cancelledIds.length > 0) {
    await tx.assignment.updateMany({
      where: { id: { in: cancelledIds }, teacherId, status: { not: 'REJECTED' }, OR: [{ status: 'CANCELLED' }, { request: { status: 'CANCELLED' } }] },
      data: { status: 'REJECTED' },
    });
  }

  // 6. Tagesgenaue Absence-Prüfung
  const absences = await tx.absence.findMany({
    where: {
      teacherId,
      date: { in: canonicalDates },
    },
    select: { date: true },
  });
  if (absences.length > 0) {
    const absenceKeys = absences.map(a => toLocalDateKey(toCanonicalUtcDate(a.date)));
    throw new AbsenceConflictError(absenceKeys);
  }

  // 7. Längere Abwesenheiten (personenbezogen über userId)
  const minTime = Math.min(...canonicalDates.map(d => d.getTime()));
  const maxTime = Math.max(...canonicalDates.map(d => d.getTime()));
  const rangeStart = new Date(minTime);
  const rangeEnd = new Date(maxTime);
  rangeEnd.setUTCHours(23, 59, 59, 999);

  const leaves = await tx.leavePeriod.findMany({
    where: buildTeacherLeaveOverlapWhere(teacherId, teacher.userId, rangeStart, rangeEnd),
    select: { teacherId: true, startDate: true, endDate: true },
  });
  const leaveDateKeys = daysCoveredByLeave(leaves, dateKeys);
  if (leaveDateKeys.length > 0) throw new OnLeaveError(leaveDateKeys);

  // 8. Wochenarbeitszeit (maxWeeklyHours) und Überstundenwarnung
  const warnings: string[] = timetableConflictDates.length > 0
    ? [`Manuelle Ausnahme vom regulären Einsatzplan für ${timetableConflictDates.map(formatDateKey).join(', ')} bestätigt.`]
    : [];
  const weekGroups = new Map<string, { weekStart: Date; weekEnd: Date; entries: typeof parsedEntries }>();
  for (const entry of parsedEntries) {
    const { weekStart, weekEnd, weekKey } = getUtcWeekRange(entry.canonicalDate);
    const group = weekGroups.get(weekKey);
    if (group) group.entries.push(entry);
    else weekGroups.set(weekKey, { weekStart, weekEnd, entries: [entry] });
  }

  for (const { weekStart, weekEnd, entries: weekEntries } of weekGroups.values()) {
    const existingWeekAssignments = await tx.assignment.findMany({
      where: {
        teacherId,
        status: { in: ['PENDING', 'ACCEPTED'] },
        date: { gte: weekStart, lte: weekEnd },
        request: { status: { not: 'CANCELLED' } },
      },
      select: { hours: true, actualHours: true },
    });
    const currentHours = existingWeekAssignments.reduce((sum, a) => sum + (a.actualHours ?? a.hours), 0);
    const addedHours = weekEntries.reduce((sum, e) => sum + e.hours, 0);
    const totalHours = currentHours + addedHours;

    // Fachliche Regel abgeleitet aus matching.ts:
    // In Notsituationen/Personalmangel lässt das System Mehrarbeit/Überstunden zu
    // (im Matching mit SCORE_OVERTIME_PENALTY gewichtet statt hart ausgefiltert).
    // Daher blockieren wir Zuweisungen bei Überstunden nicht, sondern geben eine
    // explizite Warnung im Ergebnis zurück.
    if (totalHours > teacher.maxWeeklyHours) {
      warnings.push(
        `Die Zuweisung überschreitet in der Woche vom ${weekStart.toLocaleDateString('de-DE')} die reguläre Wochenarbeitszeit von ${teacher.maxWeeklyHours} Stunden (geplant: ${totalHours} Stunden).`
      );
    }
  }

  // 9. Zuweisungen anlegen und Status aktualisieren
  // Read the owning office's setting in the same transaction. A client can verify
  // its preview, but cannot override this central policy through the assignment API.
  const reserveShortageMode = profile?.reserveShortageMode === true;
  if (input.expectedReserveShortageMode !== undefined && input.expectedReserveShortageMode !== reserveShortageMode) {
    throw new PlanningSettingsChangedError();
  }
  const rows = proposedEntries.map(e => ({
    requestId,
    teacherId,
    date: e.canonicalDate,
    hours: e.hours,
    // Ignore any client-supplied snapshot and resolve from the current transaction.
    lessonHours: e.lessonHours,
    cancelledHours: reserveShortageMode ? Math.max(0, (openHoursByDay.get(e.dateKey) ?? 0) - e.hours) : 0,
  }));

  await tx.assignment.createMany({ data: rows });
  await recalculateRequestStatus(tx, requestId);

  return {
    createdCount: rows.length,
    entries: rows.map(row => ({ date: row.date, hours: row.hours, lessonHours: row.lessonHours })),
    warning: warnings.length > 0 ? warnings.join(' ') : undefined,
    cancelledHoursByDate: rows.filter(row => row.cancelledHours > 0).map(row => ({ date: toLocalDateKey(row.date), hours: row.cancelledHours })),
  };
}

/** The account address wins; the maintained teacher contact is the fallback. */
export function resolveTeacherNotificationRecipient(teacher: { email?: string | null; user?: { email: string | null } | null }): string | null {
  const loginEmail = teacher.user?.email?.trim();
  if (loginEmail) return loginEmail;
  const contactEmail = teacher.email?.trim();
  return contactEmail || null;
}

/** Die Lehrkraft ist zum konkreten Unterrichtszeitfenster nicht verfügbar. */
export class TimetableConflictError extends Error {
  dateKey: string;
  dateKeys: string[];
  constructor(dateKeys: string | string[]) {
    super('Teacher schedule does not cover requested lesson hours');
    this.name = 'TimetableConflictError';
    this.dateKeys = typeof dateKeys === 'string' ? [dateKeys] : dateKeys;
    this.dateKey = this.dateKeys[0];
  }
}

type NotifyInput = {
  cancelledHoursByDate?: { date: string; hours: number }[];
  teacher: { name: string; email?: string | null; userId: string | null; user?: { email: string | null } | null };
  request: {
    id?: string;
    className?: string | null;
    date?: Date | string;
    endDate?: Date | string | null;
    isOpenEnded?: boolean;
    location?: SchoolLocationData | null;
    startHour: number;
    schedule?: string | null;
    schoolType: string;
    substitutedTeacher: string;
    comments: string | null;
    school: { name: string; address: string; user?: { id: string; email: string | null } | null };
  };
  entries: AssignmentEntry[];
  schulamtId: string;
};

export type QueuedNotificationResult = { outboxIds: string[]; warnings: string[] };

function assignmentDayDetails(entries: AssignmentEntry[]): string {
  return entries.map(entry => {
    const startHour = assignmentStartHour(entry);
    const start = startHour === null ? 'Beginn bitte mit der Schule abstimmen' : `Beginn: ${startHour}. Stunde`;
    const slots = assignmentLessonHours(entry);
    const lessons = slots ? `, Unterrichtsstunden: ${slots.map(hour => `${hour}.`).join(', ')}` : '';
    const date = new Date(entry.date).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' });
    return `- ${date}: ${entry.hours} Stunde(n), ${start}${lessons}`;
  }).join('\n');
}

function assignmentEmailDetails(request: NotifyInput['request'], entries: AssignmentEntry[], audience: 'SCHOOL' | 'TEACHER'): string {
  const destination = deploymentSchool(request.school, request.location);
  const schoolTypes: Record<string, string> = { GRUNDSCHULE: 'Grundschule', MITTELSCHULE: 'Mittelschule', GS_MS: 'Grund- und Mittelschule' };
  return `Ihre Einsatztage:\n${assignmentDayDetails(entries)}\n\n`
    + `Einsatzdetails:\n${requestEmailDetails(request, audience)}\nAdresse: ${destination.address}\n`
    + `Schulart: ${schoolTypes[request.schoolType] || request.schoolType}\n\n`
    // Free-text notes can repeat the absent teacher's name. Reserve emails and
    // their calendar attachments therefore refer to the authenticated portal.
    + (request.comments?.trim() ? `Hinweise der Schule:\n${audience === 'SCHOOL' ? request.comments.trim() : 'Bitte lesen Sie die Hinweise der Schule nach der Anmeldung im Portal.'}\n\n` : '');
}

function assignmentPeriod(entries: AssignmentEntry[]): string {
  const dates = [...new Set(entries.map(entry => toLocalDateKey(new Date(entry.date))))].sort();
  if (!dates.length) return '';
  return dates.length === 1 ? emailDate(dates[0]) : `${emailDate(dates[0])} – ${emailDate(dates[dates.length - 1])}`;
}

function assignmentCalendarAttachments(
  entries: AssignmentEntry[],
  destination: { name: string; address: string }, body: string,
) {
  const events = entries.map(entry => {
    const start = toCanonicalUtcDate(new Date(entry.date));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    // A lesson number is not a clock time. Until schools maintain bell times,
    // use a DATE event with an exclusive next-day end and retain the exact lessons.
    const timing = assignmentDayDetails([entry]);
    return {
      start, end, allDay: true,
      summary: `Mobile Reserve Einsatz: ${destination.name}`,
      description: `${timing}\nUhrzeit bitte mit der Schule abstimmen.\n\n${body}`,
      location: destination.address,
    };
  });
  return events.length > 0
    ? [{ filename: 'einsatz.ics', content: generateIcalEvent(events), contentType: 'text/calendar' }]
    : undefined;
}

/** Builds and persists assignment emails within the caller's business transaction. */
export async function enqueueAssignmentEmailsInTransaction(
  tx: Prisma.TransactionClient,
  { teacher, request, entries, schulamtId, cancelledHoursByDate = [] }: NotifyInput & { teacher: { id: string }; request: { id: string } },
): Promise<QueuedNotificationResult> {
  const destination = deploymentSchool(request.school, request.location);
  const outboxIds: string[] = [];
  const warnings: string[] = [];

  const teacherRecipient = resolveTeacherNotificationRecipient(teacher);
  if (teacherRecipient) {
    const body = `Ihnen wurden neue Einsatzstunden an der Schule ${destination.name} zugewiesen.\n\n${assignmentEmailDetails(request, entries, 'TEACHER')}`
      + 'Nächster Schritt:\nBitte prüfen und bestätigen Sie den Einsatz in Ihrem Portal. Die Termine finden Sie auch im Kalenderanhang.';
    const queued = await enqueueEmailInTransaction(tx, {
      to: teacherRecipient, subject: `Neuer Einsatz: ${destination.name} · ${assignmentPeriod(entries)}`, body, schulamtId,
      attachments: assignmentCalendarAttachments(entries, destination, body),
    });
    if (queued.outboxId) outboxIds.push(queued.outboxId);
    if (queued.warning) warnings.push(queued.warning);
  }

  if (request.school.user?.email) {
    const queued = await enqueueEmailInTransaction(tx, {
      to: request.school.user.email,
      subject: `Zuweisung: ${requestEmailLabel(request)} · ${assignmentPeriod(entries)}`,
      body: `Der Anforderung wurde die Lehrkraft ${teacher.name} zugewiesen.\n\nMobile Reserve: ${teacher.name}\n\n${assignmentEmailDetails(request, entries, 'SCHOOL')}` + cancelledHoursNotice(cancelledHoursByDate),
      schulamtId,
    });
    if (queued.outboxId) outboxIds.push(queued.outboxId);
    if (queued.warning) warnings.push(queued.warning);
  }
  const home = await enqueueHomeSchoolNotifications(tx, {
    where: { teacherId: teacher.id, requestId: request.id, date: { in: entries.map(entry => toCanonicalUtcDate(entry.date)) }, status: 'PENDING' },
    event: 'ASSIGNED', schulamtId,
  });
  outboxIds.push(...home.outboxIds);
  warnings.push(...home.warnings);
  return { outboxIds, warnings };
}

export function cancelledHoursNotice(days: { date: string; hours: number }[]): string {
  if (days.length === 0) return '';
  return '\n\nMangel an Reserven: Die folgenden Reststunden können nicht besetzt werden und sind abgesagt:\n'
    + days.map(day => `- ${formatDateKey(day.date)}: ${day.hours} Stunde(n) abgesagt`).join('\n')
    + '\nDer Bedarf ist für diese Tage mit der oben genannten Teilbesetzung abgeschlossen. Weitere unbesetzte Tage der Anfrage bleiben offen.';
}

/** Post-commit only; failure for one recipient must not suppress the other. */
export async function notifyAssignmentPush(teacher: NotifyInput['teacher'], schoolName: string, schoolUserId?: string): Promise<string[]> {
  const recipients = [
    { userId: teacher.userId, label: 'Lehrkraft' },
    { userId: schoolUserId, label: 'Schule' },
  ];
  return runIndependentNotificationTasks(recipients.filter(recipient => recipient.userId).map(recipient => async () => {
    try {
      await sendPushNotification(recipient.userId!, {
        title: 'Neue Zuweisung',
        body: `Neue Einsatzstunden an der Schule ${schoolName} wurden zugewiesen.`,
      });
      return null;
    } catch (error) {
      console.error('Push failed:', error);
      return `Die Push-Benachrichtigung an die ${recipient.label} konnte nicht zugestellt werden.`;
    }
  }));
}

export type NotificationResult = {
  delivered: boolean;
  warnings: string[];
};

/** Execute all recipients even when one transport fails. */
export async function runIndependentNotificationTasks(
  tasks: readonly (() => Promise<string | null>)[],
  onError: (error: unknown) => void = (error) => console.error('Benachrichtigungsempfänger fehlgeschlagen:', error),
): Promise<string[]> {
  const warnings: string[] = [];
  for (const task of tasks) {
    try {
      const warning = await task();
      if (warning) warnings.push(warning);
    } catch (error) {
      onError(error);
      warnings.push('Eine Benachrichtigung konnte nicht verarbeitet werden.');
    }
  }
  return warnings;
}

/**
 * Benachrichtigt Lehrkraft (Push + E-Mail mit Kalendereintrag) und Schule.
 * Bewusst NACH dem Commit aufzurufen: Ein fehlgeschlagener Versand darf eine bereits
 * gespeicherte Zuweisung nicht zurückrollen.
 */
export async function notifyAssignment({ teacher, request, entries, schulamtId }: NotifyInput): Promise<NotificationResult> {
  const destination = deploymentSchool(request.school, request.location);
  const warnings: string[] = [];

  warnings.push(...await notifyAssignmentPush(teacher, destination.name, request.school.user?.id));

  const teacherRecipient = resolveTeacherNotificationRecipient(teacher);
  if (teacherRecipient) {
    try {
      const body = `Ihnen wurden neue Einsatzstunden an der Schule ${destination.name} zugewiesen.\n\n${assignmentEmailDetails(request, entries, 'TEACHER')}`;

      const delivered = await sendEmail(
        teacherRecipient,
        `Neuer Einsatz: ${destination.name} · ${assignmentPeriod(entries)}`,
        body,
        schulamtId,
        assignmentCalendarAttachments(entries, destination, body)
      );
      if (!delivered) warnings.push('Die E-Mail an die Lehrkraft wurde nicht sofort zugestellt. Prüfen Sie gegebenenfalls die Mail-Warteschlange.');
    } catch (error) {
      console.error('Zuweisungs-Mail an Lehrkraft fehlgeschlagen:', error);
      warnings.push('Die E-Mail an die Lehrkraft konnte nicht verarbeitet werden.');
    }
  }

  if (request.school.user?.email) {
    try {
      const delivered = await sendEmail(
        request.school.user.email,
        `Zuweisung: ${requestEmailLabel(request)} · ${assignmentPeriod(entries)}`,
        `Der Anforderung wurde die Lehrkraft ${teacher.name} zugewiesen.\n\nMobile Reserve: ${teacher.name}\n\n${assignmentEmailDetails(request, entries, 'SCHOOL')}`,
        schulamtId
      );
      if (!delivered) warnings.push('Die E-Mail an die Schule wurde nicht sofort zugestellt. Prüfen Sie gegebenenfalls die Mail-Warteschlange.');
    } catch (error) {
      console.error('Zuweisungs-Mail an Schule fehlgeschlagen:', error);
      warnings.push('Die E-Mail an die Schule konnte nicht verarbeitet werden.');
    }
  }

  return { delivered: warnings.length === 0, warnings };
}

type NotifyCancelInput = {
  request?: EmailRequest;
  teacher: { name: string; email?: string | null; userId: string | null; user?: { email: string | null } | null };
  schoolName: string;
  entries: AssignmentEntry[];
  schulamtId: string;
  /** Kurze Begründung für die Lehrkraft, z.B. "Die Lehrkraft ist zurück." */
  reason: string;
};

/** Persists the cancellation email before the caller commits its business change. */
export async function enqueueCancellationEmailInTransaction(
  tx: Prisma.TransactionClient,
  { teacher, schoolName, entries, schulamtId, reason, request }: NotifyCancelInput,
): Promise<QueuedNotificationResult> {
  const teacherRecipient = resolveTeacherNotificationRecipient(teacher);
  if (!teacherRecipient) return { outboxIds: [], warnings: [] };
  const list = entries
    .map(e => `- ${emailDate(e.date)}: ${e.hours} Stunde(n)`)
    .join('\n');
  const queued = await enqueueEmailInTransaction(tx, {
    to: teacherRecipient,
    subject: `Einsatz storniert: ${schoolName} · ${assignmentPeriod(entries)}`,
    body: `Folgende Einsätze an der Schule ${schoolName} entfallen.\n\n`
      + (request ? `Betroffene Anforderung:\n${requestEmailDetails(request, 'TEACHER')}\n\n` : '')
      + `Entfallene Einsatztage:\n${list}\n\n` +
      `Grund: ${reason}\n\n` +
      'Bitte tragen Sie die Termine aus Ihrem Kalender aus.',
    schulamtId,
  });
  return {
    outboxIds: queued.outboxId ? [queued.outboxId] : [],
    warnings: queued.warning ? [queued.warning] : [],
  };
}

/**
 * Teilt einer Lehrkraft mit, dass Einsätze entfallen – per Push nach dem Commit.
 *
 * Die E-Mail wird vorher mit enqueueCancellationEmailInTransaction dauerhaft
 * eingereiht. So ist Push hier bewusst die einzige externe Aktion.
 */
export async function notifyAssignmentsCancelled({ teacher, schoolName }: NotifyCancelInput): Promise<NotificationResult> {
  const warnings: string[] = [];
  if (teacher.userId) {
    const pushed = await sendPushNotification(teacher.userId, {
      title: 'Einsatz entfällt',
      body: `Ihre Einsätze an der Schule ${schoolName} wurden storniert.`,
    }).then(() => true).catch(e => {
      console.error('Push failed:', e);
      return false;
    });
    if (!pushed) warnings.push('Die Push-Benachrichtigung an die Lehrkraft konnte nicht zugestellt werden.');
  }

  return { delivered: warnings.length === 0, warnings };
}
