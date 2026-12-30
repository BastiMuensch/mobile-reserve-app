export const APP_TITLE = 'MobileReserve.digital';

const PAGE_TITLES: Record<string, string> = {
  '/schulamt': 'Übersicht',
  '/schulamt/tagesliste': 'SVS-Tagesliste',
  '/schulamt/idealbesetzung': 'Besetzungsvorschläge',
  '/schulamt/reserven': 'Mobile Reserven',
  '/schulamt/schulen': 'Schulen',
  '/schulamt/statistiken': 'Stunden & Statistik',
  '/schulamt/monatsmeldung': 'Monatsmeldung',
  '/schulamt/dokumentation': 'Dokumentation',
  '/schulamt/einstellungen': 'Einstellungen',
  '/schule/reserven': 'Unsere Mobilen Reserven',
  '/schule/profil': 'Schulprofil',
  '/lehrkraft/profil': 'Mein Profil',
  '/konto/passwort': 'Passwort & Geräte',
  '/register/teacher': 'Registrierung',
  '/reset': 'Neues Passwort',
};

/** The start page shows a different view per role, so its title depends on it. */
export function pageTitle(pathname: string, role?: string): string | null {
  const title = pathname === '/'
    ? role === 'SCHOOL' ? 'Bedarfe & Vertretungen' : role === 'TEACHER' ? 'Mein Einsatzplan' : role ? null : 'Anmeldung'
    : PAGE_TITLES[pathname];
  return title ? `${title} – ${APP_TITLE}` : null;
}
