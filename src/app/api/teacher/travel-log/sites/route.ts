import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { loadTravelContext, loadTravelContextWithRouting, lockTravelSettings, requireTravelLogUser, travelError, travelNoStore } from "@/lib/travelLogData";
import { travelSiteKey } from "@/lib/travelLog";

// Einsatzorte der Reserve mit Entfernungen. Nur eigene Orte (Stammschulen und eigene Zuweisungen).

const putSchema = z.object({
  schoolId: z.string().min(1).max(100),
  locationId: z.string().min(1).max(100).nullable(),
  km: z.number().int("Bitte geben Sie volle Kilometer an.").min(0, "Die Strecke muss zwischen 0 und 500 km liegen.").max(500, "Die Strecke muss zwischen 0 und 500 km liegen.").nullable(),
  note: z.string().trim().max(200, "Die Notiz darf höchstens 200 Zeichen lang sein.").optional(),
}).strict();

export async function GET() {
  const auth = await requireTravelLogUser();
  if (auth.response) return auth.response;
  const { context, routing } = await loadTravelContextWithRouting(auth.userId);
  return NextResponse.json({ todayKey: context.todayKey, routing, sites: context.sites }, { headers: travelNoStore });
}

export async function PUT(request: Request) {
  const auth = await requireTravelLogUser();
  if (auth.response) return auth.response;

  const parsed = putSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return travelError(parsed.error.issues[0]?.message || "Ungültige Eingaben.", 400);
  const { schoolId, locationId, km, note } = parsed.data;

  const siteKey = travelSiteKey(schoolId, locationId);
  const before = await loadTravelContext(auth.userId);
  if (!before.sites.some((site) => site.siteKey === siteKey)) return travelError("Einsatzort nicht gefunden.", 404);

  const saved = await prisma.$transaction(async (tx) => {
    if (!(await lockTravelSettings(tx, auth.userId))) return false;
    const existing = await tx.travelDistance.findUnique({ where: { userId_siteKey: { userId: auth.userId, siteKey } } });
    if (km === null) {
      if (existing) {
        if (existing.routedFrom === null) {
          await tx.travelDistance.delete({ where: { id: existing.id } });
        } else {
          await tx.travelDistance.update({ where: { id: existing.id }, data: { manualKm: null, manualNote: null, manualAt: null } });
        }
      }
    } else {
      const data = { manualKm: km, manualNote: note ? note : null, manualAt: new Date() };
      await tx.travelDistance.upsert({
        where: { userId_siteKey: { userId: auth.userId, siteKey } },
        create: { userId: auth.userId, schoolId, locationId, siteKey, ...data },
        update: data,
      });
    }
    return true;
  });
  if (!saved) return travelError("Der Fahrtennachweis ist nicht aktiviert.", 409);

  const after = await loadTravelContext(auth.userId);
  const site = after.sites.find((entry) => entry.siteKey === siteKey);
  return NextResponse.json({ site }, { headers: travelNoStore });
}
