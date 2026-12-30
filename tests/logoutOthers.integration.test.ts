import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;
const url = process.env.TEST_DATABASE_URL;

if (!url) {
  test('account security integration (skipped - requires TEST_DATABASE_URL)', { skip: 'TEST_DATABASE_URL not configured' }, () => {});
} else {
  assert.match(decodeURIComponent(new URL(url).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET ??= 'logout-others-integration-test-secret';

  test('every role can change its password and sign out other devices; login limits do not lock out other origins', async t => {
    const db = new PrismaClient({ datasources: { db: { url } } });
    const { POST: login } = await import('../src/app/api/auth/login/route');
    const { POST: logoutOthers } = await import('../src/app/api/auth/logout-others/route');
    const { POST: changePassword } = await import('../src/app/api/auth/change-password/route');
    const { getSessionUser, signToken } = await import('../src/lib/auth');
    const { runGdprCleanup } = await import('../src/lib/dataRetention');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const password = 'original test password';
    const hash = await bcrypt.hash(password, 12);
    const suffix = randomUUID();
    const ids: string[] = [];
    t.after(async () => {
      await db.user.deleteMany({ where: { id: { in: ids } } });
      await db.$disconnect();
    });

    async function invoke<T>(path: string, handler: (request: Request) => Promise<T>, body: unknown, token?: string | null, ip: string = randomUUID()) {
      const request = new Request(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: {
        'content-type': 'application/json', 'x-forwarded-for': ip, ...(token ? { cookie: `session_token=${token}` } : {}),
      } });
      let cookies: string[] = [];
      const store = createRequestStoreForAPI(request as never, { pathname: path, search: '' }, [] as never, values => { cookies = values; }, undefined, undefined);
      const result = await workAsyncStorage.run({ route: path, forceStatic: false, dynamicShouldError: false } as never,
        () => workUnitAsyncStorage.run(store, () => handler(request)));
      return { result, token: /^session_token=([^;]+)/.exec(cookies.find(value => value.startsWith('session_token=')) || '')?.[1] };
    }
    const sessionId = async (token?: string | null) => (await invoke('/api/auth/me', () => getSessionUser(), {}, token)).result?.id ?? null;

    for (const role of ['SCHULAMT', 'SCHOOL', 'TEACHER']) {
      const user = await db.user.create({ data: { email: `${role.toLowerCase()}-${suffix}@test.local`, password: hash, role } });
      ids.push(user.id);
      const own = await signToken({ id: user.id, sessionVersion: 0 });
      const other = await signToken({ id: user.id, sessionVersion: 0 });
      for (const device of ['own', 'other']) await db.pushSubscription.create({ data: { userId: user.id, endpoint: `https://push.test/${suffix}/${role}/${device}`, p256dh: 'k', auth: 'a' } });

      const revoked = await invoke('/api/auth/logout-others', logoutOthers, { keepPushEndpoint: `https://push.test/${suffix}/${role}/own` }, own);
      assert.equal(revoked.result.status, 200);
      assert.equal(await sessionId(other), null, `${role}: other devices lose access`);
      assert.equal(await sessionId(revoked.token), user.id, `${role}: this device stays signed in`);
      assert.deepEqual((await db.pushSubscription.findMany({ where: { userId: user.id } })).map(item => item.endpoint), [`https://push.test/${suffix}/${role}/own`]);
      assert.equal((await invoke('/api/auth/logout-others', logoutOthers, {}, other)).result.status, 401, 'a revoked session cannot sign out others');
      assert.equal((await invoke('/api/auth/logout-others', logoutOthers, {})).result.status, 401);

      const changed = await invoke('/api/auth/change-password', changePassword, { currentPassword: password, newPassword: 'replacement test password' }, revoked.token);
      assert.equal(changed.result.status, 200, `${role} may change its own password`);
      assert.equal(await sessionId(revoked.token), null);
      assert.equal(await sessionId(changed.token), user.id);
    }

    const [office, school] = ids;
    const email = `school-${suffix}@test.local`;
    const attempt = async (value: string, ip: string, address = email) => (await invoke('/api/auth/login', login, { email: address, password: value }, null, ip)).result.status;
    for (let i = 0; i < 5; i++) assert.equal(await attempt('wrong password', 'attacker'), 401);
    assert.equal(await attempt('replacement test password', 'attacker'), 429, 'the attacking origin is blocked');
    assert.equal(await attempt('replacement test password', 'school-network'), 200, 'the account owner can still sign in elsewhere');
    assert.equal(await attempt('wrong password', 'unknown-account', `missing-${suffix}@test.local`), 401);

    const outdated = new Date(Date.now() - 401 * 86400000);
    await db.pushSubscription.updateMany({ where: { userId: school }, data: { createdAt: outdated } });
    await db.pushSubscription.updateMany({ where: { userId: office }, data: { lastSeenAt: outdated } });
    await runGdprCleanup();
    assert.equal(await db.pushSubscription.count({ where: { userId: school } }), 1, 'old but used subscriptions stay');
    assert.equal(await db.pushSubscription.count({ where: { userId: office } }), 0, 'unused subscriptions expire');
  });
}
