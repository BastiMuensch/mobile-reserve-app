import { approvedLessons } from './requestChanges';
import { schoolFreeReason } from './schoolCalendar';
import { deploymentCoordinates } from './schoolLocations';
import { canTeacherWorkAtSchool } from '@/lib/teacherSchoolEligibility';
import { Teacher, School, Request, Absence, LeavePeriod } from '@prisma/client'
import { getSchoolYearForDate } from '@/lib/schoolYear'
import { getClassContinuity, mondayOf, type ClassContinuity, type ContinuityAssignment } from '@/lib/classContinuity'
import { parseDateKeyStrict, toCanonicalUtcDate, toLocalDateInputValue } from '@/lib/dateKey'
import { parseStoredTimetable } from '@/lib/timetable'
import { leaveEndDateKey } from '@/lib/leave';
import { qualificationTokens, requestedTeachingSchoolType, matchesTeachingSchoolType, teachingSuitability, suitabilityOrder, type MatchSuitability, type MatchingOptions } from '@/lib/matchingSuitability';
import { hasAssignmentBookingConflict } from '@/lib/assignmentBooking';
import { assignmentLessonHours, resolveAssignmentLessonHours } from '@/lib/assignmentTiming';

// Earth radius in kilometers
const R = 6371

/**
 * Bewertung einer Lehrkraft für eine Anfrage. Bewusst als exportierte Konstanten statt
 * als Zahlen im Code: Die Sammel-Besetzung (src/lib/batchMatching.ts) bewertet nach
 * demselben Schema, und zwei getrennte Zahlenreihen würden über kurz oder lang
 * auseinanderlaufen.
 */
export const SCORE_STAMMSCHULE = 1000      // eigene Lehrkraft der anfragenden Schule
export const SCORE_QUALIFICATION = 500     // geforderte Qualifikation (oder "Alles")
export const SCORE_PREFERRED_TYPE = 15     // gewünschte Schulart passt
export const SCORE_WRONG_TYPE = -10        // andere Schulart gewünscht (außer "BOTH")
export const SCORE_DISTANCE_FACTOR = 100   // Standardmodus: FACTOR / (1 + km)
export const SCORE_OVERTIME = -5000        // Wochenstunden bereits ausgeschöpft
// Fachlehrkraft-Bedarf: Fachlehrkräfte sind knapp und gehen auch der Stammschule vor.
export const SCORE_SPECIALIST_EXACT = 2000 // passende (oder beliebige) Fachrichtung
export const SCORE_SPECIALIST_OTHER = 1000 // Fachlehrkraft, Fachrichtung abweichend/unbekannt

// Haversine formula to calculate distance between two lat/lng coordinates in km
export function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * (Math.PI / 180)
  const dLon = (lon2 - lon1) * (Math.PI / 180)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

export type TeacherAssignmentForMatching = ContinuityAssignment & { date: Date; actualHours?: number | null }

/** Cancelled demand no longer occupies a reserve, even if an imported assignment remains active. */
export function isActiveMatchingAssignment(assignment: ContinuityAssignment): boolean {
  return assignment.status !== 'REJECTED' && assignment.status !== 'CANCELLED'
    && assignment.request?.status !== 'CANCELLED' && assignment.hours > 0;
}

// Only the fields we need from an Absence record for matching purposes
export type AbsenceForMatching = Pick<Absence, 'teacherId' | 'date'>

// Longer absence over a date range (Mutterschutz, Elternzeit, ...). endDate === null
// means open-ended ("bis auf Weiteres").
export type LeavePeriodForMatching = Pick<LeavePeriod, 'teacherId' | 'startDate' | 'endDate'>

export type TeacherWithDistance = Teacher & {
  distanceToSchool: number;
  matchScore: number;
  suitability: MatchSuitability;
  matchReasons: string[];
  assignedHours: number;
  classContinuity?: ClassContinuity;
  isOvertime?: boolean;
  hasConflict?: boolean;
  conflictDates?: string[];
  /** Tatsächlich durch diese Schuljahreszeile abdeckbare Tage eines jahresübergreifenden Bedarfs. */
  eligibleDateKeys?: string[];
  /** Tatsächlich verfügbare Stunden je angebotenem Einsatztag. */
  availableHoursByDate?: Record<string, number>;
}

/** Berlin calendar day represented at UTC midnight, matching stored school dates. */
export function toLocalDayStart(date: Date | string): Date {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? parseDateKeyStrict(date) : toCanonicalUtcDate(new Date(date));
}

/** Format a canonical school-day Date; real timestamps must be normalized first. */
export function toLocalDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Monday–Sunday school-day boundaries, independent of host timezone and DST. */
export function getWeekBounds(date: Date): { weekStart: Date; weekEnd: Date } {
  const weekStart = parseDateKeyStrict(mondayOf(toLocalDateInputValue(date)));
  const weekEnd = new Date(weekStart);
  weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
  weekEnd.setUTCHours(23, 59, 59, 999);
  return { weekStart, weekEnd };
}

/** Die Felder einer Anforderung, die für die Zeitraum-Berechnung gebraucht werden. */
export type RequestForDays = {
  status?: string;
  date: Date | string;
  endDate?: Date | string | null;
  hours: number;
  startHour?: number;
  schedule?: string | null;
  /** "Bis auf Weiteres" - das Ende ist noch nicht bekannt (siehe OPEN_ENDED_HORIZON_DAYS). */
  isOpenEnded?: boolean | null;
  /** Zeitpunkt der Rückkehrmeldung; das fachliche Ende steht in endDate. */
  endedAt?: Date | string | null;
  /** Tagesbezogene Entscheidungen „keine Reserve verfügbar“. */
  lessonChanges?: string | null;
  unfilledDays?: string | null;
};

/** Unterrichtsstunden, die eine Anforderung an einem konkreten Tag benötigt. */
export function requiredLessonHoursForDay(request: RequestForDays, date: Date | string): number[] {
  const day = toLocalDayStart(date);
  if (schoolFreeReason(day)) return [];
  const changed = approvedLessons(request.lessonChanges, toLocalDateKey(day));
  if (changed) return changed;
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  const schedule = parseStoredTimetable(request.schedule);
  if (schedule) return schedule[String(weekday)] ?? [];
  return Array.from({ length: request.hours }, (_, index) => (request.startHour ?? 1) + index);
}

/** Bereits vergebene Stunden desselben Bedarfs an diesem Tag, mit gespeicherten Stundennummern. */
export type ExistingDayAssignment = { hours: number; lessonHours?: string | null };

/** Verfügbare Unterrichtsstunden innerhalb des Bedarfs, auch bei Teilbesetzung. */
export function availableRequestHoursForTeacher(
  teacher: { isPartTime: boolean; schedule?: string | null },
  request: RequestForDays,
  date: Date | string,
  existing: ExistingDayAssignment[] = [],
): number {
  const required = requiredLessonHoursForDay(request, date);
  if (!teacher.isPartTime) return required.length;
  const schedule = parseStoredTimetable(teacher.schedule);
  if (!schedule) return 0;
  const day = toLocalDayStart(date);
  const weekday = day.getUTCDay() === 0 ? 7 : day.getUTCDay();
  const available = new Set(schedule[String(weekday)] ?? []);
  const overlapping = required.filter(hour => available.has(hour));
  if (existing.length === 0) return overlapping.length;
  const occupied = new Set<number>();
  for (const assignment of existing) {
    const slots = assignmentLessonHours(assignment);
    // Older assignments store only a count. The remaining lessons are then unknown,
    // so an automatic top-up needs full timetable flexibility.
    if (!slots) return overlapping.length < required.length ? 0 : overlapping.length;
    for (const hour of slots) occupied.add(hour);
  }
  return overlapping.filter(hour => !occupied.has(hour)).length;
}

/** Eine Zuweisung darf das verfügbare Stundenkontingent nicht überschreiten. */
export function canTeacherCoverRequestHours(
  teacher: { isPartTime: boolean; schedule?: string | null },
  request: RequestForDays,
  date: Date | string,
  assignedHours: number,
  existing: ExistingDayAssignment[] = [],
): boolean {
  return assignedHours > 0 && assignedHours <= availableRequestHoursForTeacher(teacher, request, date, existing);
}

/**
 * Wie weit ein Bedarf ohne bekanntes Ende im Voraus besetzt wird: eine Schulwoche.
 *
 * Irgendeine Grenze braucht es, sonst wüsste die Besetzung nicht, wie viele Tage sie
 * abdecken soll. Eine Woche ist bei einer Erkrankung der realistische Horizont - sie
 * blockiert die Mobilen Reserven nicht für Wochen an einem Fall, dessen Ende offen ist,
 * und wächst täglich mit, weil sie immer ab heute gerechnet wird.
 */
export const OPEN_ENDED_HORIZON_DAYS = 5;

/**
 * Der tatsächlich zu besetzende Zeitraum einer Anforderung.
 *
 * Für einen laufenden offenen Bedarf beginnt er beim späteren von Anforderungsbeginn und
 * heute - vergangene Tage sind nicht mehr besetzbar - und reicht über die nächsten
 * OPEN_ENDED_HORIZON_DAYS Werktage.
 */
export function getEffectiveRange(
  request: RequestForDays,
  today: Date = new Date()
): { start: Date; end: Date } {
  const requestStart = toLocalDayStart(request.date);

  // Rückkehrmeldungen speichern den letzten Einsatztag in endDate und den
  // Meldezeitpunkt in endedAt. Nur Altdaten ohne endDate nutzen endedAt als Ersatz.
  if (request.endDate || request.endedAt) {
    const end = toLocalDayStart((request.endDate ?? request.endedAt)!);
    return end < requestStart ? { start: requestStart, end: requestStart } : { start: requestStart, end };
  }

  if (request.isOpenEnded && !request.endDate) {
    const from = toLocalDayStart(today) > requestStart ? toLocalDayStart(today) : requestStart;
    const end = new Date(from);
    let workdays = 0;
    // Der Horizont zählt Werktage, nicht Kalendertage: Sonst schrumpfte eine am Donnerstag
    // gemeldete Erkrankung effektiv auf zwei besetzbare Tage.
    while (workdays < OPEN_ENDED_HORIZON_DAYS) {
      if (!schoolFreeReason(end)) workdays += 1;
      if (workdays < OPEN_ENDED_HORIZON_DAYS) end.setUTCDate(end.getUTCDate() + 1);
    }
    return { start: from, end };
  }

  const end = request.endDate ? toLocalDayStart(request.endDate) : requestStart;
  return end < requestStart ? { start: requestStart, end: requestStart } : { start: requestStart, end };
}

/**
 * The (inclusive) local-day range covered by a request: date..endDate, or just date if
 * there's no endDate.
 *
 * Ein laufender Bedarf "bis auf Weiteres" hat kein Enddatum, ist aber auch kein
 * Einzeltag: Für ihn gilt der rollierende Horizont oben, damit die harten Filter
 * (Abwesenheit, längere Abwesenheit, Doppelbuchung) und die Wochenstundenprüfung über
 * den echten Zeitraum laufen statt nur über den Starttag.
 */
export function getRequestDateRange(request: Request): { start: Date; end: Date } {
  return getEffectiveRange(request);
}

// Every calendar day (as a local YYYY-MM-DD key) covered by the request.
export function getRequestedDateKeys(request: Request): string[] {
  const { start, end } = getRequestDateRange(request);
  const keys: string[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    keys.push(toLocalDateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

// Every distinct Monday-Sunday week touched by the request's date range.
export function getRelevantWeeks(request: Request): { weekStart: Date; weekEnd: Date }[] {
  const { start, end } = getRequestDateRange(request);
  const weeks: { weekStart: Date; weekEnd: Date }[] = [];
  const seen = new Set<string>();
  const cursor = new Date(start);
  while (cursor <= end) {
    const bounds = getWeekBounds(cursor);
    const key = toLocalDateKey(bounds.weekStart);
    if (!seen.has(key)) {
      seen.add(key);
      weeks.push(bounds);
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return weeks;
}

/**
 * Does a longer absence cover this particular day? Both ends are inclusive; a missing
 * endDate means the period is still open, so every day from startDate on is covered.
 * Everything is compared on local day boundaries so a time-of-day component in the
 * stored dates can't shift the result by a day.
 */
export function leaveCoversDay(leave: LeavePeriodForMatching, day: Date): boolean {
  const target = toLocalDayStart(day);
  if (target < toLocalDayStart(leave.startDate)) return false;
  if (!leave.endDate) return true;
  // Leave ends are stored at 23:59:59.999 UTC for the inclusive school date.
  // Treating that boundary as a real Berlin timestamp would add an extra day.
  return target <= parseDateKeyStrict(leaveEndDateKey(leave.endDate));
}

/** The days out of `dateKeys` (local YYYY-MM-DD) that fall into one of the given periods. */
export function daysCoveredByLeave(leaves: LeavePeriodForMatching[], dateKeys: string[]): string[] {
  return dateKeys.filter(key => {
    const date = parseDateKeyStrict(key);
    return leaves.some(l => leaveCoversDay(l, date));
  });
}

/**
 * Die Grundbewertung ohne die situationsabhängigen Abzüge (Mehrarbeit, Terminkonflikt).
 * Wird sowohl vom Einzel-Matching als auch von der Sammel-Besetzung genutzt, damit beide
 * dieselbe Vorstellung von "passt gut" haben.
 */
export function baseMatchScore(input: {
  isStammschule: boolean;
  hasAllQuals: boolean;
  preferredType: string | null;
  requestedSchoolType: string;
  distance: number;
  specialist?: 'EXACT' | 'OTHER';
  generalMatchingEnabled?: boolean;
  schoolTypeMatch?: boolean;
}): number {
  let score = 0
  if (input.isStammschule) score += SCORE_STAMMSCHULE
  if (input.generalMatchingEnabled && input.schoolTypeMatch) score += 100
  if (input.hasAllQuals) score += SCORE_QUALIFICATION
  if (input.specialist === 'EXACT') score += SCORE_SPECIALIST_EXACT
  else if (input.specialist === 'OTHER') score += SCORE_SPECIALIST_OTHER

  if (input.preferredType) {
    if (input.preferredType === input.requestedSchoolType) score += SCORE_PREFERRED_TYPE
    // Eine kombinierte Schule legt den Einsatzbereich noch nicht fest. Die
    // benötigte Qualifikation wird separat bewertet; hier bleibt GS/MS neutral.
    else if (input.preferredType !== 'BOTH' && input.requestedSchoolType !== 'GS_MS') score += SCORE_WRONG_TYPE
  }

  // Im allgemeinen Modus erhält die Luftlinie mehr Gewicht; im Standard bleibt die bisherige Bewertung erhalten.
  score += (input.generalMatchingEnabled ? 1000 : SCORE_DISTANCE_FACTOR) / (1 + input.distance)
  return score
}

/** Erfüllt die Lehrkraft die geforderten Qualifikationen? "Alles" deckt alles ab. */
export function hasRequiredQualifications(teacherQualifications: string, requestedQualifications: string): boolean {
  const reqQuals = qualificationTokens(requestedQualifications);
  const teacherQuals = qualificationTokens(teacherQualifications);
  return teacherQuals.includes('alles') || reqQuals.length === 0 || reqQuals.every(q => teacherQuals.includes(q))
}

// Rank candidates based on Priority Logic
export function rankCandidates(
  request: Request & {
    location?: { latitude: number | null; longitude: number | null } | null;
    assignments?: ContinuityAssignment[];
  },
  requestingSchool: School,
  allTeachers: (Teacher & { assignments: TeacherAssignmentForMatching[] })[],
  absences: AbsenceForMatching[] = [],
  leavePeriods: LeavePeriodForMatching[] = [],
  /** Bereits besetzte Tage werden bei einer erneuten Kandidatensuche nicht berücksichtigt. */
  candidateDateKeys?: string[],
  /** Manual selection may offer timetable exceptions, never absence or booking exceptions. */
  options: { includeTimetableExceptions?: boolean } & MatchingOptions = {},
): TeacherWithDistance[] {

  const eligibleTeachers: TeacherWithDistance[] = []

  if (request.status !== 'PENDING' && request.status !== 'PARTIALLY_FILLED') return eligibleTeachers;

  const requestedDateKeys = [...new Set(candidateDateKeys ?? getRequestedDateKeys(request))].sort();
  const assignedRequestHours = new Map<string, number>();
  const existingByDay = new Map<string, ContinuityAssignment[]>();
  for (const assignment of request.assignments ?? []) {
    if (!isActiveMatchingAssignment(assignment)) continue;
    const key = toLocalDateInputValue(new Date(assignment.date));
    assignedRequestHours.set(key, (assignedRequestHours.get(key) ?? 0) + assignment.hours + (assignment.cancelledHours ?? 0));
    existingByDay.set(key, [...(existingByDay.get(key) ?? []), assignment]);
  }
  const openHoursByDay = new Map(requestedDateKeys.map(key => {
    const required = requiredLessonHoursForDay(request, key).length;
    return [key, Math.max(0, required - (assignedRequestHours.get(key) ?? 0))];
  }));

  // Group reported absences per teacher for quick lookup
  const absencesByTeacher = new Map<string, Set<string>>();
  for (const absence of absences) {
    const key = toLocalDateInputValue(absence.date);
    if (!absencesByTeacher.has(absence.teacherId)) {
      absencesByTeacher.set(absence.teacherId, new Set());
    }
    absencesByTeacher.get(absence.teacherId)!.add(key);
  }

  // Same for longer absences - kept as ranges instead of expanded into days, since a
  // parental leave can easily span a whole school year.
  const leavesByTeacher = new Map<string, LeavePeriodForMatching[]>();
  for (const leave of leavePeriods) {
    const list = leavesByTeacher.get(leave.teacherId);
    if (list) list.push(leave);
    else leavesByTeacher.set(leave.teacherId, [leave]);
  }

  for (const teacher of allTeachers) {
    if (!canTeacherWorkAtSchool(teacher, request.schoolId)) continue;
    if (teacher.status !== 'ACTIVE') continue;
    // The day remains bound to the existing site. A different request there may
    // share it only when both assignments have proven disjoint lesson slots.
    const activeAssignments = teacher.assignments.filter(isActiveMatchingAssignment);
    const teacherAbsenceDays = absencesByTeacher.get(teacher.id);
    const teacherLeaves = leavesByTeacher.get(teacher.id) ?? [];
    const teacherDateKeys = requestedDateKeys.filter(key => {
      const date = parseDateKeyStrict(key);
      if (getSchoolYearForDate(date) !== teacher.schoolYear) return false;
      if (teacherAbsenceDays?.has(key) || teacherLeaves.some(leave => leaveCoversDay(leave, date))) return false;
      const hours = openHoursByDay.get(key) ?? 0;
      if (hours <= 0) return false;
      // Even a smaller daily allowance is useful during a shortage. The actual
      // available hours accompany the candidate so assignment never overstates it.
      try {
        const available = availableRequestHoursForTeacher(teacher, request, date, existingByDay.get(key));
        const proposedHours = options.includeTimetableExceptions ? hours : Math.min(hours, available);
        if (proposedHours <= 0) return false;
        const lessonHours = resolveAssignmentLessonHours({
          request, teacher, date, hours: proposedHours,
          existing: existingByDay.get(key) ?? [],
          allowTimetableOverride: options.includeTimetableExceptions,
        });
        return !hasAssignmentBookingConflict(activeAssignments, {
          date, hours: proposedHours, lessonHours, requestId: request.id,
          schoolId: request.schoolId, locationId: request.locationId,
        });
      } catch {
        return false;
      }
    });
    if (teacherDateKeys.length === 0) continue;
    const availableHoursByDate = Object.fromEntries(teacherDateKeys.map(key => [
      key, Math.min(openHoursByDay.get(key) ?? 0, availableRequestHoursForTeacher(teacher, request, key, existingByDay.get(key))),
    ]));

    // Evaluate only weeks this candidate could actually cover, including all newly
    // proposed hours. A filled historic week must not make a free later week overtime.
    const existingWeekHours = new Map<string, number>();
    for (const assignment of activeAssignments) {
      const week = mondayOf(toLocalDateInputValue(assignment.date));
      existingWeekHours.set(week, (existingWeekHours.get(week) ?? 0) + (assignment.actualHours ?? assignment.hours));
    }
    const proposedWeekHours = new Map<string, number>();
    for (const key of teacherDateKeys) {
      const week = mondayOf(key);
      proposedWeekHours.set(week, (proposedWeekHours.get(week) ?? 0) + availableHoursByDate[key]);
    }
    const currentHours = Math.max(0, ...[...proposedWeekHours.keys()].map(week => existingWeekHours.get(week) ?? 0));
    const isOvertime = [...proposedWeekHours].some(([week, hours]) =>
      (existingWeekHours.get(week) ?? 0) + hours > teacher.maxWeeklyHours);

    const suitability = teachingSuitability(teacher, request, options);
    const hasAllQuals = suitability.level === 'MATCH';

    const destination = deploymentCoordinates(requestingSchool, request);
    const distance = destination.latitude == null || destination.longitude == null
      ? 999
      : calculateDistance(destination.latitude!, destination.longitude!, teacher.homeLat, teacher.homeLng)

    let score = baseMatchScore({
      isStammschule: teacher.stammschuleId === requestingSchool.id,
      hasAllQuals,
      preferredType: teacher.preferredType,
      requestedSchoolType: requestedTeachingSchoolType(request) ?? request.schoolType,
      distance,
      specialist: suitability.specialist,
      generalMatchingEnabled: options.generalMatchingEnabled,
      schoolTypeMatch: matchesTeachingSchoolType(teacher, request),
    })

    const classContinuity = getClassContinuity(request, teacher.assignments, [...teacherDateKeys].sort()[0]);
    score += classContinuity.bonus;

    if (isOvertime) {
      score += SCORE_OVERTIME; // Penalize overtime heavily so they appear at the bottom
    }

    eligibleTeachers.push({
      ...teacher,
      distanceToSchool: distance,
      matchScore: score,
      suitability,
      matchReasons: [
        ...(teacher.stammschuleId === requestingSchool.id ? ['Stammschule'] : []),
        ...suitability.reasons,
        ...(classContinuity.days > 0 ? ['Klasse aus der Vorwoche bekannt'] : []),
        ...(activeAssignments.some(assignment => teacherDateKeys.includes(toLocalDateInputValue(assignment.date)))
          ? ['Ergänzend am selben Standort einsetzbar'] : []),
        `${teacherDateKeys.length} ${teacherDateKeys.length === 1 ? 'Tag verfügbar' : 'Tage verfügbar'}`,
      ],
      assignedHours: currentHours,
      classContinuity,
      isOvertime,
      hasConflict: false,
      conflictDates: [],
      eligibleDateKeys: teacherDateKeys,
      availableHoursByDate,
    })
  }

  // Pedagogical suitability is a tier, not a bonus that distance/continuity can cancel.
  return eligibleTeachers.sort((a, b) => suitabilityOrder(a.suitability) - suitabilityOrder(b.suitability)
    || Number(a.isOvertime) - Number(b.isOvertime) || b.matchScore - a.matchScore);
}
