import assert from "node:assert/strict";
import test from "node:test";
import { buildTravelRows, effectiveKm, routeFingerprint, travelPeriodRange, type TravelAssignmentInput } from "../src/lib/travelLogReport";

test("routeFingerprint uses six decimals", () => {
  assert.equal(routeFingerprint({ lat: 48.1, lng: 11.5 }, { lat: 48.123456789, lng: 11.2 }), "48.100000,11.500000>48.123457,11.200000");
});

test("effectiveKm: manual wins, stale routed ignored, routed rounded down", () => {
  const fp = "a>b";
  assert.deepEqual(effectiveKm(null, fp), { km: null, source: null });
  assert.deepEqual(effectiveKm({ manualKm: 0, routedMeters: 9000, routedFrom: fp }, fp), { km: 0, source: "MANUAL" });
  assert.deepEqual(effectiveKm({ manualKm: null, routedMeters: 15999, routedFrom: fp }, fp), { km: 15, source: "ROUTED" });
  assert.deepEqual(effectiveKm({ manualKm: null, routedMeters: 16000, routedFrom: fp }, fp), { km: 16, source: "ROUTED" });
  assert.deepEqual(effectiveKm({ manualKm: null, routedMeters: 15000, routedFrom: "old" }, fp), { km: null, source: null });
  assert.deepEqual(effectiveKm({ manualKm: null, routedMeters: 15000, routedFrom: fp }, null), { km: null, source: null });
  assert.deepEqual(effectiveKm({ manualKm: null, routedMeters: 15000, routedFrom: null }, null), { km: null, source: null });
});

test("travelPeriodRange: day, week, month", () => {
  assert.deepEqual(travelPeriodRange("day", "2026-12-07"), { from: "2026-12-07", to: "2026-12-07", label: "Montag, 7. Dezember 2026" });
  assert.deepEqual(travelPeriodRange("week", "2026-12-09"), { from: "2026-12-07", to: "2026-12-13", label: "KW 50: 07.12.–13.12.2026" });
  assert.deepEqual(travelPeriodRange("month", "2026-02-15"), { from: "2026-02-01", to: "2026-02-28", label: "Februar 2026" });
  assert.equal(travelPeriodRange("month", "2028-02-01")?.to, "2028-02-29");
  assert.equal(travelPeriodRange("month", "2026-03-01")?.label, "März 2026");
});

test("travelPeriodRange: weeks across month and year boundaries (ISO)", () => {
  assert.deepEqual(travelPeriodRange("week", "2026-12-31"), { from: "2026-12-28", to: "2027-01-03", label: "KW 53: 28.12.2026–03.01.2027" });
  assert.deepEqual(travelPeriodRange("week", "2027-01-01"), { from: "2026-12-28", to: "2027-01-03", label: "KW 53: 28.12.2026–03.01.2027" });
  assert.equal(travelPeriodRange("week", "2027-01-04")?.label, "KW 1: 04.01.–10.01.2027");
  assert.equal(travelPeriodRange("week", "2025-12-31")?.label, "KW 1: 29.12.2025–04.01.2026");
  assert.deepEqual(travelPeriodRange("week", "2026-07-01"), { from: "2026-06-29", to: "2026-07-05", label: "KW 27: 29.06.–05.07.2026" });
  assert.deepEqual(travelPeriodRange("week", "2026-12-13"), { from: "2026-12-07", to: "2026-12-13", label: "KW 50: 07.12.–13.12.2026" });
});

test("travelPeriodRange rejects invalid input", () => {
  assert.equal(travelPeriodRange("year", "2026-12-07"), null);
  assert.equal(travelPeriodRange("day", "2026-02-31"), null);
  assert.equal(travelPeriodRange("day", "07.12.2026"), null);
  assert.equal(travelPeriodRange("day", ""), null);
  assert.equal(travelPeriodRange("month", "1850-01-01"), null);
});

const item = (dateKey: string, siteKey: string, siteName = siteKey, extra: Partial<TravelAssignmentInput> = {}): TravelAssignmentInput =>
  ({ dateKey, siteKey, siteName, siteAddress: `${siteName}-Str. 1`, isStammschuleSite: false, stammschuleSiteKey: "home", ...extra });

test("buildTravelRows: cut-off, range, dedupe, flags, km, totals", () => {
  const result = buildTravelRows({
    assignments: [
      item("2026-12-01", "a", "Schule A"),
      item("2026-12-01", "a", "Schule A"), // gleicher Ort, gleicher Tag
      item("2026-12-02", "a", "Schule A"),
      item("2026-12-02", "b", "Schule B"), // zwei Orte am Tag
      item("2026-12-03", "home", "Stamm", { isStammschuleSite: true }),
      item("2026-12-04", "c", "Schule C"), // ohne km
      item("2026-12-07", "a", "Schule A"), // heute
      item("2026-12-08", "a", "Schule A"), // Zukunft
      item("2026-11-30", "a", "Schule A"), // vor Bereich
    ],
    kmBySite: {
      a: { km: 10, source: "MANUAL" }, b: { km: 7, source: "ROUTED" }, home: { km: 3, source: "MANUAL" }, c: { km: null, source: null },
    },
    todayKey: "2026-12-07", from: "2026-12-01", to: "2026-12-31",
  });
  assert.deepEqual(result.rows.map((row) => `${row.dateKey} ${row.siteName}`), [
    "2026-12-01 Schule A", "2026-12-02 Schule A", "2026-12-02 Schule B", "2026-12-03 Stamm", "2026-12-04 Schule C", "2026-12-07 Schule A",
  ]);
  const [d1, d2a, d2b, d3, d4] = result.rows;
  assert.equal(d1.weekday, "Di");
  assert.deepEqual(d1.hints, ["km eingetragen"]);
  assert.equal(d1.kmRoundTrip, 20);
  assert.deepEqual(d2a.hints, ["km eingetragen", "mehrere Einsatzorte am Tag"]);
  assert.deepEqual(d2b.hints, ["km berechnet", "mehrere Einsatzorte am Tag"]);
  assert.equal(d2b.kmSource, "ROUTED");
  assert.deepEqual(d3.hints, ["Stammschule", "km eingetragen"]);
  assert.equal(d3.stammschuleKmOneWay, 3);
  assert.equal(d1.stammschuleKmOneWay, 3);
  assert.deepEqual(d4.hints, ["km fehlt"]);
  assert.equal(d4.kmOneWay, null);
  assert.equal(d4.kmRoundTrip, null);
  assert.deepEqual(result.totals, { tripDays: 5, rows: 6, kmRoundTripSum: 20 + 20 + 14 + 6 + 20, rowsWithoutKm: 1 });
});

test("buildTravelRows: nothing in the future, empty result", () => {
  const result = buildTravelRows({ assignments: [item("2026-12-10", "a")], kmBySite: {}, todayKey: "2026-12-07", from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(result, { rows: [], totals: { tripDays: 0, rows: 0, kmRoundTripSum: 0, rowsWithoutKm: 0 } });
  const unknownStamm = buildTravelRows({ assignments: [item("2026-12-01", "a")], kmBySite: { a: { km: 4, source: "MANUAL" } }, todayKey: "2026-12-07", from: "2026-12-01", to: "2026-12-01" });
  assert.equal(unknownStamm.rows[0].stammschuleKmOneWay, null);
});
