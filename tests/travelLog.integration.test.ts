import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;

const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  test('travel log integration (skipped - requires TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not configured' }, () => assert.ok(true));
} else {
  assert.match(decodeURIComponent(new URL(testDbUrl).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = testDbUrl;
  process.env.JWT_SECRET ??= 'travel-log-integration-test-secret';
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

  test('travel log: enable, isolate, change start, revoke, role checks and cascades', async () => {
    const { GET, POST, PATCH, DELETE } = await import('../src/app/api/teacher/travel-log/route');
    const { signToken } = await import('../src/lib/auth');
    const { TRAVEL_LOG_CONSENT_TEXT, TRAVEL_LOG_CONSENT_VERSION, travelSiteKey } = await import('../src/lib/travelLog');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const userIds: string[] = [];
    const schoolIds: string[] = [];

    const call = async (handler: (request: Request) => Promise<Response>, userId: string | null, method: string, body?: unknown) => {
      const token = userId ? await signToken({ id: userId, sessionVersion: 0 }) : null;
      const request = new Request('http://localhost/api/teacher/travel-log', {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { cookie: `session_token=${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const store = createRequestStoreForAPI(request as never, { pathname: '/api/teacher/travel-log', search: '' }, [] as never, undefined, undefined, undefined);
      return workAsyncStorage.run({ route: '/api/teacher/travel-log', forceStatic: false, dynamicShouldError: false } as never, () => workUnitAsyncStorage.run(store, () => handler(request)));
    };

    try {
      const school = await prisma.school.create({ data: { name: `Fahrten ${suffix}`, address: 'Testweg 1', type: 'GRUNDSCHULE' } });
      schoolIds.push(school.id);
      const location = await prisma.schoolLocation.create({ data: { schoolId: school.id, name: 'Außenstelle', address: 'Nebenweg 2' } });
      const makeUser = async (role: string, label: string) => {
        const user = await prisma.user.create({ data: { email: `${label}-${suffix}@test.local`, password: 'hash', role } });
        userIds.push(user.id);
        return user;
      };
      const teacherA = await makeUser('TEACHER', 'a');
      const teacherB = await makeUser('TEACHER', 'b');
      const teacherNoProfile = await makeUser('TEACHER', 'c');
      const schoolUser = await makeUser('SCHOOL', 's');
      for (const user of [teacherA, teacherB]) {
        await prisma.teacher.create({ data: { name: 'Test', email: user.email, stammschuleId: school.id, userId: user.id, status: 'ACTIVE', maxWeeklyHours: 28, qualifications: 'Grundschule', address: 'Testweg 2', postalCode: '80331', homeLat: 48.1, homeLng: 11.5, preferredType: 'BOTH', schoolYear: '2026/2027' } });
      }
      const start = { startLat: 48.137154, startLng: 11.576124 };
      const enable = { ...start, consent: true, consentVersion: TRAVEL_LOG_CONSENT_VERSION };

      // Rollen und Profil
      assert.equal((await call(GET, null, 'GET')).status, 401);
      assert.equal((await call(GET, schoolUser.id, 'GET')).status, 401);
      assert.equal((await call(POST, schoolUser.id, 'POST', enable)).status, 401);
      assert.equal((await call(PATCH, schoolUser.id, 'PATCH', start)).status, 401);
      assert.equal((await call(DELETE, schoolUser.id, 'DELETE')).status, 401);
      assert.equal((await call(GET, teacherNoProfile.id, 'GET')).status, 404);

      // Deaktiviert
      const disabled = await call(GET, teacherA.id, 'GET');
      assert.equal(disabled.status, 200);
      assert.match(disabled.headers.get('cache-control') ?? '', /no-store/);
      const disabledBody = await disabled.json();
      assert.equal(disabledBody.enabled, false);
      assert.equal(disabledBody.startLat, null);
      assert.equal(disabledBody.consentText, TRAVEL_LOG_CONSENT_TEXT);
      assert.equal((await call(PATCH, teacherA.id, 'PATCH', start)).status, 409);

      // Validierung
      assert.equal((await call(POST, teacherA.id, 'POST', { ...enable, consent: false })).status, 400);
      assert.equal((await call(POST, teacherA.id, 'POST', { ...enable, startLat: '48' })).status, 400);
      assert.equal((await call(POST, teacherA.id, 'POST', { ...enable, startLat: 0, startLng: 0 })).status, 400);
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: teacherA.id } }), 0);

      // Aktivieren
      const activated = await call(POST, teacherA.id, 'POST', enable);
      assert.equal(activated.status, 200);
      assert.deepEqual(await activated.json(), { success: true, distancesCleared: 0 });
      const stored = await prisma.travelLogSettings.findUniqueOrThrow({ where: { userId: teacherA.id } });
      assert.equal(stored.consentText, TRAVEL_LOG_CONSENT_TEXT);
      assert.equal(stored.consentVersion, TRAVEL_LOG_CONSENT_VERSION);
      const enabledBody = await (await call(GET, teacherA.id, 'GET')).json();
      assert.equal(enabledBody.enabled, true);
      assert.equal(enabledBody.startLat, start.startLat);
      assert.equal(enabledBody.needsReconsent, false);

      // Keine Daten anderer Konten
      const otherBody = await (await call(GET, teacherB.id, 'GET')).json();
      assert.equal(otherBody.enabled, false);
      assert.equal(otherBody.startLat, null);
      assert.equal(otherBody.distanceCount, 0);
      assert.equal((await call(DELETE, teacherB.id, 'DELETE')).status, 200);
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: teacherA.id } }), 1, 'revoking another account never touches this one');

      // Entfernungen anlegen
      const seed = (userId: string) => prisma.travelDistance.createMany({ data: [
        { userId, schoolId: school.id, locationId: null, siteKey: travelSiteKey(school.id, null), manualKm: 12 },
        { userId, schoolId: school.id, locationId: location.id, siteKey: travelSiteKey(school.id, location.id), routedMeters: 15300 },
      ] });
      await seed(teacherA.id);
      await seed(teacherB.id);
      assert.equal((await (await call(GET, teacherA.id, 'GET')).json()).distanceCount, 2);

      // Erneute Einwilligung mit gleichem Startpunkt behält Entfernungen
      const renewed = await (await call(POST, teacherA.id, 'POST', enable)).json();
      assert.equal(renewed.distancesCleared, 0);
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherA.id } }), 2);

      // Veralteter Einwilligungstext
      await prisma.travelLogSettings.update({ where: { userId: teacherA.id }, data: { consentVersion: '2000-01-01' } });
      assert.equal((await (await call(GET, teacherA.id, 'GET')).json()).needsReconsent, true);
      await call(POST, teacherA.id, 'POST', enable);
      assert.equal((await (await call(GET, teacherA.id, 'GET')).json()).needsReconsent, false);

      // Gleicher Startpunkt per PATCH: nichts gelöscht
      assert.deepEqual(await (await call(PATCH, teacherA.id, 'PATCH', start)).json(), { success: true, distancesCleared: 0 });
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherA.id } }), 2);

      // Neuer Startpunkt löscht nur eigene Entfernungen
      assert.equal((await call(PATCH, teacherA.id, 'PATCH', { startLat: 1 })).status, 400);
      const changed = await call(PATCH, teacherA.id, 'PATCH', { startLat: 48.2, startLng: 11.6 });
      assert.deepEqual(await changed.json(), { success: true, distancesCleared: 2 });
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherA.id } }), 0);
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherB.id } }), 2);
      assert.equal((await prisma.travelLogSettings.findUniqueOrThrow({ where: { userId: teacherA.id } })).startLat, 48.2);

      // POST mit anderem Startpunkt löscht ebenfalls
      await seed(teacherA.id);
      const moved = await (await call(POST, teacherA.id, 'POST', { ...enable, startLat: 48.3 })).json();
      assert.equal(moved.distancesCleared, 2);

      // Widerruf (idempotent)
      await seed(teacherA.id);
      assert.deepEqual(await (await call(DELETE, teacherA.id, 'DELETE')).json(), { success: true });
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: teacherA.id } }), 0);
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherA.id } }), 0);
      assert.equal((await call(DELETE, teacherA.id, 'DELETE')).status, 200);

      // Kaskaden
      await call(POST, teacherA.id, 'POST', enable);
      await seed(teacherA.id);
      await prisma.schoolLocation.delete({ where: { id: location.id } });
      assert.equal(await prisma.travelDistance.count({ where: { userId: { in: [teacherA.id, teacherB.id] } } }), 2, 'deleting a location removes only its distances');
      await prisma.teacher.deleteMany({ where: { userId: teacherB.id } });
      await prisma.user.delete({ where: { id: teacherB.id } });
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherB.id } }), 0, 'deleting the user cascades');
      await prisma.travelLogSettings.create({ data: { userId: teacherNoProfile.id, startLat: 1, startLng: 1, consentVersion: 'x', consentText: 'x', consentedAt: new Date() } });
      await prisma.user.delete({ where: { id: teacherNoProfile.id } });
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: teacherNoProfile.id } }), 0);
      await prisma.teacher.deleteMany({ where: { stammschuleId: school.id } });
      await prisma.school.delete({ where: { id: school.id } });
      assert.equal(await prisma.travelDistance.count({ where: { userId: teacherA.id } }), 0, 'deleting the school cascades');
      assert.equal(await prisma.travelLogSettings.count({ where: { userId: teacherA.id } }), 1, 'settings are person-level and survive school deletion');
    } finally {
      await prisma.travelDistance.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.travelLogSettings.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.teacher.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.school.deleteMany({ where: { id: { in: schoolIds } } });
      await prisma.$disconnect();
    }
  });
}
