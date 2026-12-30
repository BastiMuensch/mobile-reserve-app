import { BAVARIAN_SCHOOL_VACATIONS } from './schoolCalendar';

// Feiertage werden berechnet; die amtlich festgelegten Schulferien kommen aus
// schoolCalendar.ts, damit Planung und Monatsübersicht dieselben Termine verwenden.
// Mit isDateCoveredByMaintainedFerien() erkennen Aufrufer Tage, für die dort noch
// keine Ferientermine gepflegt sind, und vermeiden stille Falschangaben.
const MAINTAINED_FERIEN_RANGE = {
  earliest: BAVARIAN_SCHOOL_VACATIONS[0][0],
  latest: BAVARIAN_SCHOOL_VACATIONS[BAVARIAN_SCHOOL_VACATIONS.length - 1][1],
};

// Um Zeitzonenprobleme zu vermeiden, formatieren wir Daten immer lokal (nicht über toISOString/UTC).
function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

// Gaußsche Osterformel - berechnet den Ostersonntag (gregorianischer Kalender) für ein Jahr.
function getEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = März, 4 = April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

// Buß- und Bettag: der Mittwoch vor dem 23. November (in Bayern kein gesetzlicher
// Feiertag, aber unterrichtsfrei).
function getBussUndBettag(year: number): Date {
  const nov23 = new Date(year, 10, 23);
  const dayOfWeek = nov23.getDay(); // 0 = Sonntag ... 3 = Mittwoch ... 6 = Samstag
  let daysBack = (dayOfWeek - 3 + 7) % 7;
  if (daysBack === 0) daysBack = 7; // "vor" dem 23. - fällt der 23. selbst auf Mittwoch, gilt die Vorwoche
  return addDays(nov23, -daysBack);
}

// Berechnet alle bayerischen gesetzlichen Feiertage (plus den unterrichtsfreien
// Buß- und Bettag) für ein Kalenderjahr - algorithmisch statt hartkodiert, damit
// die Feiertagslogik unbegrenzt in die Zukunft gilt.
function getBavarianHolidaysForYear(year: number): Set<string> {
  const easterSunday = getEasterSunday(year);

  const dates: Date[] = [
    new Date(year, 0, 1),        // Neujahr
    new Date(year, 0, 6),        // Heilige Drei Könige
    addDays(easterSunday, -2),   // Karfreitag
    addDays(easterSunday, 1),    // Ostermontag
    new Date(year, 4, 1),        // 1. Mai (Tag der Arbeit)
    addDays(easterSunday, 39),   // Christi Himmelfahrt
    addDays(easterSunday, 50),   // Pfingstmontag
    addDays(easterSunday, 60),   // Fronleichnam
    new Date(year, 7, 15),       // Mariä Himmelfahrt
    new Date(year, 9, 3),        // Tag der Deutschen Einheit
    new Date(year, 10, 1),       // Allerheiligen
    new Date(year, 11, 25),      // 1. Weihnachtstag
    new Date(year, 11, 26),      // 2. Weihnachtstag
    getBussUndBettag(year),      // Buß- und Bettag (unterrichtsfrei)
  ];

  return new Set(dates.map(toIsoDate));
}

export function getHolidayStatus(date: Date): "Ferien" | "Feiertag" | "Wochenende" | null {
  const day = date.getDay();
  if (day === 0 || day === 6) return "Wochenende";

  const iso = toIsoDate(date);

  const feiertage = getBavarianHolidaysForYear(date.getFullYear());
  if (feiertage.has(iso)) return "Feiertag";

  return BAVARIAN_SCHOOL_VACATIONS.some(([start, end]) => iso >= start && iso <= end) ? "Ferien" : null;
}

// Prüft, ob ein Datum innerhalb des Zeitraums liegt, für den die Schulferientermine
// (schoolCalendar.ts) tatsächlich gepflegt sind. Feiertage sind davon nicht
// betroffen (die werden unbegrenzt berechnet) - es geht ausschließlich um die
// behördlich festgelegten Ferientermine. Aufrufer (z.B. PDF-Export) sollten bei
// `false` einen sichtbaren Hinweis anzeigen statt stillschweigend "kein Ferientag"
// anzunehmen.
export function isDateCoveredByMaintainedFerien(date: Date): boolean {
  const iso = toIsoDate(date);
  return iso >= MAINTAINED_FERIEN_RANGE.earliest && iso <= MAINTAINED_FERIEN_RANGE.latest;
}
