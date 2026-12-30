import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;
const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  test('reset link check and own absences (skipped - requires TEST_DATABASE_URL)', { skip: true }, () => assert.ok(true));
} else {
  assert.match(decodeURIComponent(new URL(testDbUrl).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = testDbUrl;
  process.env.JWT_SECRET ??= 'ui-findings-integration-test-secret';
  const db = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

  test('the reset page learns whether a link works without using it up, and reserves read only their own absences', async () => {
    const { POST } = await import('../src/app/api/auth/reset/check/route');
    const { GET } = await import('../src/app/api/teachers/absence/route');
    const { signToken } = await import('../src/lib/auth');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const users: string[] = [];
    let stammschule = '';
    const check = async (body: unknown) => (await (await POST(new Request('http://localhost/api/auth/reset/check', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': randomUUID() }, body: JSON.stringify(body),
    }))).json()).valid;
    const ownAbsences = async (userId: string | null) => {
      const pathname = '/api/teachers/absence';
      const request = new Request(`http://localhost${pathname}`, {
        headers: userId ? { cookie: `session_token=${await signToken({ id: userId, sessionVersion: 0 })}` } : {},
      });
      const store = createRequestStoreForAPI(request as never, { pathname, search: '' }, [] as never, undefined, undefined, undefined);
      return workAsyncStorage.run({ route: pathname, forceStatic: false, dynamicShouldError: false } as never, () => workUnitAsyncStorage.run(store, () => GET()));
    };
    try {
      const reserve = async (role = 'TEACHER') => {
        const user = await db.user.create({ data: { email: `${randomUUID()}@ui.test`, password: 'test', role } });
        users.push(user.id);
        return user;
      };
      const [anna, ben, school] = [await reserve(), await reserve(), await reserve('SCHOOL')];

      const token = async (extra: { usedAt?: Date; expiresAt?: Date } = {}) => {
        const value = randomUUID();
        await db.passwordResetToken.create({ data: { userId: anna.id, tokenHash: createHash('sha256').update(value).digest('hex'), expiresAt: new Date(Date.now() + 60_000), ...extra } });
        return value;
      };
      const usable = await token();
      assert.equal(await check({ token: usable }), true);
      assert.equal(await check({ token: usable }), true, 'Checking must not consume the link.');
      assert.equal(await check({ token: await token({ usedAt: new Date() }) }), false);
      assert.equal(await check({ token: await token({ expiresAt: new Date(Date.now() - 1000) }) }), false);
      for (const body of [{ token: 'falsch' }, { token: '' }, {}, null]) assert.equal(await check(body), false);

      stammschule = (await db.school.create({ data: { name: `Schule ${randomUUID()}`, type: 'GRUNDSCHULE', address: 'Test', latitude: 48, longitude: 11 } })).id;
      for (const [user, dates] of [[anna, ['2099-03-02', '2020-03-02']], [ben, ['2099-03-03']]] as const) {
        await db.teacher.create({ data: {
          userId: user.id, name: `Reserve ${user.id}`, stammschuleId: stammschule, status: 'ACTIVE', maxWeeklyHours: 28, qualifications: '', homeLat: 48, homeLng: 11, preferredType: 'BOTH',
          absences: { create: dates.map(date => ({ date: new Date(`${date}T00:00:00Z`), type: 'UNAVAILABLE', reason: 'Vertraulich' })) },
        } });
      }
      const response = await ownAbsences(anna.id);
      assert.equal(response.status, 200);
      const list = await response.json();
      assert.deepEqual(list.map((absence: { date: string }) => absence.date.slice(0, 10)), ['2099-03-02'], 'Only own reports from today on.');
      assert.deepEqual(Object.keys(list[0]).sort(), ['date', 'id']);
      assert.equal((await ownAbsences(null)).status, 401);
      assert.equal((await ownAbsences(school.id)).status, 401);
    } finally {
      await db.absence.deleteMany({ where: { teacher: { userId: { in: users } } } });
      await db.teacher.deleteMany({ where: { userId: { in: users } } });
      await db.school.deleteMany({ where: { id: stammschule } });
      await db.user.deleteMany({ where: { id: { in: users } } });
      await db.$disconnect();
      const { prisma } = await import('../src/lib/prisma'); await prisma.$disconnect();
    }
  });
}
