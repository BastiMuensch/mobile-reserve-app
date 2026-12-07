import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PrismaClient } from '@prisma/client';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;

const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  test('travel log routing integration (skipped - requires TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not configured' }, () => assert.ok(true));
} else {
  assert.match(decodeURIComponent(new URL(testDbUrl).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = testDbUrl;
  process.env.JWT_SECRET ??= 'travel-log-integration-test-secret';
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

  test('travel log routing: fills, keeps manual values, remembers unroutable points, retries outages, respects revocation', async () => {
    const sitesRoute = await import('../src/app/api/teacher/travel-log/sites/route');
    const settingsRoute = await import('../src/app/api/teacher/travel-log/route');
    const { signToken } = await import('../src/lib/auth');
    const { TRAVEL_LOG_CONSENT_TEXT, TRAVEL_LOG_CONSENT_VERSION, travelSiteKey } = await import('../src/lib/travelLog');
    const { routeFingerprint } = await import('../src/lib/travelLogReport');
    const { loadTravelContextWithRouting } = await import('../src/lib/travelLogData');
    const { toLocalDateInputValue } = await import('../src/lib/dateKey');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const userIds: string[] = [];
    const schoolIds: string[] = [];

    // Nachgebauter Valhalla-Dienst: Länge hängt vom Ziel ab; ein Ziel liegt "außerhalb der Region".
    const lengthByTargetLat: Record<string, number> = { '48.200000': 21.4, '48.300000': 33.9 };
    let mode: 'normal' | 'down' | 'slow' = 'normal';
    const requests: Array<{ lat: number; lon: number }[]> = [];
    const server = createServer((req, res: ServerResponse) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        const body = JSON.parse(raw);
        requests.push(body.locations);
        const send = (status: number, payload: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
        if (mode === 'down') return send(503, { error: 'starting' });
        if (mode === 'slow') return; // antwortet nicht
        const length = lengthByTargetLat[Number(body.locations[1].lat).toFixed(6)];
        if (length === undefined) return send(400, { error_code: 171, error: 'No suitable edges near location' });
        send(200, { trip: { status: 0, summary: { length } } });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const previousBase = process.env.ROUTING_BASE_URL;
    process.env.ROUTING_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const call = async (handler: (request: Request) => Promise<Response>, userId: string, method: string, path: string, body?: unknown) => {
      const token = await signToken({ id: userId, sessionVersion: 0 });
      const request = new Request(`http://localhost${path}`, {
        method,
        headers: { 'content-type': 'application/json', cookie: `session_token=${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const store = createRequestStoreForAPI(request as never, { pathname: path, search: '' }, [] as never, undefined, undefined, undefined);
      return workAsyncStorage.run({ route: path, forceStatic: false, dynamicShouldError: false } as never, () => workUnitAsyncStorage.run(store, () => handler(request)));
    };
    const SITES = '/api/teacher/travel-log/sites';
    const getSites = async (userId: string) => {
      const response = await call(sitesRoute.GET, userId, 'GET', SITES);
      assert.equal(response.status, 200);
      const data = await response.json();
      return { routing: data.routing as string, byKey: Object.fromEntries((data.sites as Array<{ siteKey: string }>).map((s) => [s.siteKey, s])) as Record<string, Record<string, unknown>> };
    };

    try {
      const makeSchool = (name: string, lat: number | null, lng: number | null) => prisma.school.create({ data: { name: `${name} ${suffix}`, address: `${name}weg 1`, type: 'GRUNDSCHULE', latitude: lat, longitude: lng } });
      const home = await makeSchool('Stamm', 48.2, 11.6);
      const other = await makeSchool('Fremd', 48.3, 11.7);
      const far = await makeSchool('Fern', 49.9, 12.5);   // außerhalb der Region
      const nowhere = await makeSchool('Ohne', null, null); // ohne Koordinaten: nie angefragt
      schoolIds.push(home.id, other.id, far.id, nowhere.id);
      const user = await prisma.user.create({ data: { email: `r-${suffix}@test.local`, password: 'hash', role: 'TEACHER' } });
      userIds.push(user.id);
      const teacher = await prisma.teacher.create({ data: {
        name: 'Rita Route', email: user.email, userId: user.id, stammschuleId: home.id, status: 'ACTIVE', maxWeeklyHours: 28, qualifications: 'Grundschule',
        address: 'Wohnstraße 5, 80331 München', postalCode: '80331', homeLat: 48.1, homeLng: 11.5, preferredType: 'BOTH', schoolYear: '2026/2027',
      } });
      const start = { startLat: 48.137154, startLng: 11.576124 };
      await prisma.travelLogSettings.create({ data: { userId: user.id, ...start, consentVersion: TRAVEL_LOG_CONSENT_VERSION, consentText: TRAVEL_LOG_CONSENT_TEXT, consentedAt: new Date() } });
      for (const [index, school] of [other, far, nowhere].entries()) {
        const past = toLocalDateInputValue(new Date(Date.now() - (3 + index) * 86400000));
        const req = await prisma.request.create({ data: { schoolId: school.id, date: new Date(`${past}T00:00:00.000Z`), startHour: 1, hours: 2, substitutedTeacher: 'V', qualifications: 'Grundschule', status: 'FILLED' } });
        await prisma.assignment.create({ data: { requestId: req.id, teacherId: teacher.id, date: req.date, hours: 2, lessonHours: '[1,2]', status: 'ACCEPTED' } });
      }
      const homeKey = travelSiteKey(home.id, null);
      const otherKey = travelSiteKey(other.id, null);
      const farKey = travelSiteKey(far.id, null);
      const nowhereKey = travelSiteKey(nowhere.id, null);

      // Dienst startet noch: nichts gespeichert, Hinweis an die Oberfläche
      mode = 'down';
      let result = await getSites(user.id);
      assert.equal(result.routing, 'unavailable');
      assert.equal(requests.length, 1, 'stops after the first unavailable answer');
      assert.equal(await prisma.travelDistance.count({ where: { userId: user.id } }), 0);
      assert.equal(result.byKey[homeKey].km, null);

      // Dienst bereit: alle Orte mit Koordinaten werden berechnet, gerundet und als berechnet markiert
      mode = 'normal';
      requests.length = 0;
      result = await getSites(user.id);
      assert.equal(result.routing, 'ok');
      assert.equal(requests.length, 3, 'home, other and far, not the site without coordinates');
      assert.ok(requests.every((pair) => pair[0].lat === start.startLat && pair[0].lon === start.startLng));
      assert.deepEqual([result.byKey[homeKey].km, result.byKey[homeKey].source, result.byKey[homeKey].routedKm], [21, 'ROUTED', 21]);
      assert.deepEqual([result.byKey[otherKey].km, result.byKey[otherKey].source], [33, 'ROUTED'], 'rounded down');
      assert.deepEqual([result.byKey[farKey].km, result.byKey[farKey].routeUnavailable], [null, true]);
      assert.deepEqual([result.byKey[nowhereKey].km, result.byKey[nowhereKey].routeUnavailable], [null, false]);
      assert.equal('start' in result.byKey[homeKey] || 'routedFrom' in result.byKey[homeKey], false, 'no start point or fingerprint in the response');
      const homeRow = await prisma.travelDistance.findUniqueOrThrow({ where: { userId_siteKey: { userId: user.id, siteKey: homeKey } } });
      assert.equal(homeRow.routedMeters, 21400);
      assert.equal(homeRow.routedFrom, routeFingerprint({ lat: start.startLat, lng: start.startLng }, { lat: 48.2, lng: 11.6 }));

      // Erneutes Laden fragt nichts erneut an, auch nicht den unerreichbaren Ort
      requests.length = 0;
      await getSites(user.id);
      assert.equal(requests.length, 0);

      // Manuell hat Vorrang; Leeren lässt den berechneten Wert und den Vermerk stehen
      let put = await call(sitesRoute.PUT, user.id, 'PUT', SITES, { schoolId: home.id, locationId: null, km: 19, note: 'Umleitung' });
      assert.equal(put.status, 200);
      assert.deepEqual(((await put.json()).site as { km: number; source: string; routedKm: number }), { ...(await getSites(user.id)).byKey[homeKey], km: 19, source: 'MANUAL', routedKm: 21 } as never);
      put = await call(sitesRoute.PUT, user.id, 'PUT', SITES, { schoolId: far.id, locationId: null, km: 80 });
      assert.equal(put.status, 200);
      put = await call(sitesRoute.PUT, user.id, 'PUT', SITES, { schoolId: far.id, locationId: null, km: null });
      assert.equal(put.status, 200);
      const farRow = await prisma.travelDistance.findUniqueOrThrow({ where: { userId_siteKey: { userId: user.id, siteKey: farKey } } });
      assert.deepEqual([farRow.manualKm, farRow.routedMeters, farRow.routedFrom !== null], [null, null, true], 'unroutable marker survives clearing the manual value');
      requests.length = 0;
      await getSites(user.id);
      assert.equal(requests.length, 0);

      // Schulkoordinaten geändert: nur dieser Ort wird neu berechnet
      await prisma.school.update({ where: { id: other.id }, data: { latitude: 48.200001 } });
      lengthByTargetLat['48.200001'] = 30.8;
      requests.length = 0;
      result = await getSites(user.id);
      assert.equal(requests.length, 1);
      assert.equal(result.byKey[otherKey].km, 30);

      // Startpunkt geändert: alles wird gelöscht und neu berechnet
      const patch = await call(settingsRoute.PATCH, user.id, 'PATCH', '/api/teacher/travel-log', { startLat: 48.15, startLng: 11.58 });
      assert.equal(patch.status, 200);
      requests.length = 0;
      result = await getSites(user.id);
      assert.equal(requests.length, 3);
      assert.ok(requests.every((pair) => pair[0].lat === 48.15));
      assert.equal(result.byKey[homeKey].source, 'ROUTED', 'manual value was cleared with the old start point');

      // Widerruf während einer laufenden Berechnung hinterlässt keine Entfernung
      await prisma.travelDistance.deleteMany({ where: { userId: user.id } });
      mode = 'slow';
      requests.length = 0;
      const pending = loadTravelContextWithRouting(user.id);
      while (requests.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
      const revoke = await call(settingsRoute.DELETE, user.id, 'DELETE', '/api/teacher/travel-log');
      assert.equal(revoke.status, 200);
      mode = 'normal';
      await pending.catch(() => undefined);
      assert.equal(await prisma.travelDistance.count({ where: { userId: user.id } }), 0);
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: user.id } }), 0);

      // Ohne konfigurierten Dienst: kein Routing, Status "off"
      await prisma.travelLogSettings.create({ data: { userId: user.id, ...start, consentVersion: TRAVEL_LOG_CONSENT_VERSION, consentText: TRAVEL_LOG_CONSENT_TEXT, consentedAt: new Date() } });
      delete process.env.ROUTING_BASE_URL;
      requests.length = 0;
      result = await getSites(user.id);
      assert.equal(result.routing, 'off');
      assert.equal(requests.length, 0);
    } finally {
      if (previousBase === undefined) delete process.env.ROUTING_BASE_URL; else process.env.ROUTING_BASE_URL = previousBase;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await prisma.travelDistance.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.travelLogSettings.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.assignment.deleteMany({ where: { request: { schoolId: { in: schoolIds } } } });
      await prisma.request.deleteMany({ where: { schoolId: { in: schoolIds } } });
      await prisma.teacher.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.school.deleteMany({ where: { id: { in: schoolIds } } });
      await prisma.$disconnect();
    }
  });
}
