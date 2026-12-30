export const OFFLINE_MESSAGE = 'Keine Verbindung zum Server. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.';

/**
 * Text für eine fehlgeschlagene Anfrage. Der Browser meldet Verbindungsfehler als
 * TypeError („Failed to fetch“) und unlesbare Antworten als SyntaxError; beides ist
 * englisch und hilft niemandem weiter. Eigene Fehlertexte bleiben unverändert.
 */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof TypeError) return OFFLINE_MESSAGE;
  if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'Die Anfrage dauert zu lange. Bitte prüfen Sie die Verbindung und versuchen Sie es erneut.';
  if (error instanceof SyntaxError || error instanceof DOMException) return fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}
