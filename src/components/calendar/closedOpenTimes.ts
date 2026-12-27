import { supabase } from '@/integrations/supabase/client';

/**
 * Weekly openings the coach removed on one single date ("date|HH:MM").
 * One-date open spots are deleted for real, so they never need this.
 */
export async function fetchClosedOpenTimes(
  startDate: string,
  endDate: string,
  coachId: string | null,
): Promise<Set<string>> {
  let q = supabase
    .from('closed_open_times' as any)
    .select('closed_date, start_time')
    .gte('closed_date', startDate)
    .lte('closed_date', endDate);
  if (coachId) q = q.eq('coach_id', coachId);
  const { data, error } = await q;
  if (error) throw new Error(`Calendar failed to load (removed open times): ${error.message}`);
  return new Set(((data as any[]) || []).map((r) => `${r.closed_date}|${String(r.start_time).slice(0, 5)}`));
}
