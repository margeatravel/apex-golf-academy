import { describe, expect, test } from 'bun:test';
import { nextReturnDate } from '../src/lib/nextReturnDate';

describe('nextReturnDate', () => {
  test('weekly: next week', () =>
    expect(nextReturnDate({ weekday: 1 }, ['2026-12-28'])).toBe('2027-01-04'));
  test('two weeks in a row off', () =>
    expect(nextReturnDate({ weekday: 2 }, ['2026-12-29', '2027-01-05'])).toBe('2027-01-12'));
  test('every 2 weeks', () =>
    expect(nextReturnDate({ weekday: 1, interval_weeks: 2, interval_anchor: '2026-12-28' }, ['2026-12-28'])).toBe('2027-01-11'));
  test('schedule ends first', () =>
    expect(nextReturnDate({ weekday: 2, ends_on: '2027-01-05' }, ['2026-12-29'])).toBeNull());
  test('paused after the absence', () =>
    expect(nextReturnDate({ weekday: 4, paused_until: '2027-01-13' }, ['2026-12-31'])).toBe('2027-01-14'));
});
