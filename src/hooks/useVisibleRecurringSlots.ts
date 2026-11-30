import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

export interface VisibleRecurringSlot {
  id: string;
  student_id: string;
  student_name: string;
  weekday: number;
  start_time: string;
  duration_minutes: number | null;
  lesson_type: string | null;
  package_id: string | null;
  /** false → slot belongs to another member of a shared package (read-only). */
  is_own: boolean;
  /**
   * Where the slot comes from: 'own' | 'shared' (shared package) | 'family'
   * (a family member's own package). Returned by the RPC once the family
   * migration is applied; derived from is_own before that.
   */
  source?: 'own' | 'shared' | 'family';
  /** First date the slot generates lessons (YYYY-MM-DD) or null. */
  starts_on?: string | null;
  /** Cadence in weeks (1 = weekly). Only resolved for slots the viewer can read. */
  interval_weeks?: number | null;
}

/**
 * Recurring ("Priority Spot") slots a student may SEE:
 * their own + every slot served by a SHARED package they own or belong to
 * + active slots of their FAMILY members (once the RPC family migration is
 * applied), gated by the link's visibility.lessons.
 *
 * Backed by the SECURITY DEFINER RPC `get_visible_recurring_slots`, which
 * enforces `auth.uid() = studentId OR can_preview_student(studentId)` and
 * resolves the slot→package link the same way generate-recurring-lessons does
 * (explicit `package_id`, else the owner's oldest active package).
 *
 * Tolerant by design: if the RPC does not return `source` yet (migration not
 * applied) or the rows come from the demo stub (no is_own), ownership is
 * derived from student_id so everything keeps working as before.
 */
export function useVisibleRecurringSlots(studentId?: string | null) {
  const { data = [] } = useQuery({
    queryKey: ['visible-recurring-slots', studentId],
    enabled: !!studentId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_visible_recurring_slots' as any, {
        _student_id: studentId!,
      });
      if (error) throw error;
      const rows = ((data ?? []) as unknown as VisibleRecurringSlot[]).map((r) => {
        const isOwn = (r as any).is_own ?? r.student_id === studentId;
        return {
          ...r,
          is_own: isOwn,
          source: (r as any).source ?? (isOwn ? 'own' : 'shared'),
        } as VisibleRecurringSlot;
      });
      // The RPC returns cadence; the RLS-readable select below only refines it
      // for slots the viewer can read directly. Family slots keep the RPC value.
      const ids = rows.map((r) => r.id).filter(Boolean);
      if (ids.length === 0) return rows;
      const { data: cad } = await supabase
        .from('recurring_lesson_slots')
        .select('id, interval_weeks')
        .in('id', ids);
      const byId = new Map(((cad as any[]) || []).map((c) => [c.id, c.interval_weeks]));
      return rows.map((r) => ({ ...r, interval_weeks: byId.get(r.id) ?? r.interval_weeks ?? 1 }));
    },
  });
  return data as VisibleRecurringSlot[];
}
