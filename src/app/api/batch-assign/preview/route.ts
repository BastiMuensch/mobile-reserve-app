export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionUser } from '@/lib/auth';
import { buildBatchProposal } from '@/lib/batchMatching';
import { parseDateKeyStrict, toLocalDateInputValue } from '@/lib/dateKey';
import { getOpenRequestDays, getRequestCoverageStatus } from '@/lib/requestDays';
import { batchPreviewSchema, getBatchPlanningWindow, RetainedBatchSelectionConflict } from '@/lib/batchPlanning';
import { createAssignmentHistoryLookup, requestAssignmentHistory } from '@/lib/requestAssignmentHistory';

/**
 * Idealbesetzung, Schritt 1: Vorschlag berechnen.
 *
 * Bewusst zustandslos - es wird nichts gespeichert. Der Vorschlag ist eine Momentaufnahme;
 * bei der Freigabe (siehe ../approve) prüft der Server ohnehin alles noch einmal gegen den
 * dann aktuellen Stand. Das erspart ein weiteres Datenmodell samt Veraltungs-Logik.
 */
const PreviewSchema = batchPreviewSchema;

export async function POST(request: Request) {
  const userSession = await getSessionUser();
  if (!userSession || userSession.role !== 'SCHULAMT') {
    return NextResponse.json({ error: 'Bitte melden Sie sich erneut an.' }, { status: 401 });
  }

  try {
    const parsed = PreviewSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }

    const now = new Date();
    let window;
    try {
      window = getBatchPlanningWindow(parsed.data, now);
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 400 });
    }
    const until = parseDateKeyStrict(window.until);
    const from = parseDateKeyStrict(window.from);
    const planningToday = parseDateKeyStrict(toLocalDateInputValue(now));
    const profile = await prisma.schulamtProfile.findUnique({ where: { userId: userSession.id }, select: { reserveShortageMode: true, generalMatchingEnabled: true, specialistRequestsEnabled: true } });
    const reserveShortageMode = profile?.reserveShortageMode === true;
    if (parsed.data.expectedReserveShortageMode !== undefined && parsed.data.expectedReserveShortageMode !== reserveShortageMode) {
      throw new RetainedBatchSelectionConflict('Die Einstellung zum Reservemangel wurde inzwischen geändert.');
    }
    const generalMatchingEnabled = profile?.generalMatchingEnabled === true;
    if (parsed.data.expectedGeneralMatchingEnabled !== undefined && parsed.data.expectedGeneralMatchingEnabled !== generalMatchingEnabled) {
      throw new RetainedBatchSelectionConflict('Die Einstellung zu Besetzungsvorschlägen wurde inzwischen geändert.');
    }
    const { retainedItems, excludedRequestIds } = parsed.data;
    const metadata = {
      ...window, generatedAt: now.toISOString(), reserveShortageMode, generalMatchingEnabled,
      retainedRequestIds: retainedItems.map(item => item.requestId),
      excludedRequestIds,
    };

    // Never accept foreign identifiers even if they would otherwise disappear
    // through date/status filtering. Only identifiers are accepted from the
    // client; all names, availability and coverage come from current server data.
    const referencedRequests = [...retainedItems.map(item => item.requestId), ...excludedRequestIds];
    const referencedTeachers = [...new Set(retainedItems.flatMap(item => item.segments.map(segment => segment.teacherId)))];
    const [ownedRequests, ownedTeachers] = await Promise.all([
      referencedRequests.length > 0 ? prisma.request.findMany({
        where: { id: { in: referencedRequests }, school: { schulamtId: userSession.id } },
        select: { id: true },
      }) : [],
      referencedTeachers.length > 0 ? prisma.teacher.findMany({
        where: { id: { in: referencedTeachers }, stammschule: { schulamtId: userSession.id } },
        select: { id: true },
      }) : [],
    ]);
    if (ownedRequests.length !== referencedRequests.length || ownedTeachers.length !== referencedTeachers.length) {
      return NextResponse.json({ error: 'Ein ausgewählter Bedarf oder eine Lehrkraft gehört nicht zu Ihrem Schulamt.' }, { status: 403 });
    }

    const schools = await prisma.school.findMany({ where: { schulamtId: userSession.id } });
    if (schools.length === 0) {
      return NextResponse.json({ schools: [], requestsById: {}, ...metadata });
    }
    const schoolIds = schools.map(s => s.id);

    // Nur offene Anforderungen bis zum Stichtag - die Filterung nach Status passiert
    // zusätzlich im Algorithmus, hier geht es um die Datenmenge.
    const untilEnd = new Date(until);
    untilEnd.setUTCHours(23, 59, 59, 999);
    const loadedRequests = await prisma.request.findMany({
      where: {
        schoolId: { in: schoolIds },
        AND: [{ OR: [
          { status: { in: ['PENDING', 'PARTIALLY_FILLED'] } },
          // Re-evaluate coverage even if an older assignment incorrectly closed
          // a fixed multi-day request before all its days were staffed.
          { status: 'FILLED' },
          { status: 'UNFILLED', isOpenEnded: true, endDate: null, endedAt: null },
        ] }],
        date: { lte: untilEnd },
        OR: [
          { endDate: { gte: from } },
          { endDate: null, isOpenEnded: true, OR: [{ endedAt: null }, { endedAt: { gte: from } }] },
          { endDate: null, isOpenEnded: false, date: { gte: from } },
        ],
      },
      include: { assignments: true, location: true, school: true },
      orderBy: { date: 'asc' },
    });

    const requests = loadedRequests.map(item => ({
      ...item, status: getRequestCoverageStatus(item, item.assignments, planningToday),
    })).filter(item => getOpenRequestDays(item, item.assignments, planningToday)
      .some(day => day.date >= window.from && day.date <= window.until));
    const teachers = await prisma.teacher.findMany({
      where: {
        stammschule: { schulamtId: userSession.id },
        schoolYear: window.schoolYear,
      },
      include: { assignments: { select: { id: true, hours: true, actualHours: true, lessonHours: true, date: true, status: true, requestId: true,
        request: { select: { schoolId: true, locationId: true, className: true, status: true } },
      } } },
    });
    const teacherIds = teachers.map(t => t.id);
    const userIds = teachers.map(t => t.userId).filter((id): id is string => Boolean(id));
    const userToTeacherIds = new Map<string, string[]>();
    for (const t of teachers) {
      if (t.userId) {
        const list = userToTeacherIds.get(t.userId);
        if (list) list.push(t.id);
        else userToTeacherIds.set(t.userId, [t.id]);
      }
    }

    const [absences, rawLeaves] = await Promise.all([
      prisma.absence.findMany({
        where: { teacherId: { in: teacherIds }, date: { gte: from, lte: untilEnd } },
        select: { teacherId: true, date: true },
      }),
      prisma.leavePeriod.findMany({
        where: {
          OR: [
            { teacherId: { in: teacherIds } },
            ...(userIds.length > 0 ? [{ teacher: { userId: { in: userIds } } }] : []),
          ],
          AND: [
            { startDate: { lte: untilEnd } },
            { OR: [{ endDate: null }, { endDate: { gte: from } }] },
          ],
        },
        select: {
          teacherId: true,
          startDate: true,
          endDate: true,
          teacher: { select: { userId: true } },
        },
      }),
    ]);

    const leavePeriods: { teacherId: string; startDate: Date; endDate: Date | null }[] = [];
    for (const l of rawLeaves) {
      if (teacherIds.includes(l.teacherId)) {
        leavePeriods.push({ teacherId: l.teacherId, startDate: l.startDate, endDate: l.endDate });
      }
      if (l.teacher?.userId && userToTeacherIds.has(l.teacher.userId)) {
        for (const tid of userToTeacherIds.get(l.teacher.userId)!) {
          if (tid !== l.teacherId) {
            leavePeriods.push({ teacherId: tid, startDate: l.startDate, endDate: l.endDate });
          }
        }
      }
    }

    const proposal = buildBatchProposal({
      retainedItems,
      excludedRequestIds,
      reserveShortageMode, generalMatchingEnabled, specialistRequestsEnabled: profile?.specialistRequestsEnabled === true,
      until,
      today: now,
      schoolYear: window.schoolYear,
      requests,
      schools,
      teachers,
      absences,
      leavePeriods,
    });

    // Die Anforderungen einmal mitliefern, damit die Oberfläche Datum, Stunden und
    // Qualifikation anzeigen kann, ohne sie erneut zu laden.
    const historyAssignments = teachers.flatMap(teacher => teacher.assignments.map(assignment => ({
      ...assignment, teacherId: teacher.id, teacher: { name: teacher.name },
      request: { ...assignment.request, id: assignment.requestId },
    })));
    const historyForRequest = createAssignmentHistoryLookup(historyAssignments);
    const requestsById = Object.fromEntries(requests.map(r => {
      const historyBefore = getOpenRequestDays(r, r.assignments, planningToday)
        .find(day => day.date >= window.from && day.date <= window.until)?.date ?? window.from;
      return [r.id, {
        ...r,
        historyBefore,
        assignmentHistory: requestAssignmentHistory(r, historyForRequest(r), historyBefore),
        // The explicit decision scope matches the planning window. In particular,
        // an ongoing request must never be refused beyond the visible horizon.
        openDays: getOpenRequestDays(r, r.assignments, planningToday)
          .filter(day => day.date >= window.from && day.date <= window.until),
      }];
    }));

    return NextResponse.json({ schools: proposal, requestsById, ...metadata });
  } catch (error) {
    if (error instanceof RetainedBatchSelectionConflict) {
      return NextResponse.json({ code: 'RETAINED_SELECTION_STALE', error: error.message }, { status: 409 });
    }
    console.error('Idealbesetzung: Vorschlag fehlgeschlagen:', error);
    return NextResponse.json({ error: 'Der Vorschlag konnte nicht berechnet werden.' }, { status: 500 });
  }
}
