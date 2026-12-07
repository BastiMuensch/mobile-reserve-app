import { z } from "zod";

// Reine Logik des freiwilligen Fahrtennachweises (ohne "server-only", damit Unit-Tests sie laden können).

export const TRAVEL_LOG_CONSENT_VERSION = "2026-12-07";

export const TRAVEL_LOG_CONSENT_TEXT = `Der Fahrtennachweis ist freiwillig. Wenn Sie ihn nicht nutzen, entsteht Ihnen kein Nachteil; die Funktion steht Ihnen dann lediglich nicht zur Verfügung.

Zweck: Sie erhalten eine eigene Übersicht der dienstlich gefahrenen Entfernungen je Tag, Woche und Monat. Sie dient Ihnen als Hilfe für die Abrechnung von Trennungsgeld und Reisekosten.

Gespeichert werden ein genauer Startpunkt (Ihre Wohnung) als Kartenkoordinaten sowie die Entfernungen zu den einzelnen Einsatzorten (berechnet oder von Ihnen eingetragen), zusammen mit dieser Einwilligung.

Sichtbar sind diese Daten ausschließlich für Sie. Das Schulamt und die Schulen sehen weder den Startpunkt noch die Entfernungen.

Ihre Anschrift wird nicht an Geodienste übertragen. Entfernungen werden nur innerhalb dieser Installation berechnet oder von Ihnen eingetragen; Startpunkt und Entfernungen werden nicht an externe Dienste übermittelt. Zur Anzeige der Karte lädt Ihr Browser Kartenausschnitte von der Bayerischen Vermessungsverwaltung. Deren Server erfährt dabei, welcher Kartenbereich angezeigt wird, nicht aber Ihren gespeicherten Startpunkt. Statt der Karte können Sie den Startpunkt auch als Koordinaten eingeben.

Sie können die Einwilligung jederzeit in Ihrem Profil widerrufen. Dabei werden Startpunkt und alle gespeicherten Entfernungen sofort gelöscht.`;

const latitude = z.number({ error: "Der Breitengrad muss eine Zahl sein." }).finite("Der Breitengrad muss eine Zahl sein.")
  .min(-90, "Der Breitengrad muss zwischen -90 und 90 liegen.").max(90, "Der Breitengrad muss zwischen -90 und 90 liegen.");
const longitude = z.number({ error: "Der Längengrad muss eine Zahl sein." }).finite("Der Längengrad muss eine Zahl sein.")
  .min(-180, "Der Längengrad muss zwischen -180 und 180 liegen.").max(180, "Der Längengrad muss zwischen -180 und 180 liegen.");

const startShape = { startLat: latitude, startLng: longitude };
const notNullIsland = (value: { startLat: number; startLng: number }) => !(value.startLat === 0 && value.startLng === 0);
const notNullIslandMessage = { message: "Bitte setzen Sie den Startpunkt auf Ihre Wohnung.", path: ["startLat"] };

export const travelLogStartSchema = z.object(startShape).strict().refine(notNullIsland, notNullIslandMessage);

export const travelLogEnableSchema = z.object({
  ...startShape,
  consent: z.literal(true, { error: "Bitte erteilen Sie Ihre Einwilligung." }),
  consentVersion: z.literal(TRAVEL_LOG_CONSENT_VERSION, { error: "Der Einwilligungstext wurde aktualisiert. Bitte laden Sie die Seite neu." }),
}).strict().refine(notNullIsland, notNullIslandMessage);

/** Eindeutiger Schlüssel eines Einsatzortes; der Hauptstandort hat keinen Doppelpunkt-Anteil. */
export function travelSiteKey(schoolId: string, locationId: string | null | undefined): string {
  return locationId ? `${schoolId}:${locationId}` : schoolId;
}

const START_EPSILON = 1e-7;

export function sameStartPoint(
  a: { startLat: number; startLng: number },
  b: { startLat: number; startLng: number },
): boolean {
  return Math.abs(a.startLat - b.startLat) <= START_EPSILON && Math.abs(a.startLng - b.startLng) <= START_EPSILON;
}
