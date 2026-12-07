import { parseDateKeyStrict } from "./dateKey";

// Reine Logik der Fahrtenaufstellung (ohne "server-only", damit Unit-Tests sie laden können).
// Es wird bewusst nichts verrechnet: Strecke zur Stammschule ist nur Information.

type Point = { lat: number; lng: number };

/** Kennung der Start-/Zielkoordinaten; erkennt veraltete geroutete Werte. */
export function routeFingerprint(start: Point, target: Point): string {
  return `${start.lat.toFixed(6)},${start.lng.toFixed(6)}>${target.lat.toFixed(6)},${target.lng.toFixed(6)}`;
}

export type EffectiveKm = { km: number | null; source: "MANUAL" | "ROUTED" | null };

/**
 * Berechnete Meter auf volle Kilometer, abgerundet: Es zählt nur jeder volle Kilometer
 * (wie im LfF-Merkblatt zum Trennungsgeld). Einzige Stelle der Rundungsregel.
 */
export function routedMetersToKm(meters: number): number {
  return Math.floor(meters / 1000);
}

export function effectiveKm(
  row: { manualKm: number | null; routedMeters: number | null; routedFrom: string | null } | null | undefined,
  currentFingerprint: string | null,
): EffectiveKm {
  if (!row) return { km: null, source: null };
  if (row.manualKm !== null && row.manualKm !== undefined) return { km: row.manualKm, source: "MANUAL" };
  if (
    row.routedMeters !== null && row.routedMeters !== undefined &&
    currentFingerprint !== null && row.routedFrom !== null && row.routedFrom === currentFingerprint
  ) {
    return { km: routedMetersToKm(row.routedMeters), source: "ROUTED" };
  }
  return { km: null, source: null };
}

export type TravelPeriod = "day" | "week" | "month";

const WEEKDAYS_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const WEEKDAYS_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const DAY_MS = 24 * 60 * 60 * 1000;

const keyOf = (date: Date) => date.toISOString().slice(0, 10); // reine Kalenderrechnung auf UTC-Mitternacht-Schlüsseln
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
const germanDate = (key: string) => `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)}`;

export function weekdayShort(dateKey: string): string {
  return WEEKDAYS_SHORT[parseDateKeyStrict(dateKey).getUTCDay()];
}

function isoWeek(monday: Date): number {
  const thursday = addDays(monday, 3);
  const jan1 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  return Math.floor((thursday.getTime() - jan1.getTime()) / DAY_MS / 7) + 1;
}

/** Zeitraum zu Tag, ISO-Woche (Mo–So) oder Kalendermonat; null bei ungültiger Eingabe. */
export function travelPeriodRange(period: string, dateKey: string): { from: string; to: string; label: string } | null {
  if (period !== "day" && period !== "week" && period !== "month") return null;
  let date: Date;
  try {
    date = parseDateKeyStrict(dateKey);
  } catch {
    return null;
  }
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;

  if (period === "day") {
    return { from: dateKey, to: dateKey, label: `${WEEKDAYS_LONG[date.getUTCDay()]}, ${date.getUTCDate()}. ${MONTHS[date.getUTCMonth()]} ${year}` };
  }
  if (period === "week") {
    const offset = (date.getUTCDay() + 6) % 7;
    const monday = addDays(date, -offset);
    const sunday = addDays(monday, 6);
    const from = keyOf(monday);
    const to = keyOf(sunday);
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    const start = sameYear ? `${from.slice(8, 10)}.${from.slice(5, 7)}.` : germanDate(from);
    return { from, to, label: `KW ${isoWeek(monday)}: ${start}–${germanDate(to)}` };
  }
  const month = date.getUTCMonth();
  return {
    from: keyOf(new Date(Date.UTC(year, month, 1))),
    to: keyOf(new Date(Date.UTC(year, month + 1, 0))),
    label: `${MONTHS[month]} ${year}`,
  };
}

export type TravelAssignmentInput = {
  dateKey: string;
  siteKey: string;
  siteName: string;
  siteAddress: string;
  isStammschuleSite: boolean;
  stammschuleSiteKey: string;
};

export type TravelRow = {
  dateKey: string;
  weekday: string;
  siteName: string;
  siteAddress: string;
  kmOneWay: number | null;
  kmRoundTrip: number | null;
  kmSource: "MANUAL" | "ROUTED" | null;
  stammschuleKmOneWay: number | null;
  hints: string[];
};

export type TravelTotals = { tripDays: number; rows: number; kmRoundTripSum: number; rowsWithoutKm: number };

export function buildTravelRows(input: {
  assignments: TravelAssignmentInput[];
  kmBySite: Record<string, EffectiveKm | undefined>;
  todayKey: string;
  from: string;
  to: string;
}): { rows: TravelRow[]; totals: TravelTotals } {
  const last = input.to < input.todayKey ? input.to : input.todayKey;
  const unique = new Map<string, TravelAssignmentInput>();
  for (const item of input.assignments) {
    if (item.dateKey < input.from || item.dateKey > last) continue;
    const key = `${item.dateKey}|${item.siteKey}`;
    if (!unique.has(key)) unique.set(key, item);
  }
  const sitesPerDay = new Map<string, number>();
  for (const item of unique.values()) sitesPerDay.set(item.dateKey, (sitesPerDay.get(item.dateKey) ?? 0) + 1);

  const sorted = [...unique.values()].sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey) || a.siteName.localeCompare(b.siteName, "de") || a.siteKey.localeCompare(b.siteKey));

  const rows: TravelRow[] = sorted.map((item) => {
    const own = input.kmBySite[item.siteKey];
    const kmOneWay = own?.km ?? null;
    const kmSource = kmOneWay === null ? null : own?.source ?? null;
    const stammschuleKmOneWay = input.kmBySite[item.stammschuleSiteKey]?.km ?? null;
    const hints: string[] = [];
    if (item.isStammschuleSite) hints.push("Stammschule");
    if (kmOneWay === null) hints.push("km fehlt");
    else if (kmSource === "MANUAL") hints.push("km eingetragen");
    else if (kmSource === "ROUTED") hints.push("km berechnet");
    if ((sitesPerDay.get(item.dateKey) ?? 0) > 1) hints.push("mehrere Einsatzorte am Tag");
    return {
      dateKey: item.dateKey,
      weekday: weekdayShort(item.dateKey),
      siteName: item.siteName,
      siteAddress: item.siteAddress,
      kmOneWay,
      kmRoundTrip: kmOneWay === null ? null : kmOneWay * 2,
      kmSource,
      stammschuleKmOneWay,
      hints,
    };
  });

  return {
    rows,
    totals: {
      tripDays: new Set(rows.map((row) => row.dateKey)).size,
      rows: rows.length,
      kmRoundTripSum: rows.reduce((sum, row) => sum + (row.kmRoundTrip ?? 0), 0),
      rowsWithoutKm: rows.filter((row) => row.kmOneWay === null).length,
    },
  };
}
