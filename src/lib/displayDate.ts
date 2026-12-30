type DisplayTimeZone = 'Europe/Berlin' | 'UTC';

/** Einsatztag in der Oberfläche: „Di., 12.01.2027“. PDF, Excel und Mails haben eigene Formate. */
export function formatDay(value: Date | string, timeZone: DisplayTimeZone = 'Europe/Berlin'): string {
  return new Date(value).toLocaleDateString('de-DE', { timeZone, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Zeitpunkt eines Vorgangs ohne Wochentag: „12.01.2027“. */
export function formatDateOnly(value: Date | string, timeZone: DisplayTimeZone = 'Europe/Berlin'): string {
  return new Date(value).toLocaleDateString('de-DE', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
}
