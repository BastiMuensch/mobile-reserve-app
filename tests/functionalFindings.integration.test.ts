import './fixtures/fixedSchoolDay.mjs';
import test from 'node:test';
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { revealSecret } from '../src/lib/secrets';

const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  test('Concurrent changes, resets and monthly signature (requires TEST_DATABASE_URL)', { skip: true }, () => {});
} else {
  assert.match(decodeURIComponent(new URL(testDbUrl).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = testDbUrl;
  process.env.JWT_SECRET ??= 'functional-findings-integration-secret';
  process.env.NOTIFICATION_SUPPRESSED = 'true';
  process.env.SMTP_ENCRYPTION_KEY ??= Buffer.alloc(32, 33).toString('base64');
  if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  const hook = registerHooks({ resolve: (specifier, context, next) => next(specifier === 'server-only' ? 'next/dist/compiled/server-only/empty.js' : specifier, context) });
  test.after(async () => { hook.deregister(); await prisma.$disconnect(); });

  // Die Uhr steht durch fixedSchoolDay auf Mittwoch, 30.09.2026.
  const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

  async function fixture(schoolName = 'Einsatzschule') {
    const key = `findings-${crypto.randomUUID()}`;
    const office = await prisma.user.create({ data: { email: `${key}@example.invalid`, password: 'hash', role: 'SCHULAMT' } });
    const school = await prisma.school.create({ data: {
      name: schoolName, address: 'Testweg 1', type: 'GRUNDSCHULE', schulamtId: office.id, latitude: 48, longitude: 11,
      user: { create: { email: `${key}-school@example.invalid`, password: 'hash', role: 'SCHOOL' } },
    }, include: { user: true } });
    const teacher = (name: string, extra: object = {}) => prisma.teacher.create({ data: {
      name, stammschuleId: school.id, status: 'ACTIVE', schoolYear: '2026/2027', maxWeeklyHours: 28, qualifications: '',
      email: `${key}-${name.toLowerCase().replaceAll(' ', '-')}@example.invalid`, homeLat: 48, homeLng: 11, preferredType: 'BOTH', ...extra,
    } });
    const request = (data: object = {}) => prisma.request.create({ data: {
      schoolId: school.id, date: day('2026-10-05'), hours: 5, weeklyHours: 5, status: 'PENDING', substitutedTeacher: 'Test', qualifications: '', ...data,
    } });
    const assign = (requestId: string, teacherId: string, date: string, data: object = {}) => prisma.assignment.create({ data: {
      requestId, teacherId, date: day(date), hours: 5, status: 'ACCEPTED', lessonHours: '[1,2,3,4,5]', ...data,
    } });
    const mails = async () => (await prisma.emailOutbox.findMany({ where: { schulamtId: office.id } }))
      .map(row => JSON.parse(revealSecret(row.payloadEncrypted!)) as { to: string; subject: string; body: string });
    const cleanup = async () => {
      const teachers = await prisma.teacher.findMany({ where: { stammschuleId: school.id }, select: { id: true, userId: true } });
      const teacherId = { in: teachers.map(item => item.id) };
      await prisma.leavePeriod.deleteMany({ where: { teacherId } });
      await prisma.absence.deleteMany({ where: { teacherId } });
      await prisma.assignment.deleteMany({ where: { teacherId } });
      await prisma.request.deleteMany({ where: { schoolId: school.id } });
      await prisma.teacher.deleteMany({ where: { id: teacherId } });
      await prisma.user.deleteMany({ where: { id: { in: [school.user!.id, ...teachers.flatMap(item => item.userId ?? [])] } } });
      await prisma.school.delete({ where: { id: school.id } });
      await prisma.emailOutbox.deleteMany({ where: { schulamtId: office.id } });
      await prisma.user.delete({ where: { id: office.id } });
    };
    return { office, school, teacher, request, assign, mails, cleanup };
  }

  async function invoke(userId: string, path: string, method: string, body: unknown, handler: (request: Request) => Promise<Response | undefined>) {
    const { signToken } = await import('../src/lib/auth');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const token = await signToken({ id: userId, sessionVersion: 0 });
    const request = new Request(`http://localhost${path}`, {
      method, headers: { cookie: `session_token=${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const pathname = path.split('?')[0];
    const store = createRequestStoreForAPI(request as never, { pathname, search: '' }, [] as never, undefined, undefined, undefined);
    const response = await workAsyncStorage.run({ route: pathname, forceStatic: false, dynamicShouldError: false } as never, () =>
      workUnitAsyncStorage.run(store, () => handler(request)));
    assert.ok(response);
    return response;
  }
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  test('simultaneous leaves of different reserves are all saved', async () => {
    const f = await fixture();
    try {
      const { POST } = await import('../src/app/api/teachers/leave/route');
      const { createLeavePreviewToken } = await import('../src/lib/leavePreviewToken');
      const { normalizeLeaveRange } = await import('../src/lib/leaveService');
      const range = normalizeLeaveRange(day('2026-10-05'), day('2026-10-09'));
      const teachers = await Promise.all(Array.from({ length: 6 }, (_, index) => f.teacher(`Reserve ${index}`)));
      const responses = await Promise.all(teachers.map(teacher => invoke(f.office.id, '/api/teachers/leave', 'POST',
        { teacherId: teacher.id, startDate: '2026-10-05', endDate: '2026-10-09', previewToken: createLeavePreviewToken([teacher.id], range.start, range.end, []) }, POST)));
      assert.deepEqual(responses.map(response => response.status), Array(6).fill(responses[0].status));
      assert.ok(responses[0].ok, await responses[0].text());
      assert.equal(await prisma.leavePeriod.count({ where: { teacherId: { in: teachers.map(teacher => teacher.id) } } }), 6);
    } finally { await f.cleanup(); }
  });

  test('simultaneous cancellations of unrelated needs do not report a false conflict', async () => {
    const f = await fixture();
    try {
      const { PATCH } = await import('../src/app/api/requests/[id]/end/route');
      const teachers = await Promise.all(Array.from({ length: 6 }, (_, index) => f.teacher(`Reserve ${index}`)));
      const requests = await Promise.all(teachers.map(async teacher => {
        const request = await f.request({ status: 'FILLED' });
        await f.assign(request.id, teacher.id, '2026-10-05');
        return request;
      }));
      const responses = await Promise.all(requests.map(request => invoke(f.school.user!.id, `/api/requests/${request.id}/end`, 'PATCH',
        { action: 'CANCEL' }, call => PATCH(call, params(request.id)))));
      assert.deepEqual(responses.map(response => response.status), Array(6).fill(200));
      assert.equal(await prisma.request.count({ where: { schoolId: f.school.id, status: 'CANCELLED' } }), 6);
    } finally { await f.cleanup(); }
  });

  test('a school reset informs reserves, ends running needs and keeps performed work', async () => {
    const f = await fixture();
    try {
      const { POST } = await import('../src/app/api/schools/reset/route');
      const anna = await f.teacher('Anna'), ben = await f.teacher('Ben');
      const future = await f.request({ status: 'FILLED', endDate: day('2026-10-06') });
      await f.assign(future.id, anna.id, '2026-10-05');
      await f.assign(future.id, anna.id, '2026-10-06');
      const open = await f.request({ date: day('2026-09-28') });
      const running = await f.request({ status: 'PARTIALLY_FILLED', date: day('2026-09-28'), isOpenEnded: true });
      const done = await f.assign(running.id, ben.id, '2026-09-29', { actualHours: 4 });
      const upcoming = await f.assign(running.id, ben.id, '2026-10-01');
      const past = await f.request({ status: 'FILLED', date: day('2026-09-21') });
      await f.assign(past.id, anna.id, '2026-09-21');

      const wrong = await invoke(f.school.user!.id, '/api/schools/reset', 'POST', { confirmationName: 'Falsch' }, POST);
      assert.equal(wrong.status, 400);
      const response = await invoke(f.school.user!.id, '/api/schools/reset', 'POST', { confirmationName: f.school.name }, POST);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.deletedRequests, 2);
      assert.equal(body.keptRequests, 2);

      assert.deepEqual((await prisma.request.findMany({ where: { schoolId: f.school.id }, select: { id: true } })).map(item => item.id).sort(), [running.id, past.id].sort());
      assert.equal(await prisma.request.count({ where: { id: { in: [future.id, open.id] } } }), 0);
      const ended = await prisma.request.findUniqueOrThrow({ where: { id: running.id } });
      assert.equal(ended.status, 'ENDED');
      assert.equal(ended.isOpenEnded, false);
      assert.equal(ended.endDate?.toISOString().slice(0, 10), '2026-09-29');
      assert.equal((await prisma.assignment.findUniqueOrThrow({ where: { id: done.id } })).actualHours, 4);
      assert.equal((await prisma.assignment.findUniqueOrThrow({ where: { id: upcoming.id } })).status, 'REJECTED');
      assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: past.id } })).status, 'FILLED', 'finished needs stay untouched');

      const mails = await f.mails();
      const toAnna = mails.filter(mail => mail.to === anna.email), toBen = mails.filter(mail => mail.to === ben.email);
      assert.equal(toAnna.length, 1, 'one message covers all cancelled days');
      assert.match(toAnna[0].body, /5\.10\.2026/);
      assert.match(toAnna[0].body, /6\.10\.2026/);
      assert.doesNotMatch(toAnna[0].body, /21\.09\.2026/);
      assert.equal(toBen.length, 1);
      assert.match(toBen[0].body, /1\.10\.2026/);
    } finally { await f.cleanup(); }
  });

  test('an office reset informs reserves and leaves unapproved registrations pending', async () => {
    const f = await fixture();
    try {
      const { POST } = await import('../src/app/api/reset/route');
      await prisma.user.update({ where: { id: f.office.id }, data: { password: await bcrypt.hash('office password', 4) } });
      const active = await f.teacher('Anna'), sick = await f.teacher('Ben', { status: 'LEAVE' }), pending = await f.teacher('Carla', { status: 'PENDING' });
      const request = await f.request({ status: 'FILLED' });
      await f.assign(request.id, active.id, '2026-10-05');
      const response = await invoke(f.office.id, '/api/reset', 'POST', { confirmationPhrase: 'RESET', password: 'office password' }, POST);
      assert.equal(response.status, 200, await response.text());
      const status = async (id: string) => (await prisma.teacher.findUniqueOrThrow({ where: { id } })).status;
      assert.equal(await status(sick.id), 'ACTIVE');
      assert.equal(await status(pending.id), 'PENDING');
      assert.equal(await prisma.request.count({ where: { schoolId: f.school.id } }), 0);
      assert.deepEqual((await f.mails()).map(mail => mail.to), [active.email]);
    } finally { await f.cleanup(); }
  });

  test('withdrawing a refusal cannot reopen an ended need', async () => {
    const f = await fixture();
    try {
      const { DELETE } = await import('../src/app/api/requests/[id]/unfilled/route');
      const unfilledDays = JSON.stringify([{ date: '2026-10-05', reason: 'Keine Reserve', decidedAt: new Date().toISOString() }]);
      const request = await f.request({ status: 'ENDED', date: day('2026-09-28'), endDate: day('2026-10-06'), endedAt: new Date(), unfilledDays });
      const response = await invoke(f.office.id, `/api/requests/${request.id}/unfilled`, 'DELETE', { date: '2026-10-05' }, call => DELETE(call, params(request.id)));
      assert.equal(response.status, 409);
      const saved = await prisma.request.findUniqueOrThrow({ where: { id: request.id } });
      assert.equal(saved.status, 'ENDED');
      assert.equal(saved.unfilledDays, unfilledDays);
    } finally { await f.cleanup(); }
  });

  test('after a reported return, notes and lessons of the remaining days stay editable', async () => {
    const f = await fixture();
    try {
      const { commitRequestChange, RequestChangeConflict } = await import('../src/lib/requestChangeService');
      const user = { id: f.school.user!.id, role: 'SCHOOL', schoolId: f.school.id };
      const returning = await f.request({ date: day('2026-09-28'), endDate: day('2026-10-02'), endedAt: new Date() });
      await commitRequestChange(user, returning.id, { action: 'COMMENT', comments: 'Neuer Treffpunkt', previous: null } as never);
      await commitRequestChange(user, returning.id, { action: 'PROPOSE', date: '2026-10-02', lessons: [1, 2], previous: null } as never);
      assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: returning.id } })).comments, 'Neuer Treffpunkt');
      await assert.rejects(commitRequestChange(user, returning.id, { action: 'PROPOSE', date: '2026-10-05', lessons: [1], previous: null } as never), RequestChangeConflict);
      const over = await f.request({ date: day('2026-09-21'), endDate: day('2026-09-29'), endedAt: new Date() });
      await assert.rejects(commitRequestChange(user, over.id, { action: 'COMMENT', comments: 'Zu spät', previous: null } as never), /bereits abgeschlossen/);
    } finally { await f.cleanup(); }
  });

  test('creating and editing a reserve validates e-mail, weekly hours and school year', async () => {
    const f = await fixture();
    try {
      const { POST } = await import('../src/app/api/teachers/route');
      const { PATCH } = await import('../src/app/api/teachers/[id]/route');
      const data = {
        name: 'Neu', email: f.school.user!.email, password: 'ein langes Passwort', stammschuleId: f.school.id, maxWeeklyHours: 20,
        qualifications: '', qualificationType: 'TEACHER_GS', canTeachSports: false, schedule: null, address: 'Weg 1', postalCode: '86399',
        homeLat: 48, homeLng: 11, preferredType: 'BOTH', schoolYear: '2026/2027',
      };
      const create = (over: object) => invoke(f.office.id, '/api/teachers', 'POST', { ...data, ...over }, POST);
      const duplicate = await create({});
      assert.equal(duplicate.status, 409);
      assert.match((await duplicate.json()).error, /bereits von einem anderen Benutzer/);
      assert.equal((await create({ email: 'neu@example.invalid', schoolYear: '2026-27' })).status, 400);
      assert.equal(await prisma.teacher.count({ where: { stammschuleId: f.school.id } }), 0);

      const teacher = await f.teacher('Anna');
      const update = (maxWeeklyHours: unknown) => invoke(f.office.id, `/api/teachers/${teacher.id}`, 'PATCH', { maxWeeklyHours }, call => PATCH(call, params(teacher.id)));
      for (const invalid of [0, -5, 'abc', 61]) assert.equal((await update(invalid)).status, 400, String(invalid));
      assert.equal((await update('12')).status, 200);
      assert.equal((await prisma.teacher.findUniqueOrThrow({ where: { id: teacher.id } })).maxWeeklyHours, 12);
    } finally { await f.cleanup(); }
  });

  test('the monthly overview keeps name and title on the page when the table is long', async () => {
    const f = await fixture('Grund- und Mittelschule Sankt Bonifatius an der Oberen Hauptstraße, Oberdorferstraße 123, 86399 Bobingen');
    try {
      const { GET } = await import('../src/app/api/teachers/[id]/export-monthly/route');
      await prisma.schulamtProfile.create({ data: {
        userId: f.office.id, headerText: 'Schulamt', returnAddress: 'Weg 1', contactAddress: 'Weg 1', contactPerson: 'Test', city: 'Augsburg',
        amtsleitungName: 'Erika Beispielname', amtsleitungTitle: 'Schulamtsdirektorin',
      } });
      const teacher = await f.teacher('Anna');
      const request = await f.request({ status: 'FILLED', date: day('2026-11-02'), endDate: day('2026-11-30') });
      for (let date = 2; date <= 30; date++) {
        const key = `2026-11-${String(date).padStart(2, '0')}`;
        if ([0, 6].includes(day(key).getUTCDay())) continue;
        await f.assign(request.id, teacher.id, key);
      }
      const path = `/api/teachers/${teacher.id}/export-monthly?month=2026-11`;
      const response = await invoke(f.office.id, path, 'GET', undefined, call => GET(call, params(teacher.id)));
      assert.equal(response.status, 200);
      const pdf = Buffer.from(await response.arrayBuffer()).toString('latin1');
      for (const text of ['Erika Beispielname', 'Schulamtsdirektorin']) {
        const position = [...pdf.matchAll(new RegExp(`([\\d.-]+) ([\\d.-]+) Td\\n\\(${text}\\)`, 'g'))];
        assert.equal(position.length, 1, `${text} appears once`);
        assert.ok(Number(position[0][2]) > 25, `${text} must stay on the page, got y=${position[0][2]}`);
      }
      const pages = pdf.split(/\/Type \/Page\n/).slice(1);
      const closing = pages.find(page => page.includes('(Erika Beispielname)'));
      assert.ok(closing?.includes('30.11.2026'), 'the last table rows accompany the signature');
    } finally {
      await prisma.schulamtProfile.deleteMany({ where: { userId: f.office.id } });
      await f.cleanup();
    }
  });
}
