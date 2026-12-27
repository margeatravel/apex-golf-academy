import { describe, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
import { isTimeReleased, needsRenewalAnswer, releaseFrom, type AfterPackageState } from '../src/lib/afterPackage';

const st = (p: Partial<AfterPackageState>): AfterPackageState => ({
  slot_id: 's', student_id: 'a', package_id: 'p', choice: null, resume_on: null, last_class: '2027-01-05',
  free_from: null, free_until: null, remaining: 1, pending_lessons: 1, ...p,
});

describe('afterPackage', () => {
  it('keeps the time while undecided or renewing', () => {
    expect(isTimeReleased(st({}), '2027-02-02')).toBe(false);
    expect(isTimeReleased(st({ choice: 'renews' }), '2027-02-02')).toBe(false);
    expect(isTimeReleased(undefined, '2027-02-02')).toBe(false);
  });
  it('frees the time after the last class when not renewing', () => {
    const s = st({ choice: 'ends', free_from: '2027-01-06' });
    expect(isTimeReleased(s, '2027-01-05')).toBe(false);
    expect(isTimeReleased(s, '2027-01-12')).toBe(true);
    expect(releaseFrom(s, '2027-01-05').kind).toBe('busy');
    expect(releaseFrom(s, '2027-01-12').kind).toBe('free');
  });
  it('gives the time back on the return date', () => {
    const s = st({ choice: 'pause', free_from: '2027-01-06', free_until: '2027-02-02' });
    expect(isTimeReleased(s, '2027-01-26')).toBe(true);
    expect(isTimeReleased(s, '2027-02-02')).toBe(false);
    expect(releaseFrom(s, '2027-01-12')).toEqual({ kind: 'until', date: '2027-02-02' });
    expect(releaseFrom({ ...s, free_until: null }, '2027-01-12')).toEqual({ kind: 'until', date: '2099-12-31' });
  });
  it('asks only when undecided and almost out of classes', () => {
    expect(needsRenewalAnswer(st({ remaining: 2 }))).toBe(true);
    expect(needsRenewalAnswer(st({ remaining: 3 }))).toBe(false);
    expect(needsRenewalAnswer(st({ choice: 'renews', remaining: 1 }))).toBe(false);
  });
});
