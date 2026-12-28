-- Fixed weekly students who pay class by class.
-- A slot is "pay per class" when it has no package, no_package_intentional is
-- true and per_class_price is set. Its lessons are generated every week; the
-- charge appears (accounts receivable) only when the class is given or the
-- student doesn't show up.
alter table public.recurring_lesson_slots
  add column if not exists per_class_price numeric
  check (per_class_price is null or per_class_price > 0);

create or replace function public.per_class_price_for_slot(_slot_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select r.per_class_price from recurring_lesson_slots r
   where r.id = _slot_id and r.package_id is null and r.no_package_intentional is true
$$;
revoke all on function public.per_class_price_for_slot(uuid) from public, anon, authenticated;

create or replace function public.price_per_class_lesson()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_price numeric;
begin
  if new.recurring_slot_id is null or new.package_id is not null
     or new.payment_method is not null or coalesce(new.ar_status, 'active') = 'draft' then
    return new;
  end if;
  v_price := per_class_price_for_slot(new.recurring_slot_id);
  if v_price is null then return new; end if;

  if new.status in ('completed', 'no_show') and coalesce(new.revenue, 0) = 0
     and (tg_op = 'INSERT' or old.status not in ('completed', 'no_show')) then
    new.revenue := v_price;
    new.currency := 'MXN';
  elsif tg_op = 'UPDATE' and old.status in ('completed', 'no_show')
     and new.status not in ('completed', 'no_show') then
    new.revenue := 0;  -- marked by mistake: nothing is owed
  end if;
  return new;
end $$;
revoke all on function public.price_per_class_lesson() from public, anon, authenticated;
create or replace trigger price_per_class_lesson_trg
  before insert or update of status on public.lessons
  for each row execute function public.price_per_class_lesson();

-- Pay-per-class lessons must never be taken from another package, and a
-- scheduled package change may be applied by the nightly generator.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.link_no_show_to_package()'::regprocedure);
  n := replace(d, 'AND NEW.student_id IS NOT NULL', E'AND NEW.student_id IS NOT NULL\n     AND public.per_class_price_for_slot(NEW.recurring_slot_id) IS NULL');
  if n = d then raise exception 'link_no_show_to_package not patched'; end if;
  execute n;

  d := pg_get_functiondef('public.process_lesson_completion_for_lesson(uuid)'::regprocedure);
  n := regexp_replace(d, 'WHERE id = v_package_id;\s+ELSE\s+UPDATE',
    E'WHERE id = v_package_id;\n  ELSIF NOT EXISTS (SELECT 1 FROM public.lessons l WHERE l.id = p_lesson_id\n      AND public.per_class_price_for_slot(l.recurring_slot_id) IS NOT NULL) THEN\n    UPDATE');
  if n = d then raise exception 'process_lesson_completion_for_lesson not patched'; end if;
  execute n;

  d := pg_get_functiondef('public.guard_and_log_recurring_package_link()'::regprocedure);
  n := replace(d, 'IF NOT v_is_interactive AND v_reason IS NULL THEN',
    E'-- The coach already chose this change in advance ("Desde otra fecha").\n  IF NOT v_is_interactive AND v_reason IS NULL\n     AND OLD.pending_lesson_type IS NOT NULL\n     AND OLD.pending_effective_date <= (now() AT TIME ZONE ''America/Cancun'')::date\n     AND NEW.package_id IS NOT DISTINCT FROM OLD.pending_package_id THEN\n    v_reason := ''Scheduled change applied'';\n    v_source := ''scheduled_change'';\n  END IF;\n\n  IF NOT v_is_interactive AND v_reason IS NULL THEN');
  if n = d then raise exception 'guard_and_log_recurring_package_link not patched'; end if;
  execute n;
end $$;
