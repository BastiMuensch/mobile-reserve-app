import './fixtures/fixedSchoolDay.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
import { PrismaClient } from '@prisma/client';

if (!globalThis.AsyncLocalStorage) globalThis.AsyncLocalStorage = AsyncLocalStorage;
const url = process.env.TEST_DATABASE_URL;
if (!url) {
  test('private request urgency note integration', { skip: 'TEST_DATABASE_URL not configured' }, () => {});
} else {
  assert.match(decodeURIComponent(new URL(url).pathname), /(?:^|[_-])test(?:[_-]|$)/i);
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET ??= 'urgency-integration-test-secret';
  process.env.SMTP_ENCRYPTION_KEY = Buffer.alloc(32, 19).toString('base64');
  process.env.NOTIFICATION_SUPPRESSED = 'true';
  const db = new PrismaClient({ datasources: { db: { url } } });

  test('activation, persistence, role isolation, notifications, backup and retention of urgency notes', async t => {
    const hook = registerHooks({ resolve: (specifier, context, next) => next(specifier === 'server-only' ? 'next/dist/compiled/server-only/empty.js' : specifier, context) });
    t.after(() => hook.deregister());
    const { POST, GET } = await import('../src/app/api/requests/route');
    const { GET: readMessage, PATCH: editMessage } = await import('../src/app/api/requests/[id]/message/route');
    const { GET: readHistory } = await import('../src/app/api/requests/[id]/history/route');
    const { GET: requestOptions } = await import('../src/app/api/school/request-options/route');
    const { POST: saveProfile, GET: getProfile } = await import('../src/app/api/schulamt/profile/route');
    const { GET: assignments } = await import('../src/app/api/teachers/[id]/assignments/route');
    const { PATCH: confirm } = await import('../src/app/api/assignments/[id]/status/route');
    const { POST: restore } = await import('../src/app/api/backup/import/route');
    const { generateBackupData } = await import('../src/lib/backup');
    const { enqueueAssignmentEmailsInTransaction } = await import('../src/lib/assignService');
    const { revealSecret } = await import('../src/lib/secrets');
    const { runGdprCleanup } = await import('../src/lib/dataRetention');
    const { signToken } = await import('../src/lib/auth');
    const { getCurrentSchoolYear } = await import('../src/lib/schoolYear');
    const { toLocalDateInputValue } = await import('../src/lib/dateKey');
    const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external');
    const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external');
    const { createRequestStoreForAPI } = await import('next/dist/server/async-storage/request-store');
    const users: string[] = [];
    let schoolId: string | undefined;
    const user = async (role: string, schoolId?: string) => {
      const result = await db.user.create({ data: { email: `${randomUUID()}@urgency.test`, password: 'test', role, schoolId } });
      users.push(result.id);
      return result;
    };
    const invoke = async (handler: (req: Request) => Promise<Response>, userId: string, method: string, body?: unknown) => {
      const pathname = '/api/urgency-test';
      const request = new Request(`http://localhost${pathname}`, {
        method, headers: { cookie: `session_token=${await signToken({ id: userId, sessionVersion: 0 })}`, 'content-type': 'application/json', 'x-forwarded-for': randomUUID() },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const store = createRequestStoreForAPI(request as never, { pathname, search: '' }, [] as never, undefined, undefined, undefined);
      return workAsyncStorage.run({ route: pathname, forceStatic: false, dynamicShouldError: false } as never, () => workUnitAsyncStorage.run(store, () => handler(request)));
    };
    try {
      const office = await user('SCHULAMT');
      const foreignOffice = await user('SCHULAMT');
      const teacherUser = await user('TEACHER');
      const school = await db.school.create({ data: { name: 'Testschule Dringlichkeit', address: 'Testweg 1', type: 'GRUNDSCHULE', schulamtId: office.id, generalInfo: 'Schulprofil wird weiterhin übertragen' } });
      schoolId = school.id;
      const schoolUser = await user('SCHOOL', school.id);
      assert.deepEqual(await (await invoke(requestOptions, schoolUser.id, 'GET')).json(), { requestUrgencyNoteEnabled: false, specialistFields: [] }, 'missing office profile leaves the feature disabled');
      const profile = await db.schulamtProfile.create({ data: { userId: office.id, mailProvider: 'NONE' } });
      assert.equal(profile.requestUrgencyNoteEnabled, false, 'existing and new offices must opt in');
      await db.schulamtProfile.create({ data: { userId: foreignOffice.id, requestUrgencyNoteEnabled: true } });
      assert.deepEqual(await (await invoke(requestOptions, schoolUser.id, 'GET')).json(), { requestUrgencyNoteEnabled: false, specialistFields: [] }, 'another office cannot activate the option for this school');
      assert.equal((await invoke(requestOptions, teacherUser.id, 'GET')).status, 403);
      assert.equal((await invoke(requestOptions, office.id, 'GET')).status, 403);
      const teacher = await db.teacher.create({ data: {
        name: 'Testreserve', userId: teacherUser.id, stammschuleId: school.id, schoolYear: getCurrentSchoolYear(),
        maxWeeklyHours: 28, qualifications: 'Grundschule', preferredType: 'BOTH', homeLat: 48, homeLng: 11, status: 'ACTIVE', postalCode: '80331',
      } });
      const body = { schoolId, date: toLocalDateInputValue(), startHour: 1, hours: 4, substitutedTeacher: 'Testperson', className: '3a', comments: 'Treffpunkt Sekretariat', idempotencyKey: randomUUID() };
      const note = 'Die Aufsicht ist ohne Vertretung nicht gesichert.';
      assert.equal((await invoke(POST, schoolUser.id, 'POST', { ...body, hasUrgencyNote: true, urgencyNote: note })).status, 403);
      const profileInput = {
        headerText: 'Test-Schulamt', returnAddress: 'Testadresse', contactAddress: 'Testadresse', contactPerson: 'Testperson',
        city: 'Teststadt', amtsleitungName: 'Testleitung', amtsleitungTitle: 'Schulamtsleitung', documentSubject: 'Testbetreff',
        documentIntro: 'Testeinleitung', documentClosing: 'Testgruß', mailProvider: 'NONE', requestUrgencyNoteEnabled: true,
      };
      assert.equal((await invoke(saveProfile, schoolUser.id, 'POST', profileInput)).status, 403);
      assert.equal((await invoke(saveProfile, office.id, 'POST', { ...profileInput, requestUrgencyNoteEnabled: 'true' })).status, 400);
      assert.equal((await invoke(saveProfile, office.id, 'POST', profileInput)).status, 200);
      assert.equal((await (await invoke(getProfile, office.id, 'GET')).json()).requestUrgencyNoteEnabled, true);
      assert.deepEqual(await (await invoke(requestOptions, schoolUser.id, 'GET')).json(), { requestUrgencyNoteEnabled: true, specialistFields: [] });
      assert.equal((await invoke(saveProfile, office.id, 'POST', { ...profileInput, requestUrgencyNoteEnabled: undefined })).status, 200);
      assert.equal((await db.schulamtProfile.findUniqueOrThrow({ where: { userId: office.id } })).requestUrgencyNoteEnabled, true, 'older profile clients preserve the choice');
      for (const urgencyNote of [undefined, '', ' \n ']) {
        assert.equal((await invoke(POST, schoolUser.id, 'POST', { ...body, hasUrgencyNote: true, urgencyNote })).status, 400);
      }
      assert.equal(await db.request.count({ where: { schoolId } }), 0);
      const urgentBody = { ...body, hasUrgencyNote: true, urgencyNote: `  ${note}  ` };
      const created = await invoke(POST, schoolUser.id, 'POST', urgentBody);
      assert.equal(created.status, 201);
      const saved = await created.json();
      assert.equal(saved.urgencyNote, note);
      assert.equal(saved.className, '3a');
      const persisted = await db.request.findUniqueOrThrow({ where: { id: saved.id } });
      assert.equal(persisted.urgencyNote, note);
      assert.equal(persisted.className, '3a');
      const readOwnMessage = (req: Request) => readMessage(req, { params: Promise.resolve({ id: saved.id }) });
      const changeOwnMessage = (req: Request) => editMessage(req, { params: Promise.resolve({ id: saved.id }) });
      assert.equal((await (await invoke(readOwnMessage, schoolUser.id, 'GET')).json()).note, note, 'author school can read its own note through the dedicated route');
      assert.equal((await invoke(readOwnMessage, teacherUser.id, 'GET')).status, 403);
      assert.equal((await invoke(readOwnMessage, foreignOffice.id, 'GET')).status, 403);
      assert.equal((await invoke(changeOwnMessage, office.id, 'PATCH', { note: 'Office edit', previousNote: note })).status, 403);
      assert.equal((await invoke(changeOwnMessage, schoolUser.id, 'PATCH', { note: 'x'.repeat(2001), previousNote: note })).status, 400);
      const competingEdits = await Promise.all(['Ergänzung A', 'Ergänzung B'].map(text => invoke(changeOwnMessage, schoolUser.id, 'PATCH', { note: text, previousNote: note })));
      assert.deepEqual(competingEdits.map(response => response.status).sort(), [200, 409], 'concurrent edits must not silently overwrite one another');
      const edited = (await (await invoke(readOwnMessage, schoolUser.id, 'GET')).json()).note;
      assert.equal((await invoke(changeOwnMessage, schoolUser.id, 'PATCH', { note, previousNote: edited })).status, 200);

      assert.equal((await (await invoke(POST, schoolUser.id, 'POST', urgentBody)).json()).idempotentReplay, true);
      assert.equal((await invoke(POST, schoolUser.id, 'POST', { ...urgentBody, urgencyNote: 'Geändert' })).status, 409);
      for (const hasUrgencyNote of [undefined, false]) {
        const disabled = await invoke(POST, schoolUser.id, 'POST', { ...body, idempotencyKey: randomUUID(), hasUrgencyNote, urgencyNote: note });
        assert.equal(disabled.status, 201);
        assert.equal((await disabled.json()).urgencyNote, null, 'inactive text must not be persisted');
      }
      assert.equal((await (await invoke(GET, office.id, 'GET')).json()).find((row: { id: string }) => row.id === saved.id).urgencyNote, note);
      const schoolRequests = await (await invoke(GET, schoolUser.id, 'GET')).json();
      assert.ok(schoolRequests.length > 0);
      assert.ok(schoolRequests.every((row: object) => !Object.hasOwn(row, 'urgencyNote')));
      assert.ok(!JSON.stringify(schoolRequests).includes(note), 'school request responses never expose the office-only message');
      // The list only signals that a message exists, so the school sees its message entry even after the office disables messages.
      assert.equal(schoolRequests.find((row: { id: string }) => row.id === saved.id).hasSchoolOfficeMessage, true);
      assert.ok(schoolRequests.filter((row: { id: string }) => row.id !== saved.id).every((row: { hasSchoolOfficeMessage?: boolean }) => typeof row.hasSchoolOfficeMessage === 'boolean'));
      assert.deepEqual(await (await invoke(GET, foreignOffice.id, 'GET')).json(), []);
      assert.equal((await invoke(GET, teacherUser.id, 'GET')).status, 401);
      assert.equal((await invoke(saveProfile, office.id, 'POST', { ...profileInput, requestUrgencyNoteEnabled: false })).status, 200);
      assert.deepEqual(await (await invoke(requestOptions, schoolUser.id, 'GET')).json(), { requestUrgencyNoteEnabled: false, specialistFields: [] });
      assert.ok(!(await (await invoke(GET, schoolUser.id, 'GET')).text()).includes(note), 'disabling the feature does not expose old notes to schools');
      assert.equal((await (await invoke(readOwnMessage, schoolUser.id, 'GET')).json()).note, note, 'author can still read a message after deactivation');
      assert.equal((await invoke(changeOwnMessage, schoolUser.id, 'PATCH', { note: 'Disabled update', previousNote: note })).status, 403);
      assert.equal((await invoke(POST, schoolUser.id, 'POST', { ...urgentBody, idempotencyKey: randomUUID() })).status, 403, 'a stale or manipulated school form cannot bypass deactivation');
      const ordinaryRequest = await invoke(POST, schoolUser.id, 'POST', { ...body, idempotencyKey: randomUUID(), hasUrgencyNote: false, urgencyNote: note });
      assert.equal(ordinaryRequest.status, 201);
      assert.equal((await ordinaryRequest.json()).urgencyNote, null);
      assert.equal((await invoke(saveProfile, office.id, 'POST', profileInput)).status, 200);

      const assignment = await db.assignment.create({ data: { requestId: saved.id, teacherId: teacher.id, date: new Date(body.date), hours: 4 } });
      const history = (req: Request) => assignments(req, { params: Promise.resolve({ id: teacher.id }) });
      const nextDay = new Date(`${body.date}T12:00:00Z`); nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const requestHistory = (req: Request) => readHistory(new Request(`${req.url}?before=${toLocalDateInputValue(nextDay)}`), { params: Promise.resolve({ id: saved.id }) });
      assert.equal((await invoke(requestHistory, teacherUser.id, 'GET')).status, 403);
      assert.equal((await invoke(requestHistory, foreignOffice.id, 'GET')).status, 403);
      const historyResult = await invoke(requestHistory, office.id, 'GET');
      assert.equal(historyResult.status, 200);
      const historyBody = await historyResult.json();
      assert.deepEqual(historyBody.entries.map((entry: { id: string }) => entry.id), [assignment.id]);
      assert.ok(!JSON.stringify(historyBody).includes(note), 'history returns only assignment details');

      const teacherRows = await (await invoke(history, teacherUser.id, 'GET')).json();
      assert.equal(teacherRows[0].request.comments, body.comments);
      assert.equal(teacherRows[0].request.school.generalInfo, school.generalInfo);
      assert.equal(Object.hasOwn(teacherRows[0].request, 'urgencyNote'), false);
      assert.ok(!JSON.stringify(teacherRows).includes(note));
      assert.equal((await (await invoke(history, office.id, 'GET')).json())[0].request.urgencyNote, note);
      assert.equal((await invoke(history, foreignOffice.id, 'GET')).status, 403);
      const confirmation = await invoke(req => confirm(req, { params: Promise.resolve({ id: assignment.id }) }), teacherUser.id, 'PATCH', { status: 'ACCEPTED' });
      assert.equal(confirmation.status, 200);
      assert.ok(!(await confirmation.text()).includes(note));

      await db.schulamtProfile.update({ where: { userId: office.id }, data: { mailProvider: 'SMTP' } });
      const loaded = await db.request.findUniqueOrThrow({ where: { id: saved.id }, include: { school: { include: { user: true } } } });
      await db.$transaction(tx => enqueueAssignmentEmailsInTransaction(tx, { teacher: { ...teacher, email: teacherUser.email }, request: loaded, entries: [{ date: body.date, hours: 4 }], schulamtId: office.id }));
      const mails = await db.emailOutbox.findMany({ where: { schulamtId: office.id } });
      assert.ok(mails.length > 0);
      for (const mail of mails) assert.ok(!revealSecret(mail.payloadEncrypted!).includes(note), 'email and calendar attachments must not contain private notes');

      const backup = await generateBackupData(office.id);
      assert.equal(backup.data.profile?.requestUrgencyNoteEnabled, true);
      assert.equal(backup.data.requests.find(row => row.id === saved.id)?.urgencyNote, note);
      assert.equal(backup.data.requests.find(row => row.id === saved.id)?.className, '3a');
      const restored = await invoke(restore, office.id, 'POST', backup);
      assert.equal(restored.status, 200, await restored.text());
      const restoredRequest = await db.request.findUniqueOrThrow({ where: { id: saved.id } });
      assert.equal(restoredRequest.urgencyNote, note);
      assert.equal(restoredRequest.className, '3a');
      assert.equal((await db.schulamtProfile.findUniqueOrThrow({ where: { userId: office.id } })).requestUrgencyNoteEnabled, true);
      delete (backup.data.profile as { requestUrgencyNoteEnabled?: boolean }).requestUrgencyNoteEnabled;
      const legacyRestore = await invoke(restore, office.id, 'POST', backup);
      assert.equal(legacyRestore.status, 200, await legacyRestore.text());
      assert.equal((await db.schulamtProfile.findUniqueOrThrow({ where: { userId: office.id } })).requestUrgencyNoteEnabled, false, 'legacy backups leave the feature disabled');

      const oldDate = new Date(); oldDate.setDate(oldDate.getDate() - 45);
      await db.request.update({ where: { id: saved.id }, data: { date: oldDate } });
      // The completed demand and its retained work must both be outside the retention window.
      await db.assignment.update({ where: { id: assignment.id }, data: { date: oldDate } });
      const ongoing = await db.request.create({ data: { schoolId, date: oldDate, isOpenEnded: true, hours: 1, substitutedTeacher: 'Test', qualifications: '', status: 'PENDING', urgencyNote: note } });
      await runGdprCleanup();
      assert.equal((await db.request.findUniqueOrThrow({ where: { id: saved.id } })).urgencyNote, null);
      assert.equal((await db.request.findUniqueOrThrow({ where: { id: ongoing.id } })).urgencyNote, note);
    } finally {
      await db.emailOutbox.deleteMany({ where: { schulamtId: { in: users } } });
      if (schoolId) {
        await db.assignment.deleteMany({ where: { request: { schoolId } } });
        await db.request.deleteMany({ where: { schoolId } });
        await db.teacher.deleteMany({ where: { stammschuleId: schoolId } });
        await db.user.deleteMany({ where: { schoolId } });
        await db.school.delete({ where: { id: schoolId } });
      }
      await db.user.deleteMany({ where: { id: { in: users } } });
      await db.$disconnect();
      const { prisma } = await import('../src/lib/prisma'); await prisma.$disconnect();
    }
  });
}
