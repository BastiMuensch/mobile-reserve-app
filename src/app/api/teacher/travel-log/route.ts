import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import {
  TRAVEL_LOG_CONSENT_TEXT,
  TRAVEL_LOG_CONSENT_VERSION,
  sameStartPoint,
  travelLogEnableSchema,
  travelLogStartSchema,
} from "@/lib/travelLog";
import { lockTravelSettings } from "@/lib/travelLogData";

// Freiwilliger Fahrtennachweis: genauer Startpunkt und Entfernungen sind personenbezogen
// je Login und nur für die Reserve selbst sichtbar. Koordinaten werden nie geloggt.

const noStore = { "Cache-Control": "private, no-store" };
const unauthorized = () => NextResponse.json({ error: "Bitte melden Sie sich erneut an." }, { status: 401 });
const notFound = () => NextResponse.json({ error: "Lehrkraftprofil nicht gefunden." }, { status: 404 });

type TeacherAuth = { userId: string; response?: undefined } | { userId?: undefined; response: NextResponse };

async function requireTeacher(): Promise<TeacherAuth> {
  const session = await getSessionUser();
  if (!session || session.role !== "TEACHER") return { response: unauthorized() };
  const profile = await prisma.teacher.findFirst({ where: { userId: session.id }, select: { id: true } });
  if (!profile) return { response: notFound() };
  return { userId: session.id };
}

export async function GET() {
  const auth = await requireTeacher();
  if (auth.response) return auth.response;

  const [settings, distanceCount] = await Promise.all([
    prisma.travelLogSettings.findUnique({ where: { userId: auth.userId } }),
    prisma.travelDistance.count({ where: { userId: auth.userId } }),
  ]);
  return NextResponse.json({
    enabled: Boolean(settings),
    startLat: settings?.startLat ?? null,
    startLng: settings?.startLng ?? null,
    consentedAt: settings?.consentedAt.toISOString() ?? null,
    consentVersion: settings?.consentVersion ?? null,
    currentConsentVersion: TRAVEL_LOG_CONSENT_VERSION,
    consentText: TRAVEL_LOG_CONSENT_TEXT,
    needsReconsent: Boolean(settings) && settings?.consentVersion !== TRAVEL_LOG_CONSENT_VERSION,
    distanceCount,
  }, { headers: noStore });
}

export async function POST(request: Request) {
  const auth = await requireTeacher();
  if (auth.response) return auth.response;

  const parsed = travelLogEnableSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Ungültige Eingaben." }, { status: 400 });
  const { startLat, startLng } = parsed.data;

  const distancesCleared = await prisma.$transaction(async (tx) => {
    const existing = await lockTravelSettings(tx, auth.userId);
    let cleared = 0;
    if (existing && !sameStartPoint(existing, { startLat, startLng })) {
      cleared = (await tx.travelDistance.deleteMany({ where: { userId: auth.userId } })).count;
    }
    const data = {
      startLat,
      startLng,
      consentVersion: TRAVEL_LOG_CONSENT_VERSION,
      consentText: TRAVEL_LOG_CONSENT_TEXT,
      consentedAt: new Date(),
    };
    await tx.travelLogSettings.upsert({ where: { userId: auth.userId }, create: { userId: auth.userId, ...data }, update: data });
    return cleared;
  });
  return NextResponse.json({ success: true, distancesCleared }, { headers: noStore });
}

export async function PATCH(request: Request) {
  const auth = await requireTeacher();
  if (auth.response) return auth.response;

  const parsed = travelLogStartSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Ungültige Eingaben." }, { status: 400 });
  const { startLat, startLng } = parsed.data;

  const result = await prisma.$transaction(async (tx) => {
    const existing = await lockTravelSettings(tx, auth.userId);
    if (!existing) return null;
    if (sameStartPoint(existing, { startLat, startLng })) return { distancesCleared: 0 };
    const cleared = await tx.travelDistance.deleteMany({ where: { userId: auth.userId } });
    await tx.travelLogSettings.update({ where: { userId: auth.userId }, data: { startLat, startLng } });
    return { distancesCleared: cleared.count };
  });
  if (!result) return NextResponse.json({ error: "Der Fahrtennachweis ist nicht aktiviert." }, { status: 409 });
  return NextResponse.json({ success: true, ...result }, { headers: noStore });
}

export async function DELETE() {
  const auth = await requireTeacher();
  if (auth.response) return auth.response;

  // Einstellungen zuerst sperren, dann Entfernungen löschen: eine gleichzeitige Berechnung wartet
  // oder wird danach mitgelöscht, sodass nach dem Widerruf keine Entfernung zurückbleibt.
  await prisma.$transaction(async (tx) => {
    await lockTravelSettings(tx, auth.userId);
    await tx.travelDistance.deleteMany({ where: { userId: auth.userId } });
    await tx.travelLogSettings.deleteMany({ where: { userId: auth.userId } });
  });
  return NextResponse.json({ success: true }, { headers: noStore });
}
