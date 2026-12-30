import type { AssignmentData } from "@/types/models";
import { toLocalDateInputValue } from "./dateKey";

// Reine Logik für das Einsatzfenster der Schule (ohne "server-only", damit Unit-Tests sie laden können).
// Bei langen Ausfällen mit mehreren Reserven zählt für die Schule zuerst: Wer kommt wann als Nächstes?

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export type TimelineDay = {
  assignment: AssignmentData;
  dateKey: string;
  personKey: string;
  name: string;
};

export type TimelinePerson = {
  personKey: string;
  teacher: AssignmentData["teacher"];
  name: string;
  /** Wochentage der Einsätze in Schulwochen-Reihenfolge, z. B. ["Di", "Do"]. */
  weekdays: string[];
  firstDateKey: string;
  lastDateKey: string;
  days: number;
  nextDateKey: string | null;
};

export type AssignmentTimeline = {
  people: TimelinePerson[];
  past: TimelineDay[];
  upcoming: TimelineDay[];
};

const weekdayOf = (dateKey: string) => new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();

export function isActiveSchoolAssignment(assignment: AssignmentData): boolean {
  return assignment.status !== "REJECTED" && assignment.status !== "CANCELLED";
}

/**
 * Alle aktiven Einsätze einer Anfrage als ein Kalender: Tage nach Datum gemischt über alle Reserven,
 * geteilt in vergangene und heutige/künftige Tage. Reserven nach ihrem nächsten Einsatz sortiert.
 */
export function buildAssignmentTimeline(assignments: AssignmentData[], todayKey: string): AssignmentTimeline {
  const days: TimelineDay[] = assignments.filter(isActiveSchoolAssignment).map((assignment) => ({
    assignment,
    // Berliner Kalendertag: richtig für UTC-Mitternacht und für Altbestände mit lokaler Mitternacht.
    dateKey: toLocalDateInputValue(new Date(assignment.date)),
    personKey: assignment.teacher?.id ?? assignment.teacherId,
    name: assignment.teacher?.name?.trim() || "Unbekannt",
  }));
  days.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.name.localeCompare(b.name, "de") || a.assignment.id.localeCompare(b.assignment.id));

  const byPerson = new Map<string, TimelinePerson & { weekdaySet: Set<number> }>();
  for (const day of days) {
    let person = byPerson.get(day.personKey);
    if (!person) {
      person = {
        personKey: day.personKey, teacher: day.assignment.teacher, name: day.name, weekdays: [],
        firstDateKey: day.dateKey, lastDateKey: day.dateKey, days: 0, nextDateKey: null, weekdaySet: new Set(),
      };
      byPerson.set(day.personKey, person);
    }
    person.days += 1;
    person.lastDateKey = day.dateKey;
    person.weekdaySet.add(weekdayOf(day.dateKey));
    if (person.nextDateKey === null && day.dateKey >= todayKey) person.nextDateKey = day.dateKey;
  }

  const people = [...byPerson.values()].map(({ weekdaySet, ...person }) => ({
    ...person,
    weekdays: WEEKDAY_ORDER.filter((day) => weekdaySet.has(day)).map((day) => WEEKDAYS[day]),
  }));
  // Wer als Nächstes kommt, steht oben; Reserven nur mit vergangenen Tagen danach.
  people.sort((a, b) =>
    (a.nextDateKey === null ? 1 : 0) - (b.nextDateKey === null ? 1 : 0)
    || (a.nextDateKey ?? a.firstDateKey).localeCompare(b.nextDateKey ?? b.firstDateKey)
    || a.name.localeCompare(b.name, "de"));

  return {
    people,
    past: days.filter((day) => day.dateKey < todayKey),
    upcoming: days.filter((day) => day.dateKey >= todayKey),
  };
}

/** "24.11." oder bei Jahreswechsel im Zeitraum "24.11.26". */
export function formatTimelineDate(dateKey: string, withYear = false): string {
  const base = `${dateKey.slice(8, 10)}.${dateKey.slice(5, 7)}.`;
  return withYear ? `${base}${dateKey.slice(2, 4)}` : base;
}

/** Zeitraum einer Reserve, z. B. "24.11.–18.12.", bei nur einem Tag "24.11.". */
export function formatTimelineRange(firstDateKey: string, lastDateKey: string): string {
  if (firstDateKey === lastDateKey) return formatTimelineDate(firstDateKey);
  const withYear = firstDateKey.slice(0, 4) !== lastDateKey.slice(0, 4);
  return `${formatTimelineDate(firstDateKey, withYear)}–${formatTimelineDate(lastDateKey, withYear)}`;
}

export function timelineWeekdayLabel(dateKey: string): string {
  return WEEKDAYS[weekdayOf(dateKey)];
}
