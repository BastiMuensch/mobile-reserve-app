import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SchoolAssignmentTimeline } from '../src/components/school/SchoolRequestsList';
import { buildAssignmentTimeline, formatTimelineRange } from '../src/lib/schoolAssignmentTimeline';
import { toLocalDateInputValue } from '../src/lib/dateKey';
import { openRequest, teacher } from './fixtures/uiRegressionData';
import type { AssignmentData, TeacherData } from '../src/types/models';

const anna: TeacherData = { ...teacher, id: 'anna', name: 'Anna Berg' };
const zora: TeacherData = { ...teacher, id: 'zora', name: 'Zora Acker' };
let n = 0;
const day = (person: TeacherData, dateKey: string, extra: Partial<AssignmentData> = {}): AssignmentData => ({
  id: `a${++n}`, requestId: openRequest.id, teacherId: person.id, teacher: person,
  date: `${dateKey}T00:00:00.000Z`, hours: 6, lessonHours: '[1,2,3,4,5,6]', status: 'ACCEPTED', ...extra,
});

test('timeline mixes reserves by date, splits past and upcoming, and orders reserves by their next day', () => {
  // Mo 23.11.–Fr 4.12.2026: Zora Di/Do, Anna Mo/Mi/Fr; "heute" ist Mi 2.12.
  const assignments = [
    day(zora, '2026-11-24'), day(zora, '2026-11-26'), day(zora, '2026-12-01'), day(zora, '2026-12-03'),
    day(anna, '2026-11-23'), day(anna, '2026-11-25'), day(anna, '2026-11-27'), day(anna, '2026-12-02'), day(anna, '2026-12-04'),
    day(anna, '2026-11-30', { status: 'CANCELLED' }), day(zora, '2026-12-08', { status: 'REJECTED' }),
  ];
  const timeline = buildAssignmentTimeline(assignments, '2026-12-02');
  assert.deepEqual(timeline.past.map(d => `${d.dateKey.slice(5)} ${d.name}`), [
    '11-23 Anna Berg', '11-24 Zora Acker', '11-25 Anna Berg', '11-26 Zora Acker', '11-27 Anna Berg', '12-01 Zora Acker',
  ]);
  assert.deepEqual(timeline.upcoming.map(d => `${d.dateKey.slice(5)} ${d.name}`), ['12-02 Anna Berg', '12-03 Zora Acker', '12-04 Anna Berg']);
  assert.deepEqual(timeline.people.map(p => [p.name, p.weekdays.join(','), p.firstDateKey, p.lastDateKey, p.days, p.nextDateKey]), [
    ['Anna Berg', 'Mo,Mi,Fr', '2026-11-23', '2026-12-04', 5, '2026-12-02'],
    ['Zora Acker', 'Di,Do', '2026-11-24', '2026-12-03', 4, '2026-12-03'],
  ]);
});

test('reserves without upcoming days follow those still coming; same day sorts by name', () => {
  const timeline = buildAssignmentTimeline([
    day(anna, '2026-11-02'), day(zora, '2026-12-10'), day(anna, '2026-12-10'),
  ], '2026-12-05');
  assert.deepEqual(timeline.upcoming.map(d => d.name), ['Anna Berg', 'Zora Acker']);
  const early = buildAssignmentTimeline([day(anna, '2026-11-02'), day(zora, '2026-12-10')], '2026-12-05');
  assert.deepEqual(early.people.map(p => p.name), ['Zora Acker', 'Anna Berg']);
});

test('ranges show the year only across a year change', () => {
  assert.equal(formatTimelineRange('2026-11-24', '2026-12-18'), '24.11.–18.12.');
  assert.equal(formatTimelineRange('2026-12-21', '2027-01-15'), '21.12.26–15.01.27');
  assert.equal(formatTimelineRange('2026-11-24', '2026-11-24'), '24.11.');
});

const shift = (key: string, days: number) => new Date(Date.parse(`${key}T00:00:00.000Z`) + days * 86400000).toISOString().slice(0, 10);

test('several reserves: summary per person, names per day, past days folded, today marked', () => {
  const today = toLocalDateInputValue();
  const html = renderToStaticMarkup(createElement(SchoolAssignmentTimeline, { assignments: [
    day(zora, shift(today, -2)), day(anna, shift(today, -1)), day(anna, today), day(zora, shift(today, 1)),
  ] }));
  assert.match(html, /<details[^>]*><summary[^>]*>[^]*Anna Berg[^]*Zora Acker/, 'next reserve first');
  assert.match(html, /2 vergangene Tage anzeigen/);
  assert.ok(html.indexOf('vergangene Tage') < html.indexOf('Ab heute'));
  const upcoming = html.slice(html.indexOf('Ab heute'));
  assert.ok(upcoming.indexOf(`dateTime="${today}"`) < upcoming.indexOf(`dateTime="${shift(today, 1)}"`));
  assert.match(upcoming, new RegExp(`dateTime="${today}"[^]*?heute[^]*?Anna Berg`));
  assert.match(upcoming, new RegExp(`dateTime="${shift(today, 1)}"[^]*?Zora Acker`));
  assert.equal((html.match(/>heute</g) ?? []).length, 1);
});

test('a single reserve shows contact directly and no name per day; only past days are listed openly', () => {
  const today = toLocalDateInputValue();
  const html = renderToStaticMarkup(createElement(SchoolAssignmentTimeline, { assignments: [
    day(anna, shift(today, -8)), day(anna, shift(today, -6)),
  ] }));
  assert.doesNotMatch(html, /<details/);
  assert.doesNotMatch(html, /vergangene Tage anzeigen|Ab heute/);
  assert.equal((html.match(/Anna Berg/g) ?? []).length, 1);
  assert.match(html, /2 Tage/);
  assert.equal((html.match(/<time /g) ?? []).length, 2);
});
