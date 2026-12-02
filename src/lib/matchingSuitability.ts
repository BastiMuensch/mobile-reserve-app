/** Structured teaching requirements take precedence over historic free-text labels. */
export type TeachingRequirements = {
  requestedSchoolType?: string | null;
  /** Only with requestedSchoolType FACHLEHRKRAFT; null means "beliebige Fachrichtung". */
  requestedSpecialistField?: string | null;
  gradeLevel?: number | null;
  requiredSubject?: string | null;
  schoolType?: string | null;
  qualifications?: string | null;
};

export type TeachingProfile = {
  qualificationType?: string | null;
  qualifications?: string | null;
  canTeachSports?: boolean | null;
  specialistFields?: string[] | null;
};

export type MatchSuitability = {
  level: 'MATCH' | 'REVIEW' | 'MISMATCH';
  reasons: string[];
  /** Fachlehrkraft-Bedarf: EXACT = passende Fachrichtung, OTHER = Fachlehrkraft anderer/unbekannter Fachrichtung. */
  specialist?: 'EXACT' | 'OTHER';
};

const FACHLEHRKRAFT = 'FACHLEHRKRAFT';
export const isSpecialistRequest = (request: Pick<TeachingRequirements, 'requestedSchoolType'>): boolean =>
  request.requestedSchoolType === FACHLEHRKRAFT;

export function qualificationTokens(value?: string | null): string[] {
  return (value ?? '').split(/[,;\n]/).map(token => token.normalize('NFKC').trim().toLocaleLowerCase('de-DE')).filter(Boolean);
}

const GS = new Set(['gs', 'grundschule', 'grundschullehrkraft', 'grundschullehrer']);
const MS = new Set(['ms', 'mittelschule', 'mittelschullehrkraft', 'mittelschullehrer']);
const SCHOOL_LABELS = new Set([...GS, ...MS, 'alles']);

export function requestedTeachingSchoolType(request: TeachingRequirements): 'GRUNDSCHULE' | 'MITTELSCHULE' | null {
  if (request.requestedSchoolType === 'GRUNDSCHULE' || request.requestedSchoolType === 'MITTELSCHULE') return request.requestedSchoolType;
  // A Fachlehrkraft need is not a GS/MS need, whatever the Jahrgangsstufe.
  if (isSpecialistRequest(request)) return null;
  const labels = qualificationTokens(request.qualifications);
  const gs = labels.some(label => GS.has(label));
  const ms = labels.some(label => MS.has(label));
  if (gs !== ms) return gs ? 'GRUNDSCHULE' : 'MITTELSCHULE';
  if (request.gradeLevel) return request.gradeLevel <= 4 ? 'GRUNDSCHULE' : 'MITTELSCHULE';
  if (request.schoolType === 'GRUNDSCHULE' || request.schoolType === 'MITTELSCHULE') return request.schoolType;
  return null;
}

/** Actual GS/MS qualification, independent of a reserve's preferred school type. */
export function matchesTeachingSchoolType(teacher: TeachingProfile, request: TeachingRequirements): boolean {
  const schoolType = requestedTeachingSchoolType(request);
  return (schoolType === 'GRUNDSCHULE' && teacher.qualificationType === 'TEACHER_GS')
    || (schoolType === 'MITTELSCHULE' && teacher.qualificationType === 'TEACHER_MS');
}

function subjectKey(value: string): string {
  const key = value.normalize('NFKC').trim().toLocaleLowerCase('de-DE');
  return ({ mathe: 'mathematik', sport: 'sport', sportunterricht: 'sport', 'engl.': 'englisch' } as Record<string, string>)[key] ?? key;
}

/** Display form of a normalized subject key: "deutsch" → "Deutsch", "heimat- und sachunterricht" → "Heimat- und Sachunterricht". */
export function subjectLabel(key: string): string {
  return key.replace(/(^|[\s/(-])(\p{L})/gu, (match, prefix: string, letter: string, offset: number) =>
    // Keep short connecting words lowercase except at the very beginning.
    offset > 0 && /^(und|oder|für|mit)\b/u.test(key.slice(offset + prefix.length)) ? match : prefix + letter.toLocaleUpperCase('de-DE'));
}

/** Reserves without a current qualification category (never selected or the old
 * generic "Lehrkraft" value) are provisionally suitable for every deployment
 * until they complete their profile. */
export function lacksQualificationType(type?: string | null): boolean {
  return !type || type === 'TEACHER';
}
export const PROVISIONAL_QUALIFICATION_REASON = 'Qualifikationsstatus fehlt – vorläufig für alle Einsätze passend';

export type MatchingOptions = { generalMatchingEnabled?: boolean; specialistRequestsEnabled?: boolean };

/** Fachliche Ausweichbesetzungen im Sammelvorschlag behalten die Prüfung für ausdrücklich angefragten Sport. */
export function canUseDistanceFallback(teacher: TeachingProfile, request: TeachingRequirements, options: MatchingOptions): boolean {
  if (!options.generalMatchingEnabled) return false;
  const isSport = (label: string) => subjectKey(label) === 'sport';
  return !qualificationTokens(request.requiredSubject).some(isSport)
    || (teacher.canTeachSports ?? qualificationTokens(teacher.qualifications).some(isSport));
}

/** Unknown information is reviewable, never represented as a proven qualification. */
export function teachingSuitability(teacher: TeachingProfile, originalRequest: TeachingRequirements, options: MatchingOptions = {}): MatchSuitability {
  const request = options.generalMatchingEnabled && !options.specialistRequestsEnabled && isSpecialistRequest(originalRequest)
    ? { ...originalRequest, requestedSchoolType: null, requestedSpecialistField: null, qualifications: null }
    : originalRequest;
  const reasons: string[] = [];
  let level: MatchSuitability['level'] = 'MATCH';
  const review = (reason: string) => { if (level !== 'MISMATCH') level = 'REVIEW'; reasons.push(reason); };
  const mismatch = (reason: string) => { level = 'MISMATCH'; reasons.push(reason); };
  const schoolType = requestedTeachingSchoolType(request);
  const labels = qualificationTokens(teacher.qualifications);
  const subjects = [...new Set([
    ...qualificationTokens(request.requiredSubject),
    // The free-text label of a Fachlehrkraft need ("Fachlehrkraft E/G") is no subject.
    ...(isSpecialistRequest(request) ? [] : qualificationTokens(request.qualifications).filter(label => !SCHOOL_LABELS.has(label))),
  ].map(subjectKey))].filter(subject => !options.generalMatchingEnabled || (subject === 'sport' && qualificationTokens(request.requiredSubject).map(subjectKey).includes('sport')));
  const explicitRequirements = Boolean(request.requestedSchoolType || request.gradeLevel || request.requiredSubject);
  const type = teacher.qualificationType;
  const provisional = lacksQualificationType(type);
  const legacyBroad = provisional || (!explicitRequirements && labels.includes('alles') && !type);
  const subjectLabels = new Set(labels.map(subjectKey));
  let specialist: MatchSuitability['specialist'];

  if (isSpecialistRequest(request)) {
    const field = request.requestedSpecialistField?.trim() || null;
    const fields = teacher.specialistFields ?? [];
    const need = field ? `Fachlehrkraft ${field}` : 'Fachlehrkraft';
    if (provisional) {
      reasons.push(PROVISIONAL_QUALIFICATION_REASON);
    } else if (type === 'SPECIALIST') {
      if (!field) { specialist = 'EXACT'; reasons.push('Fachlehrkraft passt'); }
      else if (fields.includes(field)) { specialist = 'EXACT'; reasons.push(`${need} passt`); }
      else {
        specialist = 'OTHER';
        review(fields.length === 0 ? `${need} gesucht – Fachrichtung nicht hinterlegt` : `Ausweichbesetzung: Fachlehrkraft ${fields.join(', ')} statt ${field}`);
      }
    } else if (type === 'TEACHER_GS' || type === 'TEACHER_MS') {
      review(`Ausweichbesetzung: Lehrkraft – ${type === 'TEACHER_GS' ? 'GS' : 'MS'} statt ${need}`);
    } else {
      review(`Ausweichbesetzung: Unterstützungskraft statt ${need}`);
    }
  } else if (provisional) {
    reasons.push(PROVISIONAL_QUALIFICATION_REASON);
  } else if (type === 'SUPPORT' || type === 'STUDENT') {
    review('Einsatz einer Unterstützungskraft muss fachlich geprüft werden');
  } else if (type === 'SPECIALIST') {
    if (subjects.length === 0) review('Fachlehrkraft: Für Klassenvertretung ist eine fachliche Prüfung erforderlich');
    else reasons.push('Fachlehrkraft für Fachbedarf');
  } else if (schoolType) {
    const expected = schoolType === 'GRUNDSCHULE' ? 'TEACHER_GS' : 'TEACHER_MS';
    const label = schoolType === 'GRUNDSCHULE' ? 'GS' : 'MS';
    if (type === 'TEACHER_GS' || type === 'TEACHER_MS') {
      if (type === expected) reasons.push(`${label}-Lehrkraft passt`);
      else if (options.generalMatchingEnabled) reasons.push(`${label}-Bedarf: Schulart der Lehrkraft weicht ab`);
      else mismatch(`${label}-Bedarf: Schulart der Lehrkraft weicht ab`);
    } else if (labels.some(value => (schoolType === 'GRUNDSCHULE' ? GS : MS).has(value))) {
      reasons.push(`${label} in Qualifikationen hinterlegt`);
    } else if (legacyBroad) {
      reasons.push('Bisherige breite Qualifikationsangabe');
    } else {
      review(`${label}-Eignung noch nicht eindeutig hinterlegt`);
    }
  } else if (!options.generalMatchingEnabled && (explicitRequirements || request.schoolType === 'GS_MS')) {
    review('Benötigte Schulart noch nicht eindeutig angegeben');
  }

  if (request.gradeLevel) {
    reasons.push(`Jahrgangsstufe ${request.gradeLevel}${request.gradeLevel <= 2 ? ' · GS-Anfangsunterricht' : ''}`);
  }
  for (const subject of subjects) {
    if (subject === 'sport' && teacher.canTeachSports === false) {
      mismatch('Sport laut Lehrkraftprofil nicht möglich');
    } else if (subjectLabels.has(subject) || (subject === 'sport' && teacher.canTeachSports === true)) {
      reasons.push(`Fach ${subjectLabel(subject)} passt`);
    } else if (!legacyBroad) {
      review(`Fach ${subjectLabel(subject)}: passende Qualifikation nicht hinterlegt`);
    }
  }
  return specialist ? { level, reasons, specialist } : { level, reasons };
}

export const suitabilityOrder = (suitability?: MatchSuitability): number =>
  suitability?.level === 'MISMATCH' ? 2 : suitability?.level === 'REVIEW' ? 1 : 0;

export class SuitabilityConfirmationRequired extends Error {
  constructor(readonly suitability: MatchSuitability) {
    super(`Fachliche Ausweichbesetzung bitte ausdrücklich bestätigen: ${suitability.reasons.join(' · ')}.`);
    this.name = 'SuitabilityConfirmationRequired';
  }
}

export function requireTeachingSuitability(teacher: TeachingProfile, request: TeachingRequirements, allowOverride = false, options: MatchingOptions = {}): MatchSuitability {
  const suitability = teachingSuitability(teacher, request, options);
  if (suitability.level !== 'MATCH' && !allowOverride) throw new SuitabilityConfirmationRequired(suitability);
  return suitability;
}
