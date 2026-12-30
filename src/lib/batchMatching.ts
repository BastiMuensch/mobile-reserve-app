import { deploymentCoordinates } from './schoolLocations';
import { hasAssignmentBookingConflict, type BookingAssignment } from './assignmentBooking';
import { resolveAssignmentLessonHours } from './assignmentTiming';
import { canTeacherWorkAtSchool } from '@/lib/teacherSchoolEligibility';
import {
  calculateDistance,
  baseMatchScore,
  toLocalDayStart,
  toLocalDateKey,
  leaveCoversDay,
  canTeacherCoverRequestHours,
  availableRequestHoursForTeacher,
  isActiveMatchingAssignment,
  SCORE_OVERTIME,
  type AbsenceForMatching,
  type LeavePeriodForMatching,
} from '@/lib/matching';
import { parseDateKeyStrict, toLocalDateInputValue } from '@/lib/dateKey';
import { getOpenRequestDays, type OpenDay } from '@/lib/requestDays';
import { requestUrgencyScore, urgencyReasons, detectOutbreaks, isSchoolInOutbreak } from '@/lib/urgency';
import { getSchoolYearForDate } from '@/lib/schoolYear';
import { getClassContinuity, classContinuityLabel, mondayOf, type ContinuityAssignment } from '@/lib/classContinuity';
import { RetainedBatchSelectionConflict, type RetainedBatchItem } from '@/lib/batchPlanning';
import { canUseDistanceFallback, teachingSuitability, requestedTeachingSchoolType, matchesTeachingSchoolType, type MatchingOptions } from '@/lib/matchingSuitability';

/**
 * Idealbesetzung: ein Besetzungsvorschlag für ALLE offenen Anforderungen bis zu einem
 * Stichtag auf einmal.
 *
 * Zwei Regeln prägen das Verfahren und sind wichtiger als die reine Punktzahl:
 *
 *  1. DRINGLICHKEIT UND FAIRE VERTEILUNG. Zuerst wird der dringlichste offene Bedarf
 *     ausgewählt, einschließlich seines täglichen Stundenumfangs. Bei gleicher
 *     Dringlichkeit kommen bisher schlechter versorgte Schulen zuerst. Erst danach
 *     entscheidet die individuelle Passung der Lehrkraft, etwa der Stammschul-Bonus.
 *
 *  2. FACHLICHE EIGNUNG ZUERST. Zunächst werden für alle Schulen passende Lehrkräfte geplant.
 *     Eine bestätigte Fachrichtung geht vor vorläufiger Eignung; danach haben
 *     Stammschule und bekannte Klasse Vorrang. Zusammenhängende
 *     Einsätze werden belohnt. Im Modus Allgemein werden danach noch unbesetzte
 *     Einsatztage mit verfügbaren Reserven nach Luftlinienentfernung besetzt.
 *
 * Reine Berechnung ohne Datenbankzugriff - die Route lädt die Daten und ruft nur auf.
 */

/**
 * Bounded continuity bonus: even a very long horizon cannot outweigh home-school
 * priority. Suitability is filtered before scoring rather than represented by points.
 */
export const CONTINUITY_PER_DAY = 40;

export type BatchRequest = {
  locationId?: string | null;
  location?: { name: string; latitude: number | null; longitude: number | null } | null;
  id: string;
  schoolId: string;
  date: Date | string;
  endDate?: Date | string | null;
  /** "Bis auf Weiteres" – wird über den rollierenden Horizont ab heute besetzt. */
  isOpenEnded?: boolean | null;
  /** Von der Schule gemeldete vorzeitige Rückkehr. */
  endedAt?: Date | string | null;
  lessonChanges?: string | null;
  unfilledDays?: string | null;
  hours: number;
  weeklyHours: number;
  startHour: number;
  schedule?: string | null;
  qualifications: string;
  schoolType: string;
  requestedSchoolType?: string | null;
  requestedSpecialistField?: string | null;
  gradeLevel?: number | null;
  requiredSubject?: string | null;
  substitutedTeacher: string;
  className?: string | null;
  comments?: string | null;
  priority?: string | null;
  status: string;
  assignments?: ContinuityAssignment[];
};

export type BatchSchool = {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  isSmall?: boolean | null;
  outbreakUntil?: Date | string | null;
  outbreakDismissedUntil?: Date | string | null;
};

export type BatchTeacher = {
  id: string;
  name: string;
  status: string;
  stammschuleId: string;
  onlyStammschule?: boolean;
  maxWeeklyHours: number;
  isPartTime: boolean;
  schedule?: string | null;
  qualifications: string;
  qualificationType?: string | null;
  canTeachSports?: boolean | null;
  specialistFields?: string[] | null;
  preferredType: string;
  homeLat: number;
  homeLng: number;
  schoolYear: string;
  assignments?: (ContinuityAssignment & { actualHours?: number | null })[];
};

export type ProposedSegment = {
  teacherId: string;
  teacherName: string;
  distanceFallback?: boolean;
  entries: { date: string; hours: number; lessonHours?: string | null }[];
  score: number;
  reasons: string[];
  /** Nicht blockierende Hinweise; die Freigabe prüft Mehrarbeit verbindlich erneut. */
  warnings?: string[];
  /** Nächstbeste Lehrkräfte, die GENAU diese Tage übernehmen könnten (für den Tausch). */
  alternatives: { teacherId: string; name: string; score: number; reasons: string[]; warnings?: string[]; distanceFallback?: boolean }[];
};

export type Proposal = {
  requestId: string;
  segments: ProposedSegment[];
  coverage: { assignedHours: number; requiredHours: number; cancelledHours?: number };
  urgency: { score: number; reasons: string[] };
};

export type UnfillableRequest = {
  requestId: string;
  reason: string;
};

export type SchoolProposal = {
  schoolId: string;
  schoolName: string;
  coverage: { filledRequests: number; totalRequests: number; assignedHours: number; requiredHours: number; cancelledHours?: number };
  proposals: Proposal[];
  unfillable: UnfillableRequest[];
};

export type BatchInput = MatchingOptions & {
  /** Exact selected segments retained during a read-only recalculation. */
  retainedItems?: RetainedBatchItem[];
  /** Intentionally unchecked needs remain open but receive no new proposal. */
  excludedRequestIds?: string[];
  reserveShortageMode?: boolean;
  until: Date | string;
  requests: BatchRequest[];
  schools: BatchSchool[];
  teachers: BatchTeacher[];
  absences: AbsenceForMatching[];
  leavePeriods: LeavePeriodForMatching[];
  /** Nur für Tests, damit das Ergebnis nicht vom Kalender abhängt. */
  today?: Date;
  /** Beschränkt den Vorschlag auf Einsatztage im ausgewählten Schuljahr. */
  schoolYear?: string;
};

const OPEN_STATUSES = new Set(['PENDING', 'PARTIALLY_FILLED']);

/** Laufender Verfügbarkeitsstand einer Lehrkraft, echte plus im Vorschlag vergebene Tage. */
type TeacherState = {
  teacher: BatchTeacher;
  bookings: BookingAssignment[];
  bookingsByDate: Map<string, BookingAssignment[]>;
  revision: number;
  /** Wochenstunden je Wochenanfang (lokaler Tagesschlüssel des Montags). */
  weekHours: Map<string, number>;
  absentDays: Set<string>;
  leaves: LeavePeriodForMatching[];
};

function weekKeyOf(dateKey: string): string {
  return mondayOf(dateKey);
}

/** Canonical Berlin school day; arithmetic always uses UTC calendar fields. */
function berlinDayStart(value: Date | string): Date {
  return toLocalDayStart(value);
}

function existingDayAssignments(request: BatchRequest, dateKey: string): ContinuityAssignment[] {
  return (request.assignments ?? []).filter(assignment => isActiveMatchingAssignment(assignment)
    && toLocalDateInputValue(new Date(assignment.date)) === dateKey);
}

/** Kann die Lehrkraft an diesem Tag die geforderten Stunden übernehmen? */
function proposedBooking(state: TeacherState, request: BatchRequest, day: OpenDay) {
  return {
    date: day.date, hours: day.hours, requestId: request.id,
    schoolId: request.schoolId, locationId: request.locationId,
    lessonHours: resolveAssignmentLessonHours({
      request, teacher: state.teacher, date: day.date, hours: day.hours,
      existing: existingDayAssignments(request, day.date),
    }),
  };
}

/**
 * Derselbe Bedarf einschließlich bereits vorgeschlagener Abschnitte. So sieht die
 * Ergänzung eines teilbesetzten Tages, welche Unterrichtsstunden noch frei sind.
 */
function withSegments(request: BatchRequest, segments: ProposedSegment[]): BatchRequest {
  if (segments.length === 0) return request;
  return { ...request, assignments: [
    ...(request.assignments ?? []),
    ...segments.flatMap(segment => segment.entries.map(entry => ({
      date: parseDateKeyStrict(entry.date), hours: entry.hours, lessonHours: entry.lessonHours, status: 'PENDING',
    }))),
  ] };
}

function canWorkOn(state: TeacherState, request: BatchRequest, day: OpenDay): boolean {
  if (!canTeacherWorkAtSchool(state.teacher, request.schoolId)) return false;
  const booked = state.bookingsByDate.get(day.date) ?? [];
  if (booked.some(assignment => !assignment.request || assignment.request.schoolId !== request.schoolId
    || (assignment.request.locationId ?? null) !== (request.locationId ?? null)
    || !assignment.requestId || assignment.requestId === request.id)) return false;
  if (state.absentDays.has(day.date)) return false;

  const asDate = parseDateKeyStrict(day.date);
  if (state.leaves.some(l => leaveCoversDay(l, asDate))) return false;

  const hours = Math.min(day.hours, availableRequestHoursForTeacher(state.teacher, request, day.date, existingDayAssignments(request, day.date)));
  return hours > 0 && (booked.length === 0 || !hasAssignmentBookingConflict(booked, proposedBooking(state, request, { ...day, hours })));
}

/** Längster zusammenhängender Block innerhalb von `days`, den die Lehrkraft übernehmen kann. */
function longestRun(state: TeacherState, request: BatchRequest, days: OpenDay[]): OpenDay[] {
  let best: OpenDay[] = [];
  let current: OpenDay[] = [];
  for (const day of days) {
    if (canWorkOn(state, request, day)) {
      current.push({ ...day, hours: Math.min(day.hours, availableRequestHoursForTeacher(state.teacher, request, day.date, existingDayAssignments(request, day.date))) });
      if (current.length > best.length) best = [...current];
    } else {
      current = [];
    }
  }
  return best;
}

function wouldBeOvertime(state: TeacherState, block: OpenDay[]): boolean {
  const perWeek = new Map<string, number>();
  for (const day of block) {
    const wk = weekKeyOf(day.date);
    perWeek.set(wk, (perWeek.get(wk) ?? 0) + day.hours);
  }
  for (const [wk, hours] of perWeek) {
    if ((state.weekHours.get(wk) ?? 0) + hours > state.teacher.maxWeeklyHours) return true;
  }
  return false;
}

function bookBlock(state: TeacherState, request: BatchRequest, block: OpenDay[]): void {
  for (const day of block) {
    const booking = proposedBooking(state, request, day);
    const stored = { ...booking, status: 'PENDING', request: {
      schoolId: request.schoolId, locationId: request.locationId, status: request.status,
    } };
    state.bookings.push(stored);
    state.bookingsByDate.set(day.date, [...(state.bookingsByDate.get(day.date) ?? []), stored]);
    state.revision++;
    const wk = weekKeyOf(day.date);
    state.weekHours.set(wk, (state.weekHours.get(wk) ?? 0) + day.hours);
  }
}

function unbookBlock(state: TeacherState, request: BatchRequest, block: OpenDay[]): void {
  for (const day of block) {
    // Remove only this request's proposed booking; compatible blocks of another
    // request keep the teacher tied to the site throughout repairs and swaps.
    const index = state.bookings.findIndex(booking => booking.requestId === request.id
      && toLocalDateInputValue(new Date(booking.date)) === day.date);
    if (index < 0) continue;
    const [removed] = state.bookings.splice(index, 1);
    state.bookingsByDate.set(day.date, (state.bookingsByDate.get(day.date) ?? []).filter(booking => booking !== removed));
    state.revision++;
    const wk = weekKeyOf(day.date);
    const next = (state.weekHours.get(wk) ?? 0) - day.hours;
    if (next > 0) state.weekHours.set(wk, next);
    else state.weekHours.delete(wk);
  }
}

type Candidate = {
  state: TeacherState;
  block: OpenDay[];
  distanceFallback: boolean;
  isSpecialistMatch: boolean;
  isStammschule: boolean;
  continuityBonus: number;
  coveredHours: number;
  selectionScore: number;
  matchScore: number;
  distance: number;
  isOvertime: boolean;
  reasons: string[];
};

/** Keep pedagogical priorities explicit; distance must not turn six open lessons
 * into a one-lesson proposal when an equally suitable full-day reserve is free. */
function compareCandidatePriority(a: Candidate, b: Candidate): number {
  return Number(a.isOvertime) - Number(b.isOvertime)
    || Number(b.isSpecialistMatch) - Number(a.isSpecialistMatch)
    || Number(b.isStammschule) - Number(a.isStammschule)
    || b.continuityBonus - a.continuityBonus
    || b.coveredHours - a.coveredHours
    || b.selectionScore - a.selectionScore;
}

type UnmetNeed = {
  request: BatchRequest;
  result: SchoolProposal;
  proposal: Proposal;
  days: OpenDay[];
};

/**
 * Bewertet eine Lehrkraft für die noch offenen Tage einer Anforderung. `null`, wenn sie
 * keinen einzigen Tag übernehmen kann.
 */
function evaluateWithOptions(
  state: TeacherState,
  request: BatchRequest,
  school: BatchSchool,
  openDays: OpenDay[],
  options: MatchingOptions,
  allowDistanceFallback = false,
): Candidate | null {
  if (state.teacher.status !== 'ACTIVE') return null;
  const suitability = teachingSuitability(state.teacher, request, options);
  const distanceFallback = suitability.level !== 'MATCH';
  if (distanceFallback && !(allowDistanceFallback && canUseDistanceFallback(state.teacher, request, options))) return null;
  // Ein jahrgangsgebundener Lehrkraft-Datensatz darf ausschließlich die tatsächlichen
  // Einsatztage seines Schuljahres übernehmen (nicht bloß das Startdatum des Bedarfs).
  const compatibleDays = openDays.filter(day => {
    return state.teacher.schoolYear === getSchoolYearForDate(parseDateKeyStrict(day.date));
  });
  const destination = deploymentCoordinates(school, request);
  if (destination.latitude == null || destination.longitude == null) return null;

  const block = longestRun(state, request, compatibleDays);
  if (block.length === 0) return null;

  const distance = calculateDistance(destination.latitude, destination.longitude, state.teacher.homeLat, state.teacher.homeLng);
  const isStammschule = state.teacher.stammschuleId === school.id;
  const continuity = getClassContinuity(request, state.teacher.assignments ?? [], block[0].date);
  const matchScore = continuity.bonus + baseMatchScore({
    isStammschule,
    hasAllQuals: !distanceFallback,
    preferredType: state.teacher.preferredType,
    requestedSchoolType: requestedTeachingSchoolType(request) ?? request.schoolType,
    distance,
    specialist: suitability.specialist,
    generalMatchingEnabled: options.generalMatchingEnabled,
    schoolTypeMatch: matchesTeachingSchoolType(state.teacher, request),
  });

  const isOvertime = wouldBeOvertime(state, block);

  let selectionScore = Math.min(block.length * CONTINUITY_PER_DAY, 240) + matchScore;
  if (isOvertime) selectionScore += SCORE_OVERTIME;

  const reasons: string[] = [];
  if (continuity.days > 0) reasons.push(classContinuityLabel(continuity));
  if (block.length === openDays.length && openDays.length > 1) reasons.push('Durchgehend');
  if (isStammschule) reasons.push('Stammschule');
  if (state.bookings.some(booking => block.some(day => day.date === toLocalDateInputValue(new Date(booking.date))))) {
    reasons.push('Ergänzend am selben Standort');
  }
  reasons.push(...suitability.reasons);
  reasons.push(`${distance.toFixed(1).replace('.', ',')} km`);
  if (isOvertime) reasons.push('Mehrarbeit');
  if (block.some(day => day.hours < (openDays.find(open => open.date === day.date)?.hours ?? 0))) {
    reasons.push('Teilbesetzung nach verfügbarem Stundenkontingent');
  }

  return {
    state, block, distanceFallback, isStammschule, continuityBonus: continuity.bonus,
    isSpecialistMatch: suitability.specialist === 'EXACT',
    coveredHours: block.reduce((sum, day) => sum + day.hours, 0),
    selectionScore, matchScore, distance, isOvertime, reasons,
  };
}

function compareDistance(a: Candidate, b: Candidate): number {
  return a.distance - b.distance || b.coveredHours - a.coveredHours
    || a.state.teacher.id.localeCompare(b.state.teacher.id);
}

/** Kandidatinnen, die exakt die Tage und Stunden eines Segments übernehmen können. */
function findAlternatives(
  states: TeacherState[], segment: ProposedSegment, request: BatchRequest,
  school: BatchSchool, block: OpenDay[], options: MatchingOptions,
): ProposedSegment['alternatives'] {
  const candidates: Candidate[] = [];
  for (const state of states) {
    if (state.teacher.id === segment.teacherId) continue;
    const candidate = evaluateWithOptions(state, request, school, block, options, segment.distanceFallback);
    if (candidate && candidate.block.length === block.length
      && candidate.block.every((day, index) => day.hours === block[index].hours)) candidates.push(candidate);
  }
  const score = (c: Candidate) => c.matchScore + (c.isOvertime ? SCORE_OVERTIME : 0);
  return candidates.sort((a, b) => Number(a.distanceFallback) - Number(b.distanceFallback)
    || (a.distanceFallback ? compareDistance(a, b) : score(b) - score(a))).slice(0, 5).map(candidate => ({
    teacherId: candidate.state.teacher.id, name: candidate.state.teacher.name,
    score: score(candidate), reasons: candidate.reasons,
    ...(candidate.distanceFallback && { distanceFallback: true }),
    warnings: candidate.isOvertime ? ['Mehrarbeit: Wochenstundenlimit wird überschritten.'] : undefined,
  }));
}

/** Reserve im Plan vormerken und die Stunden genau einmal dem Bedarf und der Schule zurechnen. */
function addCandidate(candidate: Candidate, request: BatchRequest, proposal: Proposal, result: SchoolProposal): void {
  bookBlock(candidate.state, request, candidate.block);
  proposal.segments.push({
    teacherId: candidate.state.teacher.id, teacherName: candidate.state.teacher.name,
    entries: candidate.block.map(({ date, hours }) => ({ date, hours })),
    score: Math.round(candidate.matchScore), reasons: candidate.reasons, alternatives: [],
    ...(candidate.distanceFallback && { distanceFallback: true }),
  });
  proposal.coverage.assignedHours += candidate.coveredHours;
  result.coverage.assignedHours += candidate.coveredHours;
}

/** Unterrichtsstunden je Abschnitt in der Reihenfolge festlegen, in der die Freigabe sie speichert. */
function assignSegmentLessons(proposal: Proposal, request: BatchRequest, stateByTeacherId: Map<string, TeacherState>): void {
  const earlier: ProposedSegment[] = [];
  for (const segment of proposal.segments) {
    const view = withSegments(request, earlier);
    const state = stateByTeacherId.get(segment.teacherId)!;
    segment.entries = segment.entries.map(entry => ({
      ...entry, lessonHours: proposedBooking(state, view, { ...entry, lessonHours: [] }).lessonHours,
    }));
    earlier.push(segment);
  }
}

export function buildBatchProposal(input: BatchInput): SchoolProposal[] {
  const evaluate = (state: TeacherState, request: BatchRequest, school: BatchSchool, days: OpenDay[], allowDistanceFallback = false) =>
    evaluateWithOptions(state, request, school, days, input, allowDistanceFallback);
  const today = berlinDayStart(input.today ?? new Date());
  const until = berlinDayStart(input.until);

  const schoolsById = new Map(input.schools.map(s => [s.id, s]));
  const todayKey = toLocalDateKey(today);

  const isSelectedSchoolYearDay = (day: OpenDay): boolean => {
    if (!input.schoolYear) return true;
    return getSchoolYearForDate(parseDateKeyStrict(day.date)) === input.schoolYear;
  };

  // Nur offene Anforderungen, die bis zum Stichtag beginnen. FILLED, CANCELLED und
  // besonders UNFILLED bleiben außen vor - eine bewusste Absage des Schulamts darf ein
  // Sammelvorschlag nicht stillschweigend wieder aufleben lassen.
  const candidateRequests = input.requests.filter(r =>
    OPEN_STATUSES.has(r.status) &&
    schoolsById.has(r.schoolId) &&
    berlinDayStart(r.date) <= until
  );

  // Expanding a request is comparatively expensive for open-ended periods. Do it once
  // for the entire proposal and reuse exactly these date-filtered days for filling and
  // the bounded scarcity tie-break below.
  const openDaysByRequest = new Map<string, OpenDay[]>();
  for (const request of candidateRequests) {
    const openDays = getOpenRequestDays(request, request.assignments ?? [], today)
      .filter(day => day.date >= todayKey && day.date <= toLocalDateKey(until) && isSelectedSchoolYearDay(day));
    openDaysByRequest.set(request.id, openDays);
  }
  // Historical fixed needs, and requests ended before the selected range, must not
  // enter queues or outbreak counts merely because their original start lies before it.
  const relevant = candidateRequests.filter(request => (openDaysByRequest.get(request.id)?.length ?? 0) > 0);
  const requestsById = new Map(input.requests.map(request => [request.id, request]));
  const retainedItems = input.retainedItems ?? [];
  const retainedRequestIds = new Set(retainedItems.map(item => item.requestId));
  const excludedRequestIds = new Set(input.excludedRequestIds ?? []);
  const relevantRequestIds = new Set(relevant.map(request => request.id));
  for (const requestId of [...retainedRequestIds, ...excludedRequestIds]) {
    if (!relevantRequestIds.has(requestId)) {
      throw new RetainedBatchSelectionConflict('Ein ausgewählter oder zurückgestellter Bedarf ist nicht mehr offen im Vorschlagszeitraum.');
    }
  }

  // --- Verfügbarkeitsstand je Lehrkraft aufbauen ---
  const absentByTeacher = new Map<string, Set<string>>();
  for (const a of input.absences) {
    const key = toLocalDateKey(toLocalDayStart(a.date));
    if (!absentByTeacher.has(a.teacherId)) absentByTeacher.set(a.teacherId, new Set());
    absentByTeacher.get(a.teacherId)!.add(key);
  }

  const leavesByTeacher = new Map<string, LeavePeriodForMatching[]>();
  for (const l of input.leavePeriods) {
    const list = leavesByTeacher.get(l.teacherId);
    if (list) list.push(l);
    else leavesByTeacher.set(l.teacherId, [l]);
  }

  const states: TeacherState[] = input.teachers.map(teacher => {
    const bookings: BookingAssignment[] = [];
    const bookingsByDate = new Map<string, BookingAssignment[]>();
    const weekHours = new Map<string, number>();
    for (const a of teacher.assignments ?? []) {
      if (!isActiveMatchingAssignment(a)) continue;
      const key = toLocalDateKey(toLocalDayStart(a.date));
      bookings.push(a);
      bookingsByDate.set(key, [...(bookingsByDate.get(key) ?? []), a]);
      const wk = weekKeyOf(key);
      weekHours.set(wk, (weekHours.get(wk) ?? 0) + (a.actualHours ?? a.hours));
    }
    return {
      teacher,
      bookings,
      bookingsByDate,
      revision: 0,
      weekHours,
      absentDays: absentByTeacher.get(teacher.id) ?? new Set(),
      leaves: leavesByTeacher.get(teacher.id) ?? [],
    };
  });

  // --- Dringlichkeit je Anforderung ---
  const outbreakDays = detectOutbreaks(
    relevant.map(r => ({
      date: r.date,
      endDate: r.endDate,
      isOpenEnded: r.isOpenEnded,
      endedAt: r.endedAt,
      priority: r.priority,
      status: r.status,
      schoolId: r.schoolId,
    })),
    { today }
  );

  const urgencyCache = new Map<string, { score: number; reasons: string[] }>();
  const urgencyOf = (request: BatchRequest) => {
    const cached = urgencyCache.get(request.id);
    if (cached) return cached;
    const school = schoolsById.get(request.schoolId)!;
    const forUrgency = {
      date: request.date,
      hours: request.hours,
      schedule: request.schedule,
      // endDate is the reported last deployment day; endedAt records when the
      // return was reported and is only a fallback for legacy rows without an end.
      endDate: request.endDate ?? request.endedAt,
      isOpenEnded: Boolean(request.isOpenEnded && !request.endedAt),
      endedAt: request.endedAt,
      priority: request.priority,
      status: request.status,
    };
    const isOutbreak = isSchoolInOutbreak(school, outbreakDays, { ...forUrgency, schoolId: request.schoolId }, { today });
    const urgency = {
      score: requestUrgencyScore(forUrgency, school, { isOutbreak, today }),
      reasons: urgencyReasons(forUrgency, school, { isOutbreak, today }),
    };
    urgencyCache.set(request.id, urgency);
    return urgency;
  };

  // --- Warteschlange je Schule, dringlichste Anforderung zuerst ---
  const queues = new Map<string, BatchRequest[]>();
  for (const request of relevant) {
    const list = queues.get(request.schoolId);
    if (list) list.push(request);
    else queues.set(request.schoolId, [request]);
  }
  for (const [, list] of queues) {
    list.sort((a, b) => {
      const diff = urgencyOf(b).score - urgencyOf(a).score;
      if (diff !== 0) return diff;
      return toLocalDayStart(a.date).getTime() - toLocalDayStart(b.date).getTime();
    });
  }

  const results = new Map<string, SchoolProposal>();
  for (const [schoolId, list] of queues) {
    const school = schoolsById.get(schoolId)!;
    results.set(schoolId, {
      schoolId,
      schoolName: school.name,
      coverage: { filledRequests: 0, totalRequests: list.length, assignedHours: 0, requiredHours: 0 },
      proposals: [],
      unfillable: [],
    });
  }

  // Fixed selections book capacity before any new requirement is considered.
  // They never enter fill/repair queues, so neither extra days nor alternative
  // teachers can silently replace the explicitly selected segments.
  const retainedStateByTeacherId = new Map(states.map(state => [state.teacher.id, state]));
  for (const item of retainedItems) {
    const baseRequest = requestsById.get(item.requestId)!;
    const school = schoolsById.get(baseRequest.schoolId)!;
    const openDays = openDaysByRequest.get(item.requestId)!;
    const segments: ProposedSegment[] = [];
    for (const segment of item.segments) {
      const state = retainedStateByTeacherId.get(segment.teacherId);
      if (!state || state.teacher.status !== 'ACTIVE') {
        throw new RetainedBatchSelectionConflict('Eine ausgewählte Lehrkraft ist nicht mehr verfügbar oder gehört zu einem anderen Schuljahr.');
      }
      // Ein Tag darf zwei Abschnitte haben, wenn sich beide Reserven die Stunden teilen.
      // Im Modus „Reservemangel“ entfallen Reststunden, eine Ergänzung gibt es dort nicht.
      const request = withSegments(baseRequest, segments);
      const remainingHours = new Map(getOpenRequestDays(request, request.assignments ?? [], today).map(day => [day.date, day.hours]));
      const usedDates = new Set(input.reserveShortageMode ? segments.flatMap(item => item.entries.map(entry => entry.date)) : []);
      const block = segment.entries.map(entry => {
        const planned = openDays.find(day => day.date === entry.date);
        const day = planned && { ...planned, hours: Math.min(planned.hours, remainingHours.get(entry.date) ?? 0) };
        if (usedDates.has(entry.date)) {
          throw new RetainedBatchSelectionConflict('Ein ausgewählter Bedarf enthält denselben Tag mehrfach.');
        }
        usedDates.add(entry.date);
        if (!day || entry.hours > day.hours || !Number.isInteger(entry.hours) || entry.hours <= 0) {
          throw new RetainedBatchSelectionConflict('Eine ausgewählte Stundenzahl oder ein Einsatztag passt nicht mehr zum offenen Bedarf.');
        }
        if (state.teacher.schoolYear !== getSchoolYearForDate(parseDateKeyStrict(entry.date))
          || !canWorkOn(state, request, { ...day, hours: entry.hours })
          || !canTeacherCoverRequestHours(state.teacher, request, entry.date, entry.hours, existingDayAssignments(request, entry.date))) {
          throw new RetainedBatchSelectionConflict(`${state.teacher.name} kann einen ausgewählten Einsatz wegen Belegung, Abwesenheit oder Einsatzplan nicht mehr übernehmen.`);
        }
        return { ...day, hours: entry.hours };
      });
      if (block.length === 0) throw new RetainedBatchSelectionConflict('Ein ausgewählter Einsatz enthält keine Tage.');
      const candidate = evaluate(state, request, school, block, segment.distanceFallback);
      if (!candidate) throw new RetainedBatchSelectionConflict('Ein ausgewählter Einsatz kann nicht mehr berechnet werden.');
      segments.push({
        teacherId: state.teacher.id,
        teacherName: state.teacher.name,
        entries: block.map(({ date, hours, ...day }) => ({
          date, hours, lessonHours: proposedBooking(state, request, { ...day, date, hours }).lessonHours,
        })),
        score: Math.round(candidate.matchScore),
        reasons: candidate.reasons,
        ...(candidate.distanceFallback && { distanceFallback: true }),
        alternatives: [],
      });
      bookBlock(state, request, block);
    }
    const result = results.get(baseRequest.schoolId)!;
    const requiredHours = openDays.reduce((sum, day) => sum + day.hours, 0);
    const assignedHours = segments.reduce((sum, segment) => sum + segment.entries.reduce((count, entry) => count + entry.hours, 0), 0);
    const proposal: Proposal = { requestId: item.requestId, segments, coverage: { assignedHours, requiredHours }, urgency: urgencyOf(baseRequest) };
    if (input.reserveShortageMode) proposal.coverage.cancelledHours = cancelledHoursForProposal(proposal, openDays);
    result.proposals.push(proposal);
    result.coverage.requiredHours += requiredHours;
    result.coverage.assignedHours += assignedHours;
    if (assignedHours + (proposal.coverage.cancelledHours ?? 0) >= requiredHours) result.coverage.filledRequests += 1;
  }
  for (const requestId of excludedRequestIds) {
    const request = requestsById.get(requestId)!;
    const result = results.get(request.schoolId)!;
    result.unfillable.push({ requestId, reason: 'Für diese Berechnung zurückgestellt.' });
    result.coverage.requiredHours += openDaysByRequest.get(requestId)!.reduce((sum, day) => sum + day.hours, 0);
  }
  for (const [schoolId, requests] of queues) {
    queues.set(schoolId, requests.filter(request => !retainedRequestIds.has(request.id) && !excludedRequestIds.has(request.id)));
  }

  // Only still-queued single-day needs can affect the scarcity tie-break. Index
  // them by date rather than scanning every school for every candidate again.
  const pendingOneDayByDate = new Map<string, Map<string, BatchRequest>>();
  for (const pending of queues.values()) {
    for (const request of pending) {
      const days = openDaysByRequest.get(request.id)!;
      if (days.length !== 1) continue;
      let requests = pendingOneDayByDate.get(days[0].date);
      if (!requests) pendingOneDayByDate.set(days[0].date, requests = new Map());
      requests.set(request.id, request);
    }
  }
  const pendingEligibility = new Map<TeacherState, { revision: number; requests: Map<string, boolean> }>();

  const unmetNeeds: UnmetNeed[] = [];

  /** Besetzt eine einzelne Anforderung so weit wie möglich. */
  const fillRequest = (request: BatchRequest): void => {
    const school = schoolsById.get(request.schoolId)!;
    const result = results.get(request.schoolId)!;

    // Der Stichtag begrenzt die tatsächlichen Einsatztage, nicht nur den Start der
    // Anforderung. Sonst würde ein am 21. vorgeschlagener Mehrtagesbedarf den 24.
    // bereits mit freigeben.
    let openDays = [...(openDaysByRequest.get(request.id) ?? [])];
    const requiredHours = openDays.reduce((sum, d) => sum + d.hours, 0);
    result.coverage.requiredHours += requiredHours;

    if (openDays.length === 0) return;

    const proposal: Proposal = {
      requestId: request.id, segments: [], coverage: { assignedHours: 0, requiredHours }, urgency: urgencyOf(request),
    };
    result.proposals.push(proposal);

    // Blockweise auffüllen: pädagogische Prioritäten, verfügbare Stunden und
    // zusammenhängende Einsätze berücksichtigen, dann mit den übrigen Tagen weiter.
    // Höchstens so viele Durchläufe
    // wie Tage - jeder Durchlauf entfernt mindestens einen Tag.
    // Die Obergrenze muss den ursprünglichen Umfang festhalten. Würde sie mit
    // `openDays.length` mitschrumpfen, endete eine Folge aus Ein-Tages-Segmenten nach
    // rund der Hälfte der Tage.
    const maxSegments = openDays.length;
    for (let guard = 0; guard < maxSegments && openDays.length > 0; guard++) {
      const candidates = states
        .map(state => evaluate(state, request, school, openDays))
        .filter((c): c is Candidate => c !== null);

      if (candidates.length === 0) break;

      const threatened = new Map<Candidate, number>();
      const threatenedFutureDays = (candidate: Candidate): number => {
        const cached = threatened.get(candidate);
        if (cached !== undefined) return cached;
        let eligibility = pendingEligibility.get(candidate.state);
        if (!eligibility || eligibility.revision !== candidate.state.revision) {
          eligibility = { revision: candidate.state.revision, requests: new Map() };
          pendingEligibility.set(candidate.state, eligibility);
        }
        let threatenedDays = 0;
        for (const day of candidate.block) {
          for (const pendingRequest of pendingOneDayByDate.get(day.date)?.values() ?? []) {
            let available = eligibility.requests.get(pendingRequest.id);
            if (available === undefined) {
              // Cache only while this teacher's booking state remains unchanged.
              // Compatible same-site additions can change which lessons remain free.
              available = evaluate(candidate.state, pendingRequest, schoolsById.get(pendingRequest.schoolId)!, openDaysByRequest.get(pendingRequest.id)!) !== null;
              eligibility.requests.set(pendingRequest.id, available);
            }
            if (available) threatenedDays += 1;
          }
        }
        threatened.set(candidate, threatenedDays);
        return threatenedDays;
      };

      candidates.sort((a, b) => {
        // Fachrichtung, Stammschule, bekannte Klasse, nutzbare Stunden und Mehrarbeit bleiben die
        // primäre Auswahlregel. Nur bei identischer Priorität
        // schützt ein lokaler Tie-Break die Lehrkraft, die eine noch wartende
        // Ein-Tages-Anforderung am selben Datum abdecken kann. Das ist absichtlich
        // keine globale Optimierung und betrachtet nur bereits expandierte Tage.
        const priorityDifference = compareCandidatePriority(a, b);
        if (priorityDifference !== 0) return priorityDifference;
        if (a.isOvertime === b.isOvertime) {
          const threatenedDiff = threatenedFutureDays(a) - threatenedFutureDays(b);
          if (threatenedDiff !== 0) return threatenedDiff;
        }
        if (a.distance !== b.distance) return a.distance - b.distance;
        return a.state.teacher.name.localeCompare(b.state.teacher.name);
      });

      const chosen = candidates[0];
      const blockKeys = new Set(chosen.block.map(d => d.date));

      addCandidate(chosen, request, proposal, result);
      openDays = openDays.filter(d => !blockKeys.has(d.date));
    }

    if (input.reserveShortageMode) {
      proposal.coverage.cancelledHours = cancelledHoursForProposal(proposal, openDaysByRequest.get(request.id) ?? []);
    }
    if (proposal.coverage.assignedHours + (proposal.coverage.cancelledHours ?? 0) >= requiredHours) result.coverage.filledRequests += 1;
    if (openDays.length > 0) unmetNeeds.push({ request, result, proposal, days: openDays });
  };

  // Den nächsten Bedarf nach jeder Besetzung neu auswählen: Eine kleine Stundenlücke
  // darf keinen dringlicheren zweiten Bedarf einer anderen Schule vorwegnehmen.
  // Bei gleicher Dringlichkeit bleibt die bisherige Versorgung der Fairness-Maßstab.
  let guard = 0;
  const maxRounds = relevant.length + 1;
  while (guard < maxRounds) {
    guard += 1;
    const active = Array.from(queues.entries()).filter(([, list]) => list.length > 0);
    if (active.length === 0) break;

    active.sort(([aId, aList], [bId, bList]) => {
      const diff = urgencyOf(bList[0]).score - urgencyOf(aList[0]).score;
      if (diff !== 0) return diff;
      // Bei gleicher Dringlichkeit zuerst die Schule, die bisher am schlechtesten
      // versorgt ist - erst danach der Name, damit das Ergebnis reproduzierbar bleibt.
      const aCov = results.get(aId)!.coverage;
      const bCov = results.get(bId)!.coverage;
      const aRatio = aCov.totalRequests ? aCov.filledRequests / aCov.totalRequests : 1;
      const bRatio = bCov.totalRequests ? bCov.filledRequests / bCov.totalRequests : 1;
      if (aRatio !== bRatio) return aRatio - bRatio;
      return results.get(aId)!.schoolName.localeCompare(results.get(bId)!.schoolName);
    });

    const request = active[0][1].shift();
    if (request) {
      const days = openDaysByRequest.get(request.id)!;
      if (days.length === 1) pendingOneDayByDate.get(days[0].date)?.delete(request.id);
      fillRequest(request);
    }
  }

  // Begrenzte Augmentierungs-Reparatur: Ein einziger noch offener Tag kann durch einen
  // Tausch geschlossen werden, wenn dessen einzige passende Lehrkraft gerade einen
  // anderen Ein-Tages-Abschnitt belegt. Wir bewegen diesen Abschnitt nur zu einer
  // sonst freien, ebenfalls passenden und nicht mehrarbeitspflichtigen Alternative.
  // Damit bleibt die Reparatur nachvollziehbar und endet garantiert, statt eine globale
  // Neuplanung zu versuchen.
  let repairAttempts = 0;
  const MAX_REPAIR_ATTEMPTS = Math.min(200, Math.max(1, relevant.length * 2));
  const stateByTeacherId = new Map(states.map(state => [state.teacher.id, state]));
  for (const unmet of unmetNeeds) {
    if (repairAttempts >= MAX_REPAIR_ATTEMPTS || unmet.days.length !== 1) continue;
    const targetDay = unmet.days[0];
    const targetSchool = schoolsById.get(unmet.request.schoolId)!;
    let repaired = false;

    for (const sourceResult of results.values()) {
      if (repaired || repairAttempts >= MAX_REPAIR_ATTEMPTS) break;
      const sourceSchool = schoolsById.get(sourceResult.schoolId)!;
      for (const sourceProposal of sourceResult.proposals) {
        if (retainedRequestIds.has(sourceProposal.requestId)) continue;
        if (repaired || repairAttempts >= MAX_REPAIR_ATTEMPTS) break;
        const sourceRequest = requestsById.get(sourceProposal.requestId)!;
        for (const sourceSegment of sourceProposal.segments) {
          if (sourceSegment.entries.length !== 1 || repaired || repairAttempts >= MAX_REPAIR_ATTEMPTS) continue;
          repairAttempts += 1;
          const sourceDay = { date: sourceSegment.entries[0].date, hours: sourceSegment.entries[0].hours, lessonHours: [] };
          const freedState = stateByTeacherId.get(sourceSegment.teacherId)!;

          // Erst die alte Buchung entfernen: so prüfen wir die reale Wochenlast nach
          // dem Tausch (auch wenn Quell- und Zieltag in derselben Woche liegen).
          unbookBlock(freedState, sourceRequest, [sourceDay]);
          const targetCandidate = evaluate(freedState, unmet.request, targetSchool, [targetDay]);
          if (!targetCandidate || targetCandidate.isOvertime) {
            bookBlock(freedState, sourceRequest, [sourceDay]);
            continue;
          }

          const replacement = states
            .filter(state => state.teacher.id !== freedState.teacher.id)
            .map(state => evaluate(state, sourceRequest, sourceSchool, [sourceDay]))
            .filter((candidate): candidate is Candidate => candidate !== null && !candidate.isOvertime
              && candidate.block[0].hours === sourceDay.hours)
            .sort((a, b) => {
              const priorityDifference = compareCandidatePriority(a, b);
              if (priorityDifference !== 0) return priorityDifference;
              if (a.distance !== b.distance) return a.distance - b.distance;
              return a.state.teacher.name.localeCompare(b.state.teacher.name);
            })[0];
          if (!replacement) {
            bookBlock(freedState, sourceRequest, [sourceDay]);
            continue;
          }

          bookBlock(replacement.state, sourceRequest, [sourceDay]);
          sourceSegment.teacherId = replacement.state.teacher.id;
          sourceSegment.teacherName = replacement.state.teacher.name;
          sourceSegment.score = Math.round(replacement.matchScore);
          sourceSegment.reasons = replacement.reasons;
          sourceSegment.warnings = undefined;
          sourceSegment.alternatives = [];

          addCandidate(targetCandidate, unmet.request, unmet.proposal, unmet.result);
          unmet.days = [];
          repaired = true;
        }
      }
    }
  }

  // Improve a pair's total suitability without changing covered days/hours or touching
  // explicitly retained choices. Pedagogically unsuitable crossings never enter
  // the initial plan; this also repairs avoidable home-school/distance crossings.
  const swappable = [...results.values()].flatMap(result => result.proposals
    .filter(proposal => !retainedRequestIds.has(proposal.requestId))
    .flatMap(proposal => proposal.segments.map(segment => ({
      segment, request: requestsById.get(proposal.requestId)!, school: schoolsById.get(result.schoolId)!,
    }))));
  let swapChecks = 0;
  for (let leftIndex = 0; leftIndex < swappable.length && swapChecks < 2000; leftIndex++) {
    const left = swappable[leftIndex];
    for (let rightIndex = leftIndex + 1; rightIndex < swappable.length && swapChecks < 2000; rightIndex++) {
      const right = swappable[rightIndex];
      swapChecks++;
      if (left.segment.teacherId === right.segment.teacherId || left.request.id === right.request.id) continue;
      if (left.segment.entries.map(entry => entry.date).join(',') !== right.segment.entries.map(entry => entry.date).join(',')) continue;
      const leftState = stateByTeacherId.get(left.segment.teacherId)!;
      const rightState = stateByTeacherId.get(right.segment.teacherId)!;
      const leftBlock = left.segment.entries.map(entry => ({ ...entry, lessonHours: [] }));
      const rightBlock = right.segment.entries.map(entry => ({ ...entry, lessonHours: [] }));
      unbookBlock(leftState, left.request, leftBlock);
      unbookBlock(rightState, right.request, rightBlock);
      const oldLeft = evaluate(leftState, left.request, left.school, leftBlock);
      const oldRight = evaluate(rightState, right.request, right.school, rightBlock);
      const newLeft = evaluate(rightState, left.request, left.school, leftBlock);
      const newRight = evaluate(leftState, right.request, right.school, rightBlock);
      const exactlyCovers = (candidate: Candidate | null, block: OpenDay[]) => candidate !== null
        && candidate.block.length === block.length && !candidate.isOvertime
        && candidate.block.every((day, index) => day.date === block[index].date && day.hours === block[index].hours);
      const oldHomeCount = Number(leftState.teacher.stammschuleId === left.school.id) + Number(rightState.teacher.stammschuleId === right.school.id);
      const newHomeCount = Number(rightState.teacher.stammschuleId === left.school.id) + Number(leftState.teacher.stammschuleId === right.school.id);
      if (oldLeft && oldRight && newLeft && newRight && exactlyCovers(newLeft, leftBlock) && exactlyCovers(newRight, rightBlock)
        && (!oldLeft.isSpecialistMatch || newLeft.isSpecialistMatch)
        && (!oldRight.isSpecialistMatch || newRight.isSpecialistMatch)
        && newHomeCount >= oldHomeCount
        && newLeft.matchScore + newRight.matchScore > oldLeft.matchScore + oldRight.matchScore + 0.01) {
        for (const [item, candidate] of [[left, newLeft], [right, newRight]] as const) {
          item.segment.teacherId = candidate.state.teacher.id;
          item.segment.teacherName = candidate.state.teacher.name;
          item.segment.score = Math.round(candidate.matchScore);
          item.segment.reasons = [...candidate.reasons, 'Gemeinsamer Tausch verbessert die Gesamtpassung'];
        }
        bookBlock(rightState, left.request, leftBlock);
        bookBlock(leftState, right.request, rightBlock);
      } else {
        bookBlock(leftState, left.request, leftBlock);
        bookBlock(rightState, right.request, rightBlock);
      }
    }
  }

  // Erst nach allen fachlich passenden Besetzungen und Tauschen die übrigen Tage
  // in der Planungsreihenfolge auffüllen. Jeder gewählte Block entfernt mindestens einen Tag.
  if (input.generalMatchingEnabled) {
    for (const unmet of unmetNeeds) {
      const school = schoolsById.get(unmet.request.schoolId)!;
      while (unmet.days.length > 0) {
        const candidates = states.map(state => evaluate(state, unmet.request, school, unmet.days, true))
          .filter((candidate): candidate is Candidate => candidate !== null);
        const chosen = candidates.sort((a, b) => Number(a.distanceFallback) - Number(b.distanceFallback)
          || compareDistance(a, b))[0];
        if (!chosen) break;
        addCandidate(chosen, unmet.request, unmet.proposal, unmet.result);
        const assignedDates = new Set(chosen.block.map(day => day.date));
        unmet.days = unmet.days.filter(day => !assignedDates.has(day.date));
      }
    }
  }

  // Bleiben an einem besetzten Tag Stunden offen, ergänzt eine weitere Reserve die noch
  // freien Unterrichtsstunden. Das folgt zuletzt, damit kein anderer Bedarf leer ausgeht,
  // und löst nie Mehrarbeit aus.
  if (!input.reserveShortageMode) {
    for (const result of results.values()) {
      const school = schoolsById.get(result.schoolId)!;
      for (const proposal of result.proposals) {
        if (retainedRequestIds.has(proposal.requestId) || proposal.segments.length === 0) continue;
        const request = requestsById.get(proposal.requestId)!;
        assignSegmentLessons(proposal, request, stateByTeacherId);
        const plannedDates = new Set(openDaysByRequest.get(request.id)!.map(day => day.date));
        for (let round = 0; round < plannedDates.size * 3; round++) {
          const view = withSegments(request, proposal.segments);
          const coveredDates = new Set(proposal.segments.flatMap(segment => segment.entries.map(entry => entry.date)));
          const partialDays = getOpenRequestDays(view, view.assignments ?? [], today)
            .filter(day => plannedDates.has(day.date) && coveredDates.has(day.date));
          if (partialDays.length === 0) break;
          const chosen = states.map(state => evaluate(state, view, school, partialDays, input.generalMatchingEnabled))
            .filter((candidate): candidate is Candidate => candidate !== null && !candidate.isOvertime)
            .sort((a, b) => Number(a.distanceFallback) - Number(b.distanceFallback)
              || (a.distanceFallback ? compareDistance(a, b) : compareCandidatePriority(a, b) || a.distance - b.distance
                || a.state.teacher.name.localeCompare(b.state.teacher.name)))[0];
          if (!chosen) break;
          addCandidate(chosen, view, proposal, result);
          assignSegmentLessons(proposal, request, stateByTeacherId);
        }
      }
    }
  }

  for (const unmet of unmetNeeds) {
    if (unmet.proposal.segments.length > 0) continue;
    const destination = deploymentCoordinates(schoolsById.get(unmet.request.schoolId)!, unmet.request);
    unmet.result.unfillable.push({
      requestId: unmet.request.id,
      reason: destination.latitude == null || destination.longitude == null
        ? 'Für den Einsatzort ist kein Kartenpunkt hinterlegt. Bitte ergänzen Sie ihn in der Schulverwaltung oder besetzen Sie den Bedarf über die Einzelzuweisung.'
        : input.generalMatchingEnabled
        ? 'Für die offenen Einsatztage konnte auch nach Entfernung keine verfügbare Mobile Reserve vorgeschlagen werden.'
        : 'Keine fachlich passende Lehrkraft verfügbar (Schulart, Fach, Stundenplan oder Abwesenheit). Fachliche Ausweichbesetzungen können in der Einzelzuweisung ausdrücklich geprüft werden.',
    });
  }

  // Alternatives use the final booking state, including compatible blocks at the
  // same site. A different site or unknown/overlapping lessons still locks the day.
  for (const result of results.values()) {
    result.proposals = result.proposals.filter(proposal => proposal.segments.length > 0);
    const school = schoolsById.get(result.schoolId)!;
    for (const proposal of result.proposals) {
      const request = requestsById.get(proposal.requestId)!;
      assignSegmentLessons(proposal, request, stateByTeacherId);
      for (const segment of proposal.segments) {
        const block = segment.entries.map(entry => ({
          date: entry.date,
          hours: entry.hours,
          lessonHours: [],
        }));
        const dates = new Set(segment.entries.map(entry => entry.date));
        const others = proposal.segments.filter(other => other !== segment && other.entries.some(entry => dates.has(entry.date)));
        segment.alternatives = findAlternatives(states, segment, withSegments(request, others), school, block, input)
          .filter(alternative => !others.some(other => other.teacherId === alternative.teacherId));
        const state = stateByTeacherId.get(segment.teacherId)!;
        const exceedsFinalWeek = segment.entries.some(entry =>
          (state.weekHours.get(weekKeyOf(entry.date)) ?? 0) > state.teacher.maxWeeklyHours
        );
        if (exceedsFinalWeek) {
          if (!segment.reasons.includes('Mehrarbeit')) segment.reasons.push('Mehrarbeit');
          segment.warnings = ['Mehrarbeit: Wochenstundenlimit wird überschritten.'];
        } else {
          segment.reasons = segment.reasons.filter(reason => reason !== 'Mehrarbeit');
          segment.warnings = undefined;
        }
      }
    }
  }

  // Recompute after repair/swaps. Only days actually proposed may close their
  // remaining hours; completely unstaffed days always stay open.
  for (const result of results.values()) {
    let cancelledHours = 0;
    for (const proposal of result.proposals) {
      if (input.reserveShortageMode) {
        proposal.coverage.cancelledHours = cancelledHoursForProposal(proposal, openDaysByRequest.get(proposal.requestId) ?? []);
        cancelledHours += proposal.coverage.cancelledHours;
      }
    }
    if (input.reserveShortageMode) result.coverage.cancelledHours = cancelledHours;
    result.coverage.filledRequests = result.proposals.filter(proposal =>
      proposal.coverage.assignedHours + (proposal.coverage.cancelledHours ?? 0) >= proposal.coverage.requiredHours).length;
  }

  return Array.from(results.values())
    .filter(r => r.proposals.length > 0 || r.unfillable.length > 0)
    .sort((a, b) => a.schoolName.localeCompare(b.schoolName));
}

function cancelledHoursForProposal(proposal: Proposal, openDays: OpenDay[]): number {
  const hoursByDate = new Map<string, number>();
  for (const segment of proposal.segments) {
    for (const entry of segment.entries) hoursByDate.set(entry.date, (hoursByDate.get(entry.date) ?? 0) + entry.hours);
  }
  return openDays.reduce((sum, day) => sum + (hoursByDate.has(day.date) ? Math.max(0, day.hours - hoursByDate.get(day.date)!) : 0), 0);
}
