/** Einzige Fundstelle des Textes, damit Empfängern ohne Zugriff darauf der Hinweis erspart bleibt. */
export const EMAIL_NOT_CONFIGURED_WARNING = 'Der E-Mail-Versand ist für dieses Schulamt nicht eingerichtet.';

const OFFICE_OUTBOX_HINT = ' Bitte den E-Mail-Ausgang prüfen.';

/** Fasst Hinweise für eine Meldung zusammen; jeder Satz erscheint nur einmal. */
export function joinNotificationWarnings(...warnings: (string | readonly string[] | null | undefined)[]): string | undefined {
  const unique = [...new Set(warnings.flat().filter((warning): warning is string => Boolean(warning)))];
  return unique.length > 0 ? unique.join(' ') : undefined;
}

/** Reserven können den Mailversand weder einrichten noch den Ausgang öffnen. */
export function reserveNotificationWarnings(warnings: readonly string[] | null | undefined): string | undefined {
  return joinNotificationWarnings((warnings ?? [])
    .filter(warning => warning !== EMAIL_NOT_CONFIGURED_WARNING)
    .map(warning => warning.replace(OFFICE_OUTBOX_HINT, '')));
}
