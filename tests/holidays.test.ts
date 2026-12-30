import test from 'node:test';
import assert from 'node:assert/strict';
import { getHolidayStatus, isDateCoveredByMaintainedFerien } from '../src/lib/holidays';
import { schoolFreeReason } from '../src/lib/schoolCalendar';

test('the monthly overview and the planning calendar agree on every school-free day until summer 2030', () => {
  for (const day = new Date(2024, 7, 1); day <= new Date(2030, 8, 9); day.setDate(day.getDate() + 1)) {
    const key = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
    assert.equal(getHolidayStatus(day) !== null, schoolFreeReason(key) !== null, key);
    assert.equal(isDateCoveredByMaintainedFerien(day), true, key);
  }
  assert.equal(getHolidayStatus(new Date(2027, 10, 3)), 'Ferien');
  assert.equal(isDateCoveredByMaintainedFerien(new Date(2030, 9, 1)), false);
});
