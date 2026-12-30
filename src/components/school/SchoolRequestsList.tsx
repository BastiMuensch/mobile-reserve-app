import { formatDateOnly, formatDay } from "@/lib/displayDate";
import { isRequestWithoutTeachingDays } from '@/lib/requestDays';
import { RequestChangeEditor } from '@/components/requests/RequestChangeEditor';
import { formatQualificationList } from '@/lib/teacherQualifications';
import { requestedDeploymentLabel, SPECIALIST_SCHOOL_TYPE } from "@/lib/specialistFields";
import { AssignmentHoursPanel } from '@/components/requests/AssignmentHoursPanel';
import { hasReportableAssignmentDay } from '@/lib/assignmentHours';
import { SchoolOfficeMessageEditor } from '@/components/school/SchoolOfficeMessageEditor';
import { activeUnfilledDays } from '@/lib/unfilledDays';
import { TeacherQualificationDetails } from "@/components/teacher/TeacherQualificationDetails";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { RequestData, AssignmentData } from "@/types/models";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar, MessageSquare, HeartPulse, GraduationCap, Building, Archive, ChevronDown, ChevronRight, Users, CalendarOff } from "lucide-react";
import { REQUEST_PRIORITY_OPTIONS, requestPriorityCategory, requestPriorityLabel } from "@/lib/requestPriority";
import { assignmentLessonHours } from "@/lib/assignmentTiming";
import { toLocalDateInputValue } from "@/lib/dateKey";
import { useCurrentDateKey } from "@/hooks/useCurrentDateKey";
import { requestedTeachingSchoolType } from "@/lib/matchingSuitability";
import { hasWeeklyRequestSchedule, requestLessonSummary } from "@/lib/requestLessonSummary";
import { buildAssignmentTimeline, formatTimelineDate, formatTimelineRange, isActiveSchoolAssignment, timelineWeekdayLabel, type TimelineDay, type TimelinePerson } from "@/lib/schoolAssignmentTimeline";

const SORT_ORDER_STORAGE_KEY = 'school:requests:sortOrder';
type SortOrder = 'priority' | 'date';

/**
 * Liegt das Ende der Anfrage (bzw. ihr einziger Tag) vor dem heutigen Tag?
 * Vergangene Anfragen wandern ins eingeklappte Archiv, damit die Liste
 * tatsächlich nur „Aktive & Ausstehende" zeigt.
 *
 * Eine laufende offene Anfrage (isOpenEnded, kein endDate) hat kein Enddatum,
 * an dem sie „vorbei" wäre – sie bleibt aktiv, bis die Rückkehr gemeldet wird,
 * auch wenn der gemeldete Starttag längst vergangen ist.
 */
function isPastRequest(req: RequestData, today: string): boolean {
  if (req.status === 'CANCELLED' || req.status === 'ENDED') return true;
  if (req.isOpenEnded && !req.endDate) return false;
  return toLocalDateInputValue(new Date(req.endDate || req.date)) < today;
}

const STATUS_FILTERS = [
  { id: 'PENDING', label: 'Ausstehend', activeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40' },
  { id: 'PARTIALLY_FILLED', label: 'Teilweise', activeClass: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-500/40' },
  { id: 'FILLED', label: 'Besetzt', activeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40' },
  { id: 'UNFILLED', label: 'Keine Reserve', activeClass: 'bg-slate-200 text-red-800 border-slate-300 dark:bg-slate-500/20 dark:text-red-300 dark:border-slate-500/40' },
] as const;

function phoneContactHref(phone: string): string | undefined {
  if (!/^\+?[\d\s()./-]+$/.test(phone)) return undefined;
  const number = phone.replace(/^(\+\d{1,3}|00\d{1,3})\s*\(0\)/, '$1').replace(/[\s()./-]/g, '');
  return /\d{3}/.test(number) ? `tel:${number}` : undefined;
}

function emailContactHref(email: string): string | undefined {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return undefined;
  // Encode the mailbox so stored question marks or other URI characters cannot
  // add recipients, headers or an email body.
  return `mailto:${encodeURIComponent(email).replace(/%40/gi, '@')}`;
}

/** Name, Stammschule, Qualifikation und Kontakt einer zugewiesenen Reserve. */
function SchoolAssignmentPerson({ teacher }: { teacher: AssignmentData['teacher'] }) {
  const phone = teacher?.phone?.trim() || '';
  const email = teacher?.email?.trim() || '';
  const phoneHref = phoneContactHref(phone);
  const emailHref = emailContactHref(email);
  return <div className="min-w-0 [overflow-wrap:anywhere]">
    {teacher?.stammschule?.name && <p className="text-xs text-muted-foreground">Stammschule: {teacher.stammschule.name}</p>}
    {teacher && <TeacherQualificationDetails teacher={teacher} />}
    {teacher?.qualifications && (
      <div className="mt-1 flex flex-wrap gap-1">
        {teacher.qualifications.split(',').filter(Boolean).map(q => (
          <span key={q} className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">
            {q.trim()}
          </span>
        ))}
      </div>
    )}
    <div className="mt-1 space-y-1 text-xs text-muted-foreground">
      <p>📞 {phoneHref
        ? <a href={phoneHref} className="inline-flex min-h-10 max-w-full items-center rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{phone}</a>
        : phone || 'Keine Nummer'}</p>
      <p>✉️ {emailHref
        ? <a href={emailHref} className="inline-flex min-h-10 max-w-full items-center rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">{email}</a>
        : email || 'Keine Mail'}</p>
    </div>
  </div>;
}

function personSummary(person: TimelinePerson) {
  return [person.weekdays.join(', '), formatTimelineRange(person.firstDateKey, person.lastDateKey), `${person.days} ${person.days === 1 ? 'Tag' : 'Tage'}`].join(' · ');
}

/** Ein Einsatztag; bei mehreren Reserven mit Namen, damit die Woche ohne Hin- und Herscrollen lesbar ist. */
function TimelineDayItem({ day, showName, isToday }: { day: TimelineDay; showName: boolean; isToday: boolean }) {
  const { assignment } = day;
  const lessons = assignmentLessonHours(assignment);
  return <li className={`rounded-md border p-2.5 ${isToday ? 'border-primary bg-primary/5' : 'border-border bg-muted/30'}`}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <time dateTime={day.dateKey} className="font-medium">{timelineWeekdayLabel(day.dateKey)}., {formatTimelineDate(day.dateKey)}</time>
        {isToday && <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">heute</span>}
        {showName && <span className="min-w-0 font-medium text-foreground">{day.name}</span>}
      </div>
      <span className="font-medium">{assignment.hours} Std.</span>
    </div>
    <p className={`mt-1 ${lessons ? 'text-foreground' : 'text-muted-foreground'}`}>
      {lessons
        ? `${lessons.map(hour => `${hour}.`).join(', ')} Stunde`
        : 'Beginn bitte mit der Mobilen Reserve abstimmen'}
      {assignment.status === 'PENDING' && <span className="text-amber-700 dark:text-amber-400"> · Bestätigung offen</span>}
      {assignment.status === 'ACCEPTED' && <span className="text-emerald-700 dark:text-emerald-400"> · Bestätigt</span>}
    </p>
    {!!assignment.cancelledHours && <p className="mt-1 text-muted-foreground">{assignment.cancelledHours} Reststunden wegen Reservemangels abgesagt</p>}
  </li>;
}

/**
 * Alle Einsätze einer Anfrage als ein Kalender. Oben je Reserve eine Kurzzeile (Wochentage, Zeitraum)
 * mit aufklappbarem Kontakt, darunter die Tage nach Datum gemischt. Vergangene Tage sind eingeklappt,
 * damit bei langen Ausfällen zuerst der heutige bzw. nächste Einsatz zu sehen ist.
 */
export function SchoolAssignmentTimeline({ assignments }: { assignments: AssignmentData[] }) {
  const today = useCurrentDateKey();
  const timeline = useMemo(() => buildAssignmentTimeline(assignments, today), [assignments, today]);
  const several = timeline.people.length > 1;
  const list = (days: TimelineDay[]) => <ul className="mt-2 space-y-2 text-xs">
    {days.map(day => <TimelineDayItem key={day.assignment.id} day={day} showName={several} isToday={day.dateKey === today} />)}
  </ul>;

  return <div className="min-w-0 [overflow-wrap:anywhere]">
    <div className={several ? 'space-y-2' : ''}>
      {timeline.people.map(person => several
        ? <details key={person.personKey} className="group rounded-md border border-border">
            <summary className="flex min-h-10 cursor-pointer list-none items-start gap-2 px-2.5 py-2 [&::-webkit-details-marker]:hidden">
              <ChevronRight className="mt-0.5 size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-semibold text-foreground">{person.name}</span>
                <span className="block text-xs text-muted-foreground">{personSummary(person)}</span>
              </span>
            </summary>
            <div className="border-t border-border px-2.5 py-2"><SchoolAssignmentPerson teacher={person.teacher} /></div>
          </details>
        : <div key={person.personKey}>
            <p className="font-semibold text-foreground">{person.name}</p>
            <p className="mb-1 text-xs text-muted-foreground">{personSummary(person)}</p>
            <SchoolAssignmentPerson teacher={person.teacher} />
          </div>)}
    </div>

    <div className="mt-4 border-t border-border pt-3">
      {timeline.past.length > 0 && timeline.upcoming.length > 0 && (
        <details className="group">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
            {timeline.past.length} {timeline.past.length === 1 ? 'vergangenen Tag' : 'vergangene Tage'} anzeigen
          </summary>
          {list(timeline.past)}
        </details>
      )}
      {timeline.upcoming.length > 0
        ? <>
            <p className="mt-2 text-xs font-medium text-muted-foreground">Ab heute</p>
            {list(timeline.upcoming)}
          </>
        : list(timeline.past)}
    </div>
  </div>;
}

/**
 * Kompakte Darstellung der Zuweisungen: eine Zeile statt einer Box pro Einsatz.
 * Details (Einsatztage, Qualifikation, Kontakt) öffnen sich per Klick – so bleibt
 * eine mehrwöchige Vertretung mit vielen Einsatztagen eine flache Tabellenzeile.
 */
function AssignmentSummary({ assignments }: { assignments: AssignmentData[] }) {
  const active = assignments.filter(isActiveSchoolAssignment);
  if (active.length === 0) return null;

  const teacherNames = Array.from(new Map(active.map(a => [a.teacher?.id ?? a.teacherId, a.teacher?.name || 'Unbekannt'])).values());
  // Bei mehreren Lehrkräften nur die Anzahl – die Namen sprengen sonst die Spalte
  // und stehen ohnehin vollständig im Popover.
  const label = teacherNames.length === 1 ? teacherNames[0] : `${teacherNames.length} Lehrkräfte`;

  return (
    <Popover>
      <PopoverTrigger className="min-h-10 max-w-full text-left">
        {/* Die Namen sind eng begrenzt, damit die Zeile die Tabellenspalte nicht
            aufbläht – der vollständige Stand steht ohnehin im Popover. */}
        <div
          title={`${teacherNames.join(', ')} – ${active.length} Einsatztage`}
          className="mt-1 max-w-full text-xs font-medium text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/30 px-2 py-1 rounded-md flex items-center gap-1.5 cursor-pointer hover:bg-emerald-100 dark:hover:bg-emerald-900/40 transition-colors w-fit"
        >
          <Users className="w-3 h-3 shrink-0" />
          <span className="min-w-0 truncate max-w-[8rem]">{label}</span>
          <span className="text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
            · {active.length} {active.length === 1 ? 'Tag' : 'Tage'}
          </span>
          <ChevronRight className="w-3 h-3 shrink-0" />
        </div>
      </PopoverTrigger>
      {/* Am Handy zentriert bis drei Viertel der Bildschirmhöhe, am Desktop breiter und höher. */}
      <PopoverContent aria-label="Zugewiesene Lehrkräfte und Einsatztage" centerOnMobile className="w-96 max-w-[90vw] sm:w-[34rem] text-sm max-h-[min(75dvh,36rem)] sm:max-h-[min(40rem,calc(100dvh-4rem))] overflow-y-auto [overflow-wrap:anywhere]">
        <SchoolAssignmentTimeline assignments={active} />
      </PopoverContent>
    </Popover>
  );
}

function statusBadge(req: RequestData, isArchive: boolean) {
  // Im Archiv ist „ausstehend" irreführend – der Tag ist vorbei, die Anfrage
  // wurde schlicht nie besetzt. UNFILLED ist ein eigener Status und läuft hier
  // nicht mit rein, sonst würde die aktive Entscheidung des Schulamts wie ein
  // simples Verstreichen der Frist aussehen.
  if (isArchive && req.status === 'PENDING') {
    return <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-muted text-muted-foreground border border-border">NICHT BESETZT</span>;
  }
  const cls = req.status === 'PENDING'
    ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30'
    : req.status === 'PARTIALLY_FILLED'
      ? 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30'
      : req.status === 'FILLED'
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
        : req.status === 'UNFILLED'
          // Deutlich negativ, aber nicht alarmierend rot wie ein Fehlerzustand –
          // das Schulamt hat aktiv entschieden, es ist kein Systemfehler.
          ? 'bg-slate-200 text-red-800 dark:bg-slate-500/20 dark:text-red-300 border border-slate-300 dark:border-slate-500/40'
          : 'bg-muted text-muted-foreground';
  const label = req.status === 'PENDING' ? 'AUSSTEHEND' : req.status === 'PARTIALLY_FILLED' ? 'TEILWEISE' : req.status === 'FILLED' ? 'BESETZT' : req.status === 'UNFILLED' ? 'KEINE RESERVE' : req.status === 'CANCELLED' ? 'STORNIERT' : req.status === 'ENDED' ? 'BEENDET' : req.status;
  return <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${cls}`}>{label}</span>;
}

/**
 * Begründung für UNFILLED: mit Text als Popover (wie bei AssignmentSummary),
 * ohne Text als schlichter Hinweis – „kein Grund" ist selbst eine Information,
 * die die Schule nicht rätseln lassen darf, ob der Grund nur fehlt anzuzeigen.
 */
function UnfilledReason({ req }: { req: RequestData }) {
  const days = activeUnfilledDays(req.unfilledDays);
  if (days.length > 0) {
    return <div className="mt-1 space-y-1 text-xs text-red-700 dark:text-red-400">
      {days.map(day => <p key={day.date}>Keine Reserve am {formatDay(day.date)}{day.reason ? `: ${day.reason}` : ''}</p>)}
    </div>;
  }
  if (!req.unfilledReason) {
    return <p className="mt-1 text-xs text-muted-foreground italic">Ohne Begründung</p>;
  }
  return (
    <Popover>
      <PopoverTrigger className="max-w-full text-left">
        <div
          title={req.unfilledReason}
          className="mt-1 max-w-full text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/30 px-2 py-1 rounded-md flex items-center gap-1.5 cursor-pointer hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors w-fit"
        >
          <MessageSquare className="w-3 h-3 shrink-0" />
          <span className="min-w-0 truncate max-w-[8rem]">{req.unfilledReason}</span>
          <ChevronRight className="w-3 h-3 shrink-0" />
        </div>
      </PopoverTrigger>
      <PopoverContent aria-label="Begründung des Schulamts" className="w-96 max-w-[90vw] text-sm">
        <p className="text-foreground leading-relaxed">{req.unfilledReason}</p>
        {req.unfilledAt && (
          <p className="text-[11px] text-muted-foreground mt-2">
            Entschieden am {formatDateOnly(req.unfilledAt)}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

type RequestPresentationProps = {
  req: RequestData;
  handleCancel: (id: string) => void;
  handleEndRequest: (req: RequestData) => void;
  isArchive: boolean;
  showPriority?: boolean;
};

/** The message entry appears only after the Schulamt enabled school messages, or
 * when this request already carries a message the school may read or remove. */
const SchoolOfficeMessageOptions = createContext<{ enabled: boolean; onSaved?: () => void; hasLocations?: boolean }>({ enabled: false });

/** The site line only helps schools with additional sites; otherwise every row would read "Hauptstandort". */
function RequestLocation({ req, className }: { req: RequestData; className: string }) {
  const { hasLocations } = useContext(SchoolOfficeMessageOptions);
  if (!hasLocations && !req.location) return null;
  return <p className={className}>{req.location?.name ?? "Hauptstandort"}</p>;
}

function RequestActions({ req, handleEndRequest, isArchive }: RequestPresentationProps) {
  const messages = useContext(SchoolOfficeMessageOptions);
  // Buttons do not shrink by default; cap them so long labels wrap inside narrow table cells.
  return <div className="flex flex-wrap gap-2 *:max-w-full">
    {!isArchive && req.status !== 'CANCELLED' && req.status !== 'ENDED' && <Button type="button" size="sm" variant="outline" className="min-h-10 whitespace-normal" onClick={() => handleEndRequest(req)}>Bedarf beenden / stornieren</Button>}
    {!isArchive && <RequestChangeEditor request={req} onSaved={messages.onSaved} />}
    {hasReportableAssignmentDay(req.assignments) && <AssignmentHoursPanel requestId={req.id} role="SCHOOL" />}
    {(messages.enabled || req.hasSchoolOfficeMessage) && <SchoolOfficeMessageEditor requestId={req.id} onSaved={messages.onSaved} />}
  </div>;
}

/** Ein erst künftig beginnender Bedarf „läuft“ noch nicht. */
function openEndLabel(req: RequestData) {
  return toLocalDateInputValue(new Date(req.date)) > toLocalDateInputValue() ? 'Ende offen' : 'läuft';
}

function RequestPeriod({ req }: { req: RequestData }) {
  const weekly = hasWeeklyRequestSchedule(req);
  const lessonLabel = req.schedule ? requestLessonSummary(req) : `ab ${req.startHour}. Std. (${req.hours} Std./Tag)`;
  return <>
    <div className="font-medium">{weekly ? 'Individueller Plan' : (req.weeklyHours > req.hours ? `${req.weeklyHours} Std. gesamt` : `${req.hours} Std.`)}</div>
    <div className="text-xs text-muted-foreground">{weekly ? `${req.weeklyHours} Std./Woche` : lessonLabel}</div>
  </>;
}

function requestSchoolTypeLabel(req: RequestData, short = false) {
  if (req.requestedSchoolType === SPECIALIST_SCHOOL_TYPE) return requestedDeploymentLabel(req, short) ?? 'Fachlehrkraft';
  const type = requestedTeachingSchoolType(req);
  if (type === 'GRUNDSCHULE') return short ? 'GS' : 'Grundschule';
  if (type === 'MITTELSCHULE') return short ? 'MS' : 'Mittelschule';
  return short ? 'GS/MS' : 'Grund- und Mittelschule';
}

function RequestTeachingDetails({ req, hideQualification = false }: { req: RequestData; hideQualification?: boolean }) {
  return <div className="space-y-1 text-sm text-foreground">
    {!hideQualification && <p>{formatQualificationList(req.qualifications) || 'Beliebig'}</p>}
    {req.gradeLevel != null && <p>Jahrgangsstufe {req.gradeLevel}</p>}
    {req.requiredSubject && <p>Fach: {req.requiredSubject}</p>}
  </div>;
}

function RequestNotes({ comments }: { comments?: string }) {
  if (!comments) return null;
  return (
    <Popover>
      <PopoverTrigger className="mt-1 inline-flex min-h-10 items-center gap-1 text-left text-xs text-muted-foreground">
        <MessageSquare className="h-3 w-3 shrink-0" /> Hinweise ansehen
      </PopoverTrigger>
      <PopoverContent aria-label="Hinweise zum Bedarf" className="max-h-80 w-96 max-w-[90vw] overflow-y-auto whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
        {comments}
      </PopoverContent>
    </Popover>
  );
}

function RequestMobileCard({ req, handleCancel, handleEndRequest, isArchive, showPriority }: RequestPresentationProps) {
  const dateLabel = req.isOpenEnded && !req.endDate
    ? `ab ${formatDay(req.date)} · ${openEndLabel(req)}`
    : `${formatDay(req.date)}${req.endDate ? ` – ${formatDay(req.endDate)}` : ''}`;
  // The form stores the requested type as qualification too; name it only once.
  const repeatsType = formatQualificationList(req.qualifications) === requestSchoolTypeLabel(req);
  return (
    <article className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-semibold text-foreground">{dateLabel}</p>
          {showPriority && <p className="mt-1 text-xs text-muted-foreground">{requestPriorityLabel(req.priority)}</p>}
          {req.endedAt && <p className="mt-0.5 text-xs text-muted-foreground">Bedarf beendet am {formatDateOnly(req.endedAt)}</p>}
          <RequestLocation req={req} className="mt-1 text-sm font-medium" />
          <p className="mt-1 text-sm text-muted-foreground">Vertretung für: {req.substitutedTeacher || '–'}{req.className && ` · Klasse ${req.className}`}</p>
        </div>
        {statusBadge(req, isArchive)}
      </div>
      <dl className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 text-sm @min-[24rem]/requests:grid-cols-2">
        <div><dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Umfang</dt><dd><RequestPeriod req={req} /></dd></div>
        <div><dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Benötigte Schulart</dt><dd>{requestSchoolTypeLabel(req)}</dd></div>
        {(repeatsType ? req.gradeLevel != null || req.requiredSubject : true) && <div className="@min-[24rem]/requests:col-span-2"><dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{repeatsType ? 'Unterricht' : 'Qualifikation'}</dt><dd><RequestTeachingDetails req={req} hideQualification={repeatsType} /></dd></div>}
      </dl>
      <RequestNotes comments={req.comments} />
      <div className="mt-3">{(req.status === 'UNFILLED' || activeUnfilledDays(req.unfilledDays).length > 0) && <UnfilledReason req={req} />}{req.assignments && <AssignmentSummary assignments={req.assignments} />}</div>
      <div className="mt-4 border-t border-border pt-3">
          <RequestActions req={req} handleCancel={handleCancel} handleEndRequest={handleEndRequest} isArchive={isArchive} />
      </div>
    </article>
  );
}

/** Die eigentliche Tabelle – identisch für aktive Gruppen und das Archiv. */
function RequestsTable({ rows, handleCancel, handleEndRequest, isArchive = false, showPriority = false }: {
  rows: RequestData[];
  handleCancel: (id: string) => void;
  handleEndRequest: (req: RequestData) => void;
  isArchive?: boolean;
  showPriority?: boolean;
}) {
  return (
    <div className="@container/requests min-w-0 space-y-3">
      {/* Die Listenbreite zählt, nicht die Fensterbreite: neben dem Formular
          muss die Kartenansicht auch auf einem Desktop erhalten bleiben. */}
      <div className="space-y-3 @min-[56rem]/requests:hidden">{rows.map(req => <RequestMobileCard key={req.id} req={req} handleCancel={handleCancel} handleEndRequest={handleEndRequest} isArchive={isArchive} showPriority={showPriority} />)}</div>
      <div className="hidden rounded-xl border border-border bg-card @min-[56rem]/requests:block">
        <Table className="table-fixed [&_td]:whitespace-normal [&_td]:[overflow-wrap:anywhere] [&_th]:whitespace-normal">
          <colgroup><col className="w-[11%]" /><col className="w-[15%]" /><col className="w-[15%]" /><col className="w-[16%]" /><col className="w-[20%]" /><col className="w-[23%]" /></colgroup>
          <TableHeader className="bg-muted">
            <TableRow>
              <TableHead className="font-semibold text-foreground">Datum</TableHead>
              <TableHead className="font-semibold text-foreground">Vertretung</TableHead>
              <TableHead className="font-semibold text-foreground">Zeitraum</TableHead>
              <TableHead className="font-semibold text-foreground">Qualifikation</TableHead>
              <TableHead className="font-semibold text-foreground">Status / Zuweisung</TableHead>
              <TableHead className="font-semibold text-foreground">Aktion</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((req) => (
              <TableRow key={req.id} className="group hover:bg-muted/80 transition-colors">
                <TableCell className="font-medium text-foreground">
                  {req.isOpenEnded && !req.endDate ? (
                    // Offener Bedarf: kein Enddatum, der Zusatz macht das deutlich.
                    // Als eigene Zeile statt in Klammern dahinter – sonst wird die
                    // Datumsspalte so breit, dass die Aktion-Spalte aus der Karte fällt.
                    <>
                      ab {formatDay(req.date)}
                      <span className="block text-xs font-normal text-sky-700 dark:text-sky-400">{openEndLabel(req)}</span>
                    </>
                  ) : (
                    <>
                      {formatDay(req.date)}
                      {req.endDate && ` – ${formatDay(req.endDate)}`}
                      {req.endedAt && (
                        <div className="text-xs font-normal text-muted-foreground mt-0.5">
                          Bedarf beendet am {formatDateOnly(req.endedAt)}
                        </div>
                      )}
                    </>
                  )}
                </TableCell>
                <TableCell>
                  <div className="font-medium">{requestSchoolTypeLabel(req, true)}</div>
                  <RequestLocation req={req} className="text-xs font-medium" />
                  <div className="text-xs text-muted-foreground">Für: {req.substitutedTeacher || '-'}{req.className && ` · Klasse ${req.className}`}</div>
                  {showPriority && <div className="mt-1 text-xs text-muted-foreground">{requestPriorityLabel(req.priority)}</div>}
                </TableCell>
                <TableCell>
                  <RequestPeriod req={req} />
                </TableCell>
                <TableCell>
                  <RequestTeachingDetails req={req} />
                  <RequestNotes comments={req.comments} />
                </TableCell>
                <TableCell>
                  <div className="flex flex-col items-start">
                    {statusBadge(req, isArchive)}
                    {(req.status === 'UNFILLED' || activeUnfilledDays(req.unfilledDays).length > 0) && <UnfilledReason req={req} />}
                    {req.assignments && <AssignmentSummary assignments={req.assignments} />}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <RequestActions req={req} handleCancel={handleCancel} handleEndRequest={handleEndRequest} isArchive={isArchive} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export function SchoolRequestsList(props: {
  requests: RequestData[];
  loading: boolean;
  /** Der letzte Abruf ist fehlgeschlagen; eine leere Liste belegt dann keine fehlenden Bedarfe. */
  loadFailed?: boolean;
  handleCancel: (id: string) => void;
  handleEndRequest: (req: RequestData) => void;
  schoolOfficeMessagesEnabled?: boolean;
  onRequestsChanged?: () => void;
  hasSchoolLocations?: boolean;
}) {
  const { schoolOfficeMessagesEnabled = false, onRequestsChanged, hasSchoolLocations = false, ...listProps } = props;
  const messageOptions = useMemo(() => ({ enabled: schoolOfficeMessagesEnabled, onSaved: onRequestsChanged, hasLocations: hasSchoolLocations }), [schoolOfficeMessagesEnabled, onRequestsChanged, hasSchoolLocations]);
  return <SchoolOfficeMessageOptions.Provider value={messageOptions}><SchoolRequestsListContent {...listProps} /></SchoolOfficeMessageOptions.Provider>;
}

function SchoolRequestsListContent({
  requests,
  loading,
  loadFailed = false,
  handleCancel,
  handleEndRequest
}: {
  requests: RequestData[];
  loading: boolean;
  /** Der letzte Abruf ist fehlgeschlagen; eine leere Liste belegt dann keine fehlenden Bedarfe. */
  loadFailed?: boolean;
  handleCancel: (id: string) => void;
  handleEndRequest: (req: RequestData) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [sortOrder, updateSortOrder] = useState<SortOrder>('priority');
  const [isArchiveOpen, setIsArchiveOpen] = useState(false);
  const today = useCurrentDateKey();

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SORT_ORDER_STORAGE_KEY);
      if (saved === 'priority' || saved === 'date') updateSortOrder(saved);
    } catch { /* Ohne Browserspeicher bleibt die Sortierung nutzbar. */ }
  }, []);

  const setSortOrder = (order: SortOrder) => {
    updateSortOrder(order);
    try {
      localStorage.setItem(SORT_ORDER_STORAGE_KEY, order);
    } catch { /* Das Speichern der Auswahl ist optional. */ }
  };

  const categories = useMemo(() => REQUEST_PRIORITY_OPTIONS.map((option, index) => ({
    id: option.value,
    label: `${option.label} (Priorität ${option.rank})`,
    icon: [HeartPulse, CalendarOff, GraduationCap, Building][index],
    color: ['rose', 'slate', 'blue', 'slate'][index],
  })), []);

  // Vergangenes wandert ins Archiv – standardmäßig sieht die Schule nur, was
  // heute läuft oder noch bevorsteht.
  const { current, archived } = useMemo(() => {
    const current: RequestData[] = [];
    const archived: RequestData[] = [];
    for (const req of requests) {
      (isPastRequest(req, today) || isRequestWithoutTeachingDays(req) ? archived : current).push(req);
    }
    archived.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return { current, archived };
  }, [requests, today]);

  const toggleFilter = (id: string) =>
    setStatusFilter(prev => prev.includes(id) ? prev.filter(f => f !== id) : [...prev, id]);

  const filteredCurrent = statusFilter.length === 0
    ? current
    : current.filter(r => statusFilter.includes(r.status) || (statusFilter.includes('UNFILLED') && activeUnfilledDays(r.unfilledDays).length > 0));

  const chronologicalRequests = [...filteredCurrent].sort((a, b) =>
    new Date(a.date).getTime() - new Date(b.date).getTime() || a.startHour - b.startHour
  );

  const requestsByCategory = useMemo(() => {
    const grouped: Record<string, RequestData[]> = {};
    for (const cat of categories) {
      grouped[cat.id] = filteredCurrent.filter(r => requestPriorityCategory(r.priority) === cat.id);
    }
    return grouped;
  }, [filteredCurrent, categories]);

  return (
    <Card className="min-w-0 border border-border bg-card">
      <CardHeader>
        <CardTitle className="text-xl">Laufende & kommende Bedarfe</CardTitle>
          <CardDescription>Frühere Bedarfe und Meldungen ohne Unterrichtstage finden Sie im Archiv.</CardDescription>
        <div className="flex flex-wrap items-center gap-2 pt-2" role="group" aria-label="Bedarfe sortieren">
          <span className="text-sm text-muted-foreground">Sortierung</span>
          {([
            { value: 'priority', label: 'Prio', title: 'Nach Priorität gruppieren' },
            { value: 'date', label: 'Datum', title: 'Nach Einsatzbeginn aufsteigend sortieren' },
          ] as const).map(option => (
            <Button
              key={option.value}
              type="button"
              variant={sortOrder === option.value ? 'default' : 'outline'}
              size="sm"
              className="min-h-10"
              aria-pressed={sortOrder === option.value}
              title={option.title}
              onClick={() => setSortOrder(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
        {current.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2" role="group" aria-label="Nach Status filtern">
            {STATUS_FILTERS.map(f => {
              const isActive = statusFilter.includes(f.id);
              const count = current.filter(r => r.status === f.id || (f.id === 'UNFILLED' && activeUnfilledDays(r.unfilledDays).length > 0)).length;
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => toggleFilter(f.id)}
                  className={`min-h-10 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    isActive ? f.activeClass : 'bg-card text-muted-foreground border-border hover:border-primary/40'
                  }`}
                >
                  {f.label} ({count})
                </button>
              );
            })}
          </div>
        )}
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-center py-12 text-muted-foreground animate-pulse">Bedarfe werden geladen …</div>
        ) : requests.length === 0 && loadFailed ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/30 px-4 py-12 text-center">
            <p className="text-lg font-medium text-foreground">Ihre Bedarfe sind gerade nicht abrufbar.</p>
            <p className="mt-1 text-sm text-muted-foreground">Bereits übermittelte Bedarfe bleiben gespeichert. Bitte melden Sie nichts doppelt, sondern laden Sie die Liste zuerst erneut.</p>
          </div>
        ) : requests.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-muted/30 py-16 text-center text-muted-foreground">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted">
              <Calendar className="h-8 w-8 text-muted-foreground" />
            </div>
            <p className="text-lg font-medium text-muted-foreground">Keine aktiven Bedarfe gefunden.</p>
            <p className="text-sm mt-1">Einen neuen Bedarf melden Sie über „Bedarf melden“.</p>
          </div>
        ) : (
          <div className="space-y-8">
            {filteredCurrent.length === 0 && (
              <p className="text-muted-foreground italic py-4">
                {statusFilter.length > 0
                  ? 'Keine Bedarfe mit dem gewählten Status.'
                  : 'Keine laufenden oder kommenden Bedarfe.'}
              </p>
            )}
            {sortOrder === 'date' ? (
              filteredCurrent.length > 0 && <RequestsTable rows={chronologicalRequests} handleCancel={handleCancel} handleEndRequest={handleEndRequest} showPriority />
            ) : categories.map(category => {
              const categoryRequests = requestsByCategory[category.id] || [];
              if (categoryRequests.length === 0) return null;
              const Icon = category.icon;
              const colorClasses: Record<string, string> = {
                rose: 'text-rose-700 dark:text-rose-400',
                blue: 'text-blue-700 dark:text-blue-400',
                slate: 'text-muted-foreground'
              };
              return (
                <div key={category.id} className="space-y-3">
                  <h3 className={`font-semibold flex items-center gap-2 ${colorClasses[category.color]}`}>
                    <Icon className="w-5 h-5" /> {category.label}
                  </h3>
                  <RequestsTable rows={categoryRequests} handleCancel={handleCancel} handleEndRequest={handleEndRequest} />
                </div>
              );
            })}

            {archived.length > 0 && (
              <div className="pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsArchiveOpen(o => !o)}
                  aria-expanded={isArchiveOpen}
                  className="flex items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md"
                >
                  {isArchiveOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  <Archive className="w-4 h-4" />
                  Archiv ({archived.length} {archived.length === 1 ? 'Bedarf' : 'Bedarfe'})
                </button>
                {isArchiveOpen && (
                  <div className="mt-3">
                    <RequestsTable rows={archived} handleCancel={handleCancel} handleEndRequest={handleEndRequest} isArchive />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
