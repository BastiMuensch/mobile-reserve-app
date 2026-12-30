const REQUEST_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Offen', PARTIALLY_FILLED: 'Teilweise besetzt', FILLED: 'Besetzt',
  UNFILLED: 'Keine Reserve', ENDED: 'Beendet', CANCELLED: 'Storniert',
};
const ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Bestätigung offen', ACCEPTED: 'Bestätigt', REJECTED: 'Storniert', CANCELLED: 'Storniert',
};

/** Deutsche Statusnamen für Exporte; unbekannte Werte bleiben sichtbar. */
export function requestStatusLabel(status: string): string {
  return REQUEST_STATUS_LABELS[status] ?? status;
}

export function assignmentStatusLabel(status: string, requestStatus: string): string {
  return requestStatus === 'CANCELLED' ? 'Anforderung storniert' : ASSIGNMENT_STATUS_LABELS[status] ?? status;
}
