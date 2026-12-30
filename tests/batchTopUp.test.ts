import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBatchProposal, type BatchInput, type BatchTeacher } from '../src/lib/batchMatching';

const school = { id: 'school', name: 'Grundschule', latitude: 48, longitude: 11 };
const request = {
  id: 'need', schoolId: school.id, date: '2026-11-09', hours: 6, startHour: 1, weeklyHours: 6, qualifications: '',
  requestedSchoolType: 'GRUNDSCHULE', schoolType: 'GRUNDSCHULE', substitutedTeacher: 'Test', status: 'PENDING',
};
const teacher = (id: string, lessons: number[]): BatchTeacher => ({
  id, name: id, status: 'ACTIVE', stammschuleId: 'other', qualificationType: 'TEACHER_GS', qualifications: 'Grundschule',
  schoolYear: '2026/2027', preferredType: 'BOTH', maxWeeklyHours: 28, homeLat: 48, homeLng: 11,
  isPartTime: true, schedule: JSON.stringify({ '1': lessons }),
});
const early = teacher('early', [1, 2, 3]), late = teacher('late', [4, 5, 6]);
const input = (over: Partial<BatchInput>): BatchInput => ({
  schools: [school], requests: [request], teachers: [early, late], absences: [], leavePeriods: [],
  today: new Date('2026-11-09T05:00:00Z'), until: '2026-11-09', ...over,
});

test('two part-time reserves share one day with disjoint lessons in a single run', () => {
  const [result] = buildBatchProposal(input({}));
  assert.deepEqual(result.proposals[0].segments.map(segment => [segment.teacherId, segment.entries[0].lessonHours]),
    [['early', '[1,2,3]'], ['late', '[4,5,6]']]);
  assert.equal(result.coverage.assignedHours, 6);
  assert.equal(result.coverage.filledRequests, 1);
  assert.ok(result.proposals[0].segments.every(segment => segment.alternatives.length === 0), 'neither reserve can replace the other');
});

test('a shared day survives a recalculation with the selection kept', () => {
  const segments = buildBatchProposal(input({}))[0].proposals[0].segments;
  const retainedItems = [{ requestId: 'need', segments: segments.map(({ teacherId, entries }) => ({
    teacherId, entries: entries.map(({ date, hours }) => ({ date, hours })),
  })) }] as unknown as BatchInput['retainedItems'];
  const [result] = buildBatchProposal(input({ retainedItems }));
  assert.deepEqual(result.proposals[0].segments.map(segment => segment.entries[0].lessonHours), ['[1,2,3]', '[4,5,6]']);
  assert.equal(result.coverage.assignedHours, 6);
  assert.throws(() => buildBatchProposal(input({ retainedItems, reserveShortageMode: true })), /denselben Tag mehrfach/);
});

test('topping up never adds overtime, double-books a reserve or overrides the shortage mode', () => {
  const overtime = buildBatchProposal(input({ teachers: [early, { ...late, maxWeeklyHours: 2 }] }))[0].proposals[0];
  assert.equal(overtime.coverage.assignedHours, 3);
  const alone = buildBatchProposal(input({ teachers: [early] }))[0].proposals[0];
  assert.deepEqual(alone.segments.map(segment => segment.teacherId), ['early']);
  const shortage = buildBatchProposal(input({ reserveShortageMode: true }))[0].proposals[0];
  assert.equal(shortage.segments.length, 1);
  assert.equal(shortage.coverage.cancelledHours, 3);
});

test('another open need is served before a partly covered day is topped up', () => {
  const [result] = buildBatchProposal(input({
    requests: [request, { ...request, id: 'late-need', hours: 3, startHour: 4, weeklyHours: 3 }],
  }));
  assert.deepEqual(result.proposals.map(proposal => proposal.segments.length), [1, 1]);
  assert.equal(result.unfillable.length, 0);
});

test('a missing map point is named as the reason instead of a missing reserve', () => {
  const [result] = buildBatchProposal(input({ schools: [{ ...school, latitude: null, longitude: null }] }));
  assert.match(result.unfillable[0].reason, /kein Kartenpunkt/);
});
