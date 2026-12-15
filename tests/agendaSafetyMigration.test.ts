import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Static guardrails for the agenda-safety migration. There is no local
// Postgres/Supabase test harness in this repo, so these tests pin the
// invariants the SQL must keep (and that it stays non-destructive) until
// it is verified against a real database. They do NOT prove the migration
// applies cleanly — run the header pre-checks against live data first.
const sql = readFileSync(
  join(import.meta.dir, '..', 'supabase', 'migrations', '20261214193000_agenda_safety.sql'),
  'utf8',
);
const lower = sql.toLowerCase();

describe('agenda safety migration', () => {
  test('anti-double-booking uses a btree_gist exclusion constraint per coach', () => {
    expect(lower).toContain('btree_gist');
    expect(lower).toContain('lessons_no_coach_overlap');
    expect(lower).toContain('exclude using gist');
    expect(lower).toContain('coach_id with =');
    expect(lower).toContain("'[)'"); // half-open: back-to-back lessons allowed
  });

  test('only occupying lessons are constrained (joint/interleaved safe)', () => {
    // Joint lessons are one row + lesson_attendees; skipped/cancelled/draft
    // and completed history must stay outside the constraint.
    expect(lower).toContain("status = 'scheduled'");
    expect(lower).toContain('coalesce(skipped, false) = false');
    expect(lower).toContain("coalesce(ar_status, 'active') = 'active'");
    expect(lower).not.toContain('alter table public.lesson_attendees');
  });

  test('unique occurrence per recurring slot + date, cancelled excluded', () => {
    expect(lower).toContain('lessons_recurring_slot_date_uidx');
    expect(lower).toContain('create unique index');
    expect(lower).toContain('(recurring_slot_id, lesson_date)');
    expect(lower).toContain("status <> 'cancelled'");
  });

  test('aborts instead of deleting when existing data violates the rules', () => {
    expect(lower).toContain('nothing was changed');
    expect(lower).not.toMatch(/\bdelete\s+from\b/);
    expect(lower).not.toMatch(/\bdrop\s+table\b/);
    expect(lower).not.toMatch(/\btruncate\b/);
  });

  test('fixed-slot claim guard blocks field changes and enforces the limit', () => {
    expect(lower).toContain('agenda_guard_fixed_slot_claim');
    expect(lower).toContain('agenda_safety_fixed_claim_guard');
    expect(lower).toContain('new.day_of_week is distinct from old.day_of_week');
    expect(lower).toContain('new.coach_id is distinct from old.coach_id');
    expect(lower).toContain('agenda_recurring_schedule_count');
    expect(lower).toContain('agenda_max_recurring_slots');
    expect(lower).toContain('pg_advisory_xact_lock');
    // Guard must run before the existing claim trigger (name ordering).
    expect('agenda_safety_fixed_claim_guard' < 'fixed_schedule_claim_trigger').toBe(true);
  });

  test('student claim RLS policy requires claiming for self, slot closed', () => {
    expect(lower).toContain('drop policy if exists "students can claim available slots"');
    expect(lower).toContain('with check (student_id = auth.uid() and is_available = false)');
  });

  test('change requests derive plan/target and require owning the current slot', () => {
    expect(lower).toContain('agenda_guard_change_request');
    expect(lower).toContain('new.plan_at_request := v_plan');
    expect(lower).toContain('new.target_weekday := v_target.day_of_week');
    expect(lower).toContain('new.coach_id := v_target.coach_id');
    expect(lower).toContain('f.student_id = new.student_id');
    expect(lower).toContain('s.student_id = new.student_id');
    expect(lower).toContain("new.status <> 'cancelled'");
  });

  test('plan limits match Santiago rules: scratch 1, pro 2, apex 2', () => {
    expect(lower).toContain("when 'scratch' then 1");
    expect(lower).toContain("when 'pro' then 2");
    expect(lower).toContain("when 'apex' then 2");
  });

  test('caller role comes from the JWT claim, never current_user', () => {
    // Inside SECURITY DEFINER triggers current_user is the function owner;
    // using it to detect service_role/postgres would silently disable the
    // guards (caught by local PGlite validation, 14 Dec 2026).
    expect(lower).toContain('agenda_caller_role');
    expect(lower).toContain('auth.role()');
    expect(lower).not.toContain("current_user in ('postgres'");
    expect(lower).not.toContain("current_user = 'service_role'");
  });

  test('helpers are not exposed through PostgREST', () => {
    expect(lower).toContain('revoke all on function public.agenda_effective_plan(uuid)');
    expect(lower).toContain('revoke all on function public.agenda_guard_fixed_slot_claim()');
    expect(lower).toContain('revoke all on function public.agenda_guard_change_request()');
  });
});
