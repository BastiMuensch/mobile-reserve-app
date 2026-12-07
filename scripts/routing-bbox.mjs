// Schlägt den Kartenausschnitt (ROUTING_BBOX) für den optionalen Routing-Dienst vor:
// alle Schul- und Außenstellenstandorte dieser Installation plus Rand (Standard 60 km).
// Nur lesend; gibt keine personenbezogenen Daten aus. Aufruf im Web-Container:
//   node scripts/routing-bbox.mjs [--margin-km 60]
import { PrismaClient } from '@prisma/client';
import { pathToFileURL } from 'node:url';

const KM_PER_DEGREE = 111.0; // etwas kleiner als real (~111,2), damit der Rand nie unterschritten wird

/**
 * @param {Array<{ lat: number, lng: number }>} points
 * @param {number} marginKm
 * @returns {string | null} "minLon,minLat,maxLon,maxLat", nach außen auf drei Nachkommastellen gerundet
 */
export function boundingBox(points, marginKm) {
  const valid = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0));
  if (valid.length === 0) return null;
  const lats = valid.map((p) => p.lat);
  const lngs = valid.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const dLat = marginKm / KM_PER_DEGREE;
  // Längengrad-Rand am polnäheren Rand berechnen, damit der Abstand überall mindestens marginKm beträgt.
  const widestLat = Math.min(89, Math.max(Math.abs(minLat - dLat), Math.abs(maxLat + dLat)));
  const dLng = marginKm / (KM_PER_DEGREE * Math.cos((widestLat * Math.PI) / 180));
  const down = (v) => Math.floor(v * 1000) / 1000;
  const up = (v) => Math.ceil(v * 1000) / 1000;
  const clampLat = (v) => Math.max(-90, Math.min(90, v));
  const clampLng = (v) => Math.max(-180, Math.min(180, v));
  return [
    down(clampLng(Math.min(...lngs) - dLng)), down(clampLat(minLat - dLat)),
    up(clampLng(Math.max(...lngs) + dLng)), up(clampLat(maxLat + dLat)),
  ].map((v) => v.toFixed(3)).join(',');
}

function parseMargin(argv) {
  const index = argv.indexOf('--margin-km');
  if (index === -1) return 60;
  const value = Number(argv[index + 1]);
  if (!Number.isFinite(value) || value < 0 || value > 300) throw new Error('--margin-km erwartet eine Zahl von 0 bis 300.');
  return value;
}

async function main() {
  const marginKm = parseMargin(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    const [schools, locations] = await Promise.all([
      prisma.school.findMany({ where: { latitude: { not: null }, longitude: { not: null } }, select: { latitude: true, longitude: true } }),
      prisma.schoolLocation.findMany({ where: { isActive: true, latitude: { not: null }, longitude: { not: null } }, select: { latitude: true, longitude: true } }),
    ]);
    const points = [...schools, ...locations].map((row) => ({ lat: row.latitude, lng: row.longitude }));
    const bbox = boundingBox(points, marginKm);
    if (!bbox) {
      console.error('Keine Schulstandorte mit Koordinaten gefunden. Bitte zuerst Schulen anlegen und verorten.');
      process.exitCode = 1;
      return;
    }
    console.log(`# ${points.length} Standorte, Rand ${marginKm} km. In die .env übernehmen:`);
    console.log(`ROUTING_BBOX=${bbox}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Unbekannter Fehler');
    process.exitCode = 1;
  });
}
