import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;

const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  test('travel log sites integration (skipped - requires TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not configured' }, () => assert.ok(true));
} else {
  assert.match(decodeURIComponent(new URL(testDbUrl).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = testDbUrl;
  process.env.JWT_SECRET ??= 'travel-log-integration-test-secret';
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

  test('travel log sites and export: own data only, validation, counting rules', async () => {
    const sitesRoute = await import('../src/app/api/teacher/travel-log/sites/route');
    const exportRoute = await import('../src/app/api/teacher/travel-log/export/route');
    const { signToken } = await import('../src/lib/auth');
    const { TRAVEL_LOG_CONSENT_TEXT, TRAVEL_LOG_CONSENT_VERSION, travelSiteKey } = await import('../src/lib/travelLog');
    const { routeFingerprint } = await import('../src/lib/travelLogReport');
    const { toLocalDateInputValue } = await import('../src/lib/dateKey');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const userIds: string[] = [];
    const schoolIds: string[] = [];

    const shift = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00.000Z`) + days * 86400000).toISOString().slice(0, 10);
    const today = toLocalDateInputValue();
    // Beide Tage müssen in derselben Kalenderwoche liegen, sonst fehlt "past" im Wochenexport (mittwochs).
    const past2 = shift(today, new Date(`${shift(today, -2)}T00:00:00.000Z`).getUTCDay() === 1 ? -3 : -2);
    const past = shift(past2, -1);
    const future = shift(today, 5);
    const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);

    const call = async (handler: (request: Request) => Promise<Response>, userId: string | null, method: string, path: string, body?: unknown) => {
      const token = userId ? await signToken({ id: userId, sessionVersion: 0 }) : null;
      const request = new Request(`http://localhost${path}`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { cookie: `session_token=${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const pathname = path.split('?')[0];
      const store = createRequestStoreForAPI(request as never, { pathname, search: '' }, [] as never, undefined, undefined, undefined);
      return workAsyncStorage.run({ route: pathname, forceStatic: false, dynamicShouldError: false } as never, () => workUnitAsyncStorage.run(store, () => handler(request)));
    };
    const SITES = '/api/teacher/travel-log/sites';
    const EXPORT = '/api/teacher/travel-log/export';
    const readSheet = async (response: Response) => {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as never);
      const sheet = workbook.getWorksheet('Fahrten');
      assert.ok(sheet);
      const cells: string[] = [];
      sheet.eachRow((row) => row.eachCell((c) => cells.push(String(c.value && typeof c.value === 'object' && 'formula' in c.value ? `=${c.value.formula}` : c.value))));
      return { sheet, text: cells.join('|') };
    };

    try {
      const makeSchool = (name: string, lat: number | null, lng: number | null) => prisma.school.create({ data: { name: `${name} ${suffix}`, address: `${name}weg 1`, type: 'GRUNDSCHULE', latitude: lat, longitude: lng } });
      const home = await makeSchool('Stamm', 48.2, 11.6);
      const other = await makeSchool('Fremd', 48.3, 11.7);
      const third = await makeSchool('Dritte', 48.4, 11.8);
      schoolIds.push(home.id, other.id, third.id);
      const branch = await prisma.schoolLocation.create({ data: { schoolId: other.id, name: 'Außenstelle', address: 'Nebenweg 2' } }); // ohne Koordinaten
      const foreignBranch = await prisma.schoolLocation.create({ data: { schoolId: third.id, name: 'Fremdaußen', address: 'Weg 3', latitude: 48.5, longitude: 11.9 } });
      const makeUser = async (role: string, label: string) => {
        const user = await prisma.user.create({ data: { email: `${label}-${suffix}@test.local`, password: 'hash', role } });
        userIds.push(user.id);
        return user;
      };
      const reserve = await makeUser('TEACHER', 'a');
      const reserveB = await makeUser('TEACHER', 'b');
      const disabled = await makeUser('TEACHER', 'd');
      const noProfile = await makeUser('TEACHER', 'n');
      const schoolUser = await makeUser('SCHOOL', 's');
      const makeTeacher = (userId: string, email: string, name: string, schoolYear = '2026/2027') => prisma.teacher.create({ data: {
        name, email, userId, stammschuleId: home.id, status: 'ACTIVE', maxWeeklyHours: 28, qualifications: 'Grundschule',
        address: 'Wohnstraße 5, 80331 München', postalCode: '80331', homeLat: 48.1, homeLng: 11.5, preferredType: 'BOTH', schoolYear,
      } });
      const teacherA = await makeTeacher(reserve.id, reserve.email, 'Anna Äpfel');
      await makeTeacher(reserve.id, reserve.email, 'Anna Äpfel', '2025/2026');
      const teacherB = await makeTeacher(reserveB.id, reserveB.email, 'Berta Fremd');
      await makeTeacher(disabled.id, disabled.email, 'Dora Aus');

      const start = { startLat: 48.137154, startLng: 11.576124 };
      for (const user of [reserve, reserveB]) {
        await prisma.travelLogSettings.create({ data: { userId: user.id, ...start, consentVersion: TRAVEL_LOG_CONSENT_VERSION, consentText: TRAVEL_LOG_CONSENT_TEXT, consentedAt: new Date() } });
      }

      let n = 0;
      const assign = async (teacherId: string, schoolId: string, locationId: string | null, dateKey: string, status = 'ACCEPTED', hourBase = 1) => {
        n += 1;
        const req = await prisma.request.create({ data: { schoolId, locationId, date: utc(dateKey), startHour: hourBase, hours: 2, substitutedTeacher: `Vertretene ${n}`, qualifications: 'Grundschule', status: 'FILLED' } });
        return prisma.assignment.create({ data: { requestId: req.id, teacherId, date: utc(dateKey), hours: 2, lessonHours: JSON.stringify([hourBase, hourBase + 1]), status } });
      };
      await assign(teacherA.id, other.id, branch.id, past);             // Außenstelle ohne Koordinaten
      await assign(teacherA.id, other.id, branch.id, past, 'ACCEPTED', 3); // gleicher Ort, gleicher Tag = eine Fahrt
      await assign(teacherA.id, other.id, null, past2, 'PENDING');         // Hauptstandort (Fremd), PENDING zählt
      await assign(teacherA.id, third.id, foreignBranch.id, future);       // Zukunft: Ort sichtbar, Fahrt nicht
      await assign(teacherA.id, third.id, null, past2, 'REJECTED');        // abgelehnt: kein Ort, keine Fahrt
      await assign(teacherB.id, third.id, null, past);                     // andere Reserve

      // Rollen und Zustände
      assert.equal((await call(sitesRoute.GET, null, 'GET', SITES)).status, 401);
      assert.equal((await call(sitesRoute.GET, schoolUser.id, 'GET', SITES)).status, 401);
      assert.equal((await call(sitesRoute.PUT, schoolUser.id, 'PUT', SITES, { schoolId: home.id, locationId: null, km: 1 })).status, 401);
      assert.equal((await call(exportRoute.GET, schoolUser.id, 'GET', `${EXPORT}?period=day&date=${past}`)).status, 401);
      assert.equal((await call(sitesRoute.GET, noProfile.id, 'GET', SITES)).status, 404);
      const notEnabled = await call(sitesRoute.GET, disabled.id, 'GET', SITES);
      assert.equal(notEnabled.status, 409);
      assert.equal((await notEnabled.json()).error, 'Der Fahrtennachweis ist nicht aktiviert.');
      assert.equal((await call(sitesRoute.PUT, disabled.id, 'PUT', SITES, { schoolId: home.id, locationId: null, km: 1 })).status, 409);
      assert.equal((await call(exportRoute.GET, disabled.id, 'GET', `${EXPORT}?period=day&date=${past}`)).status, 409);

      // GET Einsatzorte
      const listResponse = await call(sitesRoute.GET, reserve.id, 'GET', SITES);
      assert.equal(listResponse.status, 200);
      assert.match(listResponse.headers.get('cache-control') ?? '', /no-store/);
      const { sites } = await listResponse.json();
      assert.deepEqual(sites.map((s: { name: string }) => s.name), [
        `Stamm ${suffix}`, `Dritte ${suffix} · Fremdaußen`, `Fremd ${suffix}`, `Fremd ${suffix} · Außenstelle`,
      ]);
      const byKey = Object.fromEntries(sites.map((s: { siteKey: string }) => [s.siteKey, s]));
      const homeSite = byKey[travelSiteKey(home.id, null)];
      assert.equal(homeSite.isStammschule, true);
      assert.equal(homeSite.coordinatesAvailable, true);
      assert.equal(homeSite.km, null);
      assert.equal(homeSite.pastTripDays, 0);
      const branchSite = byKey[travelSiteKey(other.id, branch.id)];
      assert.equal(branchSite.coordinatesAvailable, false, 'a branch never falls back to the main site coordinates');
      assert.equal(branchSite.address, 'Nebenweg 2');
      assert.equal(branchSite.pastTripDays, 1);
      assert.equal(branchSite.lastUsedDateKey, past);
      const futureSite = byKey[travelSiteKey(third.id, foreignBranch.id)];
      assert.equal(futureSite.pastTripDays, 0);
      assert.equal(futureSite.lastUsedDateKey, future);
      assert.equal(byKey[travelSiteKey(third.id, null)], undefined, 'rejected assignments and other reserves add no site');
      assert.equal(sites[1].siteKey, travelSiteKey(third.id, foreignBranch.id), 'sorted by last use after the Stammschule');

      // PUT
      const put = (body: unknown, user = reserve.id) => call(sitesRoute.PUT, user, 'PUT', SITES, body);
      const saved = await put({ schoolId: other.id, locationId: branch.id, km: 14, note: '  über die B 12  ' });
      assert.equal(saved.status, 200);
      const savedSite = (await saved.json()).site;
      assert.equal(savedSite.km, 14);
      assert.equal(savedSite.source, 'MANUAL');
      assert.equal(savedSite.manualNote, 'über die B 12');
      assert.ok(savedSite.manualAt);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 15, note: '' })).status, 200);
      const row = await prisma.travelDistance.findUniqueOrThrow({ where: { userId_siteKey: { userId: reserve.id, siteKey: travelSiteKey(other.id, branch.id) } } });
      assert.equal(row.manualKm, 15);
      assert.equal(row.manualNote, null);
      assert.equal((await put({ schoolId: home.id, locationId: null, km: 0 })).status, 200, '0 km is allowed');

      // Validierung und Besitz
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 501 })).status, 400);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: -1 })).status, 400);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 1.5 })).status, 400);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: '5' })).status, 400);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 5, note: 'x'.repeat(201) })).status, 400);
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 5, extra: 1 })).status, 400);
      assert.equal((await put({ schoolId: third.id, locationId: null, km: 5 })).status, 404, 'a school without own assignment is foreign');
      assert.equal((await put({ schoolId: other.id, locationId: foreignBranch.id, km: 5 })).status, 404, 'location of another school');
      assert.equal((await put({ schoolId: home.id, locationId: branch.id, km: 5 })).status, 404);
      assert.equal((await put({ schoolId: home.id, locationId: null, km: 5 }, reserveB.id)).status, 200, 'Stammschule of the other reserve is its own site');
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: 5 }, reserveB.id)).status, 404);
      assert.equal(await prisma.travelDistance.count({ where: { userId: reserveB.id } }), 1);

      // Entfernen: Zeile ohne Routing-Daten wird gelöscht, mit Routing-Daten bleibt sie
      assert.equal((await put({ schoolId: other.id, locationId: branch.id, km: null })).status, 200);
      assert.equal(await prisma.travelDistance.count({ where: { userId: reserve.id, siteKey: travelSiteKey(other.id, branch.id) } }), 0);
      const homeKey = travelSiteKey(home.id, null);
      const fp = routeFingerprint({ lat: start.startLat, lng: start.startLng }, { lat: 48.2, lng: 11.6 });
      await prisma.travelDistance.update({ where: { userId_siteKey: { userId: reserve.id, siteKey: homeKey } }, data: { routedMeters: 7400, routedFrom: fp } });
      const withRouted = (await (await call(sitesRoute.GET, reserve.id, 'GET', SITES)).json()).sites.find((s: { siteKey: string }) => s.siteKey === homeKey);
      assert.equal(withRouted.km, 0, 'manual wins over routed');
      assert.equal(withRouted.routedKm, 7);
      const removed = (await (await put({ schoolId: home.id, locationId: null, km: null })).json()).site;
      assert.equal(removed.km, 7);
      assert.equal(removed.source, 'ROUTED');
      assert.equal(removed.manualKm, null);
      assert.equal(await prisma.travelDistance.count({ where: { userId: reserve.id, siteKey: homeKey } }), 1);
      await prisma.travelDistance.update({ where: { userId_siteKey: { userId: reserve.id, siteKey: homeKey } }, data: { routedFrom: 'veraltet' } });
      const stale = (await (await call(sitesRoute.GET, reserve.id, 'GET', SITES)).json()).sites.find((s: { siteKey: string }) => s.siteKey === homeKey);
      assert.equal(stale.km, null, 'a stale routed value is ignored');

      // Export
      await put({ schoolId: other.id, locationId: branch.id, km: 14 });
      await put({ schoolId: other.id, locationId: null, km: 9 });
      await put({ schoolId: home.id, locationId: null, km: 4 });
      const month = `${past.slice(0, 7)}-01`;
      assert.equal((await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=year&date=${past}`)).status, 400);
      assert.equal((await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=day&date=2026-02-31`)).status, 400);
      assert.equal((await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=day&date=${past}&format=docx`)).status, 400);
      assert.equal((await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=day`)).status, 400);

      const xlsx = await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=week&date=${past2}&format=xlsx`);
      assert.equal(xlsx.status, 200);
      assert.match(xlsx.headers.get('cache-control') ?? '', /no-store/);
      assert.match(xlsx.headers.get('content-disposition') ?? '', /Fahrtennachweis_Anna_Aepfel_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.xlsx/);
      const { sheet, text } = await readSheet(xlsx);
      assert.match(text, /Anna Äpfel/);
      assert.match(text, /Wohnstraße 5/);
      assert.ok(text.includes(`Fremd ${suffix} · Außenstelle`));
      assert.ok(text.includes(`Fremd ${suffix}`));
      assert.ok(!text.includes('Fremdaußen'), 'future site is not listed');
      assert.ok(!text.includes(`Dritte ${suffix}`), 'rejected assignment and other reserves are absent');
      assert.ok(!text.includes('Berta'), 'another reserve is absent');
      assert.match(text, /=SUM\(F\d+:F\d+\)/);
      assert.ok(sheet.autoFilter);

      // Monat enthält alle vergangenen Fahrten (nur Fahrten bis heute); Zeilen: 2 Orte an past/past2 – nur bei gleichem Monat prüfbar
      const dayAnswer = await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=day&date=${past}&format=xlsx`);
      const day = await readSheet(dayAnswer);
      const dataRows: unknown[][] = [];
      day.sheet.eachRow((r) => { if (r.getCell(1).value instanceof Date) dataRows.push(r.values as unknown[]); });
      assert.equal(dataRows.length, 1, 'two assignments at the same site on one day are one trip');
      assert.equal(dataRows[0][5], 14);
      assert.equal(dataRows[0][6], 28);

      const futureDay = await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=day&date=${future}`);
      assert.equal(futureDay.status, 404);
      assert.equal((await futureDay.json()).error, 'Im gewählten Zeitraum gibt es bis heute keine Einsatztage.');
      assert.equal((await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=month&date=${shift(past, -400)}`)).status, 404);

      const pdf = await call(exportRoute.GET, reserve.id, 'GET', `${EXPORT}?period=month&date=${month}`);
      assert.equal(pdf.status, 200);
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.match(pdf.headers.get('content-disposition') ?? '', /Fahrtennachweis_Anna_Aepfel_.*\.pdf/);
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
      // Reserve ohne eigene Fahrten sieht nichts von A
      assert.equal((await call(exportRoute.GET, reserveB.id, 'GET', `${EXPORT}?period=day&date=${past2}`)).status, 404);
      const bSheet = await readSheet(await call(exportRoute.GET, reserveB.id, 'GET', `${EXPORT}?period=day&date=${past}&format=xlsx`));
      assert.ok(!bSheet.text.includes('Anna') && !bSheet.text.includes(`Fremd ${suffix}`));
      assert.ok(bSheet.text.includes(`Dritte ${suffix}`));
    } finally {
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
