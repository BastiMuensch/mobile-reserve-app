import assert from 'node:assert/strict';
import test from 'node:test';
import { countLabel } from '../src/lib/countLabel';
import { continueSalutation } from '../src/lib/deploymentProof';
import { errorMessage, OFFLINE_MESSAGE } from '../src/lib/errorMessage';
import { EMAIL_NOT_CONFIGURED_WARNING, joinNotificationWarnings, reserveNotificationWarnings } from '../src/lib/notificationWarnings';
import { pageTitle } from '../src/lib/pageTitles';
import { createRateLimiter } from '../src/lib/rateLimit';
import { nextTeachingDay } from '../src/lib/schoolCalendar';
import { latestRequestDateKey } from '../src/lib/schoolYear';
import { phoneSchema } from '../src/lib/teacherSelfProfile';

test('successful logins give back only their own attempt on a shared address', () => {
  const limiter = createRateLimiter({ windowMs: 60_000, maxAttempts: 2 });
  for (let login = 0; login < 10; login++) {
    assert.equal(limiter.check('school').success, true);
    limiter.refund('school');
  }
  limiter.check('school');
  limiter.check('school');
  assert.equal(limiter.check('school').success, false);
  limiter.refund('school');
  assert.equal(limiter.check('school').success, false, 'failed attempts stay counted');
  limiter.refund('unknown');
  assert.equal(limiter.check('unknown').remaining, 1, 'an unknown key gains no credit');
});

test('requests reach at most to the end of the next school year', () => {
  assert.equal(latestRequestDateKey('2026-12-30'), '2028-08-31');
  assert.equal(latestRequestDateKey('2026-08-31'), '2027-08-31');
  assert.equal(latestRequestDateKey('2026-09-01'), '2028-08-31');
});

test('the suggested day skips weekends and Bavarian holidays', () => {
  assert.equal(nextTeachingDay('2026-11-09'), '2026-11-09');
  assert.equal(nextTeachingDay('2026-11-14'), '2026-11-16');
  assert.equal(nextTeachingDay('2026-12-30'), '2027-01-11');
});

test('notification warnings appear once and reserves see no setup hints', () => {
  assert.equal(joinNotificationWarnings(['A', 'B'], 'A', null, undefined), 'A B');
  assert.equal(joinNotificationWarnings([], undefined), undefined);
  assert.equal(reserveNotificationWarnings([EMAIL_NOT_CONFIGURED_WARNING]), undefined);
  assert.equal(reserveNotificationWarnings(['Eine E-Mail ging nicht hinaus. Bitte den E-Mail-Ausgang prüfen.']), 'Eine E-Mail ging nicht hinaus.');
});

test('connection errors are explained in German while own messages stay unchanged', () => {
  assert.equal(errorMessage(new TypeError('Failed to fetch'), 'Fehler'), OFFLINE_MESSAGE);
  assert.equal(errorMessage(new SyntaxError('Unexpected token <'), 'Fehler'), 'Fehler');
  assert.match(errorMessage(new DOMException('signal timed out', 'TimeoutError'), 'Fehler'), /dauert zu lange/);
  assert.equal(errorMessage(new Error('Bereits vergeben.'), 'Fehler'), 'Bereits vergeben.');
  assert.equal(errorMessage('unbekannt', 'Fehler'), 'Fehler');
});

test('counts, page titles and the letter opening read naturally', () => {
  assert.equal(countLabel(1, 'Tag', 'Tage'), '1 Tag');
  assert.equal(countLabel(0, 'Tag', 'Tage'), '0 Tage');
  assert.match(pageTitle('/', 'SCHOOL') ?? '', /^Bedarfe & Vertretungen – /);
  assert.match(pageTitle('/') ?? '', /^Anmeldung – /);
  assert.equal(pageTitle('/gibt-es-nicht', 'SCHOOL'), null);
  assert.match(continueSalutation('Zur Verwendung als mobile Reserve weise ich Sie zu.'), /^zur Verwendung/);
  assert.equal(continueSalutation('Ich weise Sie zu.'), 'Ich weise Sie zu.');
});

test('phone numbers keep their notation but reject other text', () => {
  for (const value of ['', '089 12345', '+49 (0)8141 / 519-0']) assert.equal(phoneSchema.safeParse(value).success, true, value);
  for (const value of ['abc', '12', 'keine']) assert.equal(phoneSchema.safeParse(value).success, false, value);
});
