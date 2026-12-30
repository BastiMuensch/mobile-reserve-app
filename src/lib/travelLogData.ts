import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { toLocalDateInputValue } from "@/lib/dateKey";
import { deploymentCoordinates, deploymentSchool, deploymentSchoolName, type SchoolLocationData } from "@/lib/schoolLocations";
import { effectiveKm, routeFingerprint, type EffectiveKm } from "@/lib/travelLogReport";
import { sameStartPoint, travelSiteKey } from "@/lib/travelLog";
import { routeDistance, routingBaseUrl } from "@/lib/routing";

// Gemeinsame Datenbasis der Fahrtennachweis-Routen. Alles wird ausschließlich für die
// angemeldete Reserve geladen; Koordinaten und Entfernungen werden nie geloggt.

export const travelNoStore = { "Cache-Control": "private, no-store" };

export function travelError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: travelNoStore });
}

/**
 * Sperrt die Einstellungszeile der Reserve bis zum Ende der Transaktion. Jeder Schreibzugriff auf
 * Startpunkt oder Entfernungen nimmt diese Sperre zuerst, damit Widerruf und Startpunktwechsel nie
 * mit einer gleichzeitigen Berechnung oder Eingabe verzahnt werden (keine Restdaten nach Widerruf).
 */
export async function lockTravelSettings(tx: Prisma.TransactionClient, userId: string): Promise<{ startLat: number; startLng: number } | null> {
  const rows = await tx.$queryRaw<Array<{ startLat: number; startLng: number }>>`
    SELECT "startLat", "startLng" FROM "TravelLogSettings" WHERE "userId" = ${userId} FOR UPDATE`;
  return rows[0] ?? null;
}

type Auth = { userId: string; response?: undefined } | { userId?: undefined; response: NextResponse };

/** TEACHER-Sitzung, mindestens eine Lehrkraftzeile und aktivierter Fahrtennachweis. */
export async function requireTravelLogUser(): Promise<Auth> {
  const session = await getSessionUser();
  if (!session || session.role !== "TEACHER") return { response: NextResponse.json({ error: "Bitte melden Sie sich erneut an." }, { status: 401, headers: travelNoStore }) };
  const profile = await prisma.teacher.findFirst({ where: { userId: session.id }, select: { id: true } });
  if (!profile) return { response: travelError("Lehrkraftprofil nicht gefunden.", 404) };
  const settings = await prisma.travelLogSettings.findUnique({ where: { userId: session.id }, select: { userId: true } });
  if (!settings) return { response: travelError("Der Fahrtennachweis ist nicht aktiviert.", 409) };
  return { userId: session.id };
}

export type TravelSite = {
  siteKey: string;
  schoolId: string;
  locationId: string | null;
  name: string;
  address: string;
  isStammschule: boolean;
  coordinatesAvailable: boolean;
  km: number | null;
  source: "MANUAL" | "ROUTED" | null;
  manualKm: number | null;
  manualNote: string | null;
  manualAt: string | null;
  routedKm: number | null;
  /** Routing-Dienst hat für die aktuellen Koordinaten keine Strecke gefunden. */
  routeUnavailable: boolean;
  lastUsedDateKey: string | null;
  pastTripDays: number;
};

export type TravelAssignmentRow = {
  dateKey: string;
  siteKey: string;
  siteName: string;
  siteAddress: string;
  stammschuleSiteKey: string;
};

export type TravelTeacherRow = { name: string; address: string; schoolYear: string; stammschuleSiteKey: string };

/** Einsatzort, für den noch keine Berechnung zu den aktuellen Koordinaten vorliegt. Nur serverintern. */
export type PendingRoute = {
  siteKey: string; schoolId: string; locationId: string | null;
  fingerprint: string; target: { lat: number; lng: number };
};

export type TravelContext = {
  todayKey: string;
  start: { lat: number; lng: number }; // nur serverintern, nie an den Client
  pendingRoutes: PendingRoute[];
  teachers: TravelTeacherRow[]; // neueste Schuljahreszeile zuerst
  sites: TravelSite[];
  assignments: TravelAssignmentRow[];
  kmBySite: Record<string, EffectiveKm>;
};

type SiteDraft = {
  schoolId: string; locationId: string | null; name: string; address: string;
  lat: number | null; lng: number | null; isStammschule: boolean;
  dates: Set<string>;
};

export async function loadTravelContext(userId: string, now: Date = new Date()): Promise<TravelContext> {
  const todayKey = toLocalDateInputValue(now);
  const [settings, teacherRows, assignments, distances] = await Promise.all([
    prisma.travelLogSettings.findUniqueOrThrow({ where: { userId }, select: { startLat: true, startLng: true } }),
    prisma.teacher.findMany({
      where: { userId },
      orderBy: { schoolYear: "desc" },
      select: { name: true, address: true, schoolYear: true, stammschule: { select: { id: true, name: true, address: true, latitude: true, longitude: true } } },
    }),
    prisma.assignment.findMany({
      where: { teacher: { userId }, status: { in: ["ACCEPTED", "PENDING"] } },
      select: {
        date: true,
        teacher: { select: { stammschuleId: true } },
        request: {
          select: {
            schoolId: true,
            locationId: true,
            school: { select: { id: true, name: true, address: true, latitude: true, longitude: true } },
            location: true,
          },
        },
      },
    }),
    prisma.travelDistance.findMany({ where: { userId } }),
  ]);

  const drafts = new Map<string, SiteDraft>();
  const stammschuleKeys = new Set<string>();
  for (const teacher of teacherRows) {
    const school = teacher.stammschule;
    const key = travelSiteKey(school.id, null);
    stammschuleKeys.add(key);
    if (!drafts.has(key)) {
      drafts.set(key, { schoolId: school.id, locationId: null, name: school.name, address: school.address, lat: school.latitude, lng: school.longitude, isStammschule: true, dates: new Set() });
    }
  }

  const assignmentRows: TravelAssignmentRow[] = [];
  for (const assignment of assignments) {
    const { request } = assignment;
    const key = travelSiteKey(request.schoolId, request.locationId);
    // Berliner Kalendertag: richtig für kanonische UTC-Mitternacht und für Altbestände
    // mit lokaler Mitternacht, die toISOString() auf den Vortag verschieben würde.
    const dateKey = toLocalDateInputValue(assignment.date);
    const location = request.location as SchoolLocationData | null;
    const destination = deploymentSchool(request.school, location);
    let draft = drafts.get(key);
    if (!draft) {
      const coordinates = deploymentCoordinates(request.school, { locationId: request.locationId, location });
      draft = {
        schoolId: request.schoolId, locationId: request.locationId,
        name: deploymentSchoolName({ school: request.school, location }), address: destination.address,
        lat: coordinates.latitude, lng: coordinates.longitude, isStammschule: false, dates: new Set(),
      };
      drafts.set(key, draft);
    }
    draft.dates.add(dateKey);
    assignmentRows.push({
      dateKey, siteKey: key, siteName: draft.name, siteAddress: draft.address,
      stammschuleSiteKey: travelSiteKey(assignment.teacher.stammschuleId, null),
    });
  }

  const distanceByKey = new Map(distances.map((row) => [row.siteKey, row]));
  const kmBySite: Record<string, EffectiveKm> = {};
  const pendingRoutes: PendingRoute[] = [];
  const sites: TravelSite[] = [...drafts.entries()].map(([siteKey, draft]) => {
    const hasCoordinates = draft.lat !== null && draft.lng !== null;
    const fingerprint = hasCoordinates
      ? routeFingerprint({ lat: settings.startLat, lng: settings.startLng }, { lat: draft.lat as number, lng: draft.lng as number })
      : null;
    const row = distanceByKey.get(siteKey) ?? null;
    const effective = effectiveKm(row, fingerprint);
    kmBySite[siteKey] = effective;
    const routed = row ? effectiveKm({ manualKm: null, routedMeters: row.routedMeters, routedFrom: row.routedFrom }, fingerprint) : null;
    if (fingerprint !== null && row?.routedFrom !== fingerprint) {
      pendingRoutes.push({ siteKey, schoolId: draft.schoolId, locationId: draft.locationId, fingerprint, target: { lat: draft.lat as number, lng: draft.lng as number } });
    }
    const dates = [...draft.dates].sort();
    return {
      siteKey,
      schoolId: draft.schoolId,
      locationId: draft.locationId,
      name: draft.name,
      address: draft.address,
      isStammschule: draft.isStammschule,
      coordinatesAvailable: hasCoordinates,
      km: effective.km,
      source: effective.source,
      manualKm: row?.manualKm ?? null,
      manualNote: row?.manualNote ?? null,
      manualAt: row?.manualAt?.toISOString() ?? null,
      routedKm: routed?.km ?? null,
      routeUnavailable: fingerprint !== null && row?.routedFrom === fingerprint && row.routedMeters === null,
      lastUsedDateKey: dates.length ? dates[dates.length - 1] : null,
      pastTripDays: dates.filter((date) => date <= todayKey).length,
    };
  });

  sites.sort((a, b) =>
    Number(b.isStammschule) - Number(a.isStammschule)
    || (b.lastUsedDateKey ?? "").localeCompare(a.lastUsedDateKey ?? "")
    || a.name.localeCompare(b.name, "de"));

  return {
    todayKey,
    start: { lat: settings.startLat, lng: settings.startLng },
    pendingRoutes,
    teachers: teacherRows.map((teacher) => ({
      name: teacher.name, address: teacher.address, schoolYear: teacher.schoolYear,
      stammschuleSiteKey: travelSiteKey(teacher.stammschule.id, null),
    })),
    sites,
    assignments: assignmentRows,
    kmBySite,
  };
}

export type RoutingState = "off" | "ok" | "unavailable";

const ROUTING_BUDGET_MS = 8000;
const MAX_ROUTES_PER_LOAD = 12;

/**
 * Lädt die Fahrtendaten und berechnet fehlende oder veraltete Strecken über den installationseigenen
 * Routing-Dienst. Ist er nicht eingerichtet oder nicht erreichbar, bleibt alles wie ohne Routing;
 * beim nächsten Laden wird es erneut versucht. Findet er keine Strecke, wird das zu diesen
 * Koordinaten vermerkt und nicht wiederholt.
 */
export async function loadTravelContextWithRouting(userId: string, now: Date = new Date()): Promise<{ context: TravelContext; routing: RoutingState }> {
  const context = await loadTravelContext(userId, now);
  if (!routingBaseUrl()) return { context, routing: "off" };
  if (context.pendingRoutes.length === 0) return { context, routing: "ok" };

  const deadline = Date.now() + ROUTING_BUDGET_MS;
  let changed = false;
  let routing: RoutingState = "ok";
  for (const pending of context.pendingRoutes.slice(0, MAX_ROUTES_PER_LOAD)) {
    if (Date.now() > deadline) break;
    const result = await routeDistance(context.start, pending.target);
    if (result.status === "unavailable") {
      routing = "unavailable";
      break;
    }
    const routed = { routedMeters: result.status === "ok" ? result.meters : null, routedFrom: pending.fingerprint, routedAt: new Date() };
    const written = await prisma.$transaction(async (tx) => {
      const settings = await lockTravelSettings(tx, userId);
      if (!settings || !sameStartPoint(settings, { startLat: context.start.lat, startLng: context.start.lng })) return false;
      await tx.travelDistance.upsert({
        where: { userId_siteKey: { userId, siteKey: pending.siteKey } },
        create: { userId, schoolId: pending.schoolId, locationId: pending.locationId, siteKey: pending.siteKey, ...routed },
        update: routed,
      });
      return true;
    });
    if (!written) break; // Widerruf oder neuer Startpunkt während der Berechnung
    changed = true;
  }
  return { context: changed ? await loadTravelContext(userId, now) : context, routing };
}
