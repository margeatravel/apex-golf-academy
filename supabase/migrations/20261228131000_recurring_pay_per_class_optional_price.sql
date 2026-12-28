-- The coach sets prices whenever he wants: a pay-per-class slot may have no price.
create or replace function public.slot_pays_per_class(_slot_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from recurring_lesson_slots r
   where r.id = _slot_id and r.package_id is null and r.no_package_intentional is true)
$$;
revoke all on function public.slot_pays_per_class(uuid) from public, anon, authenticated;

create or replace function public.price_per_class_lesson()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.recurring_slot_id is null or new.package_id is not null
     or new.payment_method is not null or coalesce(new.ar_status, 'active') = 'draft'
     or not slot_pays_per_class(new.recurring_slot_id) then
    return new;
  end if;
  if new.status in ('completed', 'no_show') and coalesce(new.revenue, 0) = 0
     and (tg_op = 'INSERT' or old.status not in ('completed', 'no_show')) then
    -- Without a price the class is still owed, at 0, until the coach sets it.
    new.revenue := coalesce(per_class_price_for_slot(new.recurring_slot_id), new.revenue);
  elsif tg_op = 'UPDATE' and old.status in ('completed', 'no_show')
     and new.status not in ('completed', 'no_show') then
    new.revenue := 0;  -- marked by mistake: nothing is owed
  end if;
  return new;
end $$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.link_no_show_to_package()'::regprocedure);
  n := replace(d, 'public.per_class_price_for_slot(NEW.recurring_slot_id) IS NULL', 'NOT public.slot_pays_per_class(NEW.recurring_slot_id)');
  if n = d then raise exception 'link_no_show_to_package not patched'; end if;
  execute n;
  d := pg_get_functiondef('public.process_lesson_completion_for_lesson(uuid)'::regprocedure);
  n := replace(d, 'public.per_class_price_for_slot(l.recurring_slot_id) IS NOT NULL', 'public.slot_pays_per_class(l.recurring_slot_id)');
  if n = d then raise exception 'process_lesson_completion_for_lesson not patched'; end if;
  execute n;
end $$;
