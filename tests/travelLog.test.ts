import assert from "node:assert/strict";
import test from "node:test";
import {
  TRAVEL_LOG_CONSENT_TEXT,
  TRAVEL_LOG_CONSENT_VERSION,
  sameStartPoint,
  travelLogEnableSchema,
  travelLogStartSchema,
  travelSiteKey,
} from "../src/lib/travelLog";

const valid = { startLat: 48.1234, startLng: 11.5678 };
const enable = { ...valid, consent: true, consentVersion: TRAVEL_LOG_CONSENT_VERSION };

test("start schema accepts valid coordinates incl. boundaries and one zero axis", () => {
  assert.equal(travelLogStartSchema.safeParse(valid).success, true);
  assert.equal(travelLogStartSchema.safeParse({ startLat: 90, startLng: -180 }).success, true);
  assert.equal(travelLogStartSchema.safeParse({ startLat: 0, startLng: 11 }).success, true);
});

test("start schema rejects strings, non-finite, out-of-range, (0,0), extra keys and missing fields", () => {
  for (const bad of [
    { startLat: "48.1", startLng: 11.5 },
    { startLat: 48.1, startLng: "11.5" },
    { startLat: Number.NaN, startLng: 11 },
    { startLat: 48, startLng: Number.POSITIVE_INFINITY },
    { startLat: 90.0001, startLng: 11 },
    { startLat: -91, startLng: 11 },
    { startLat: 48, startLng: 180.5 },
    { startLat: 0, startLng: 0 },
    { ...valid, extra: 1 },
    { startLat: 48 },
    null,
  ]) assert.equal(travelLogStartSchema.safeParse(bad).success, false, JSON.stringify(bad));
});

test("enable schema requires explicit consent and the current consent version", () => {
  assert.equal(travelLogEnableSchema.safeParse(enable).success, true);
  for (const bad of [
    { ...valid, consentVersion: TRAVEL_LOG_CONSENT_VERSION },
    { ...enable, consent: false },
    { ...enable, consent: "true" },
    { ...enable, consentVersion: "2020-01-01" },
    { ...valid, consent: true },
    { ...enable, extra: true },
    { ...enable, startLat: 0, startLng: 0 },
    { ...enable, startLat: "48" },
  ]) assert.equal(travelLogEnableSchema.safeParse(bad).success, false, JSON.stringify(bad));
  const message = travelLogEnableSchema.safeParse({ ...enable, consent: false }).error?.issues[0]?.message;
  assert.match(message ?? "", /Einwilligung/);
});

test("consent text states the required points", () => {
  for (const fragment of ["freiwillig", "Trennungsgeld", "ausschließlich für Sie", "nicht an Geodienste", "jederzeit", "sofort gelöscht"]) {
    assert.ok(TRAVEL_LOG_CONSENT_TEXT.includes(fragment), fragment);
  }
});

test("site keys are unique for main site and locations", () => {
  assert.equal(travelSiteKey("s1", null), "s1");
  assert.equal(travelSiteKey("s1", undefined), "s1");
  assert.equal(travelSiteKey("s1", ""), "s1");
  assert.equal(travelSiteKey("s1", "l1"), "s1:l1");
  assert.notEqual(travelSiteKey("s1", "l1"), travelSiteKey("s1", "l2"));
});

test("sameStartPoint tolerates only tiny differences", () => {
  assert.equal(sameStartPoint(valid, { ...valid }), true);
  assert.equal(sameStartPoint(valid, { startLat: valid.startLat + 5e-8, startLng: valid.startLng }), true);
  assert.equal(sameStartPoint(valid, { startLat: valid.startLat + 1e-5, startLng: valid.startLng }), false);
  assert.equal(sameStartPoint(valid, { startLat: valid.startLat, startLng: valid.startLng - 1e-5 }), false);
});
