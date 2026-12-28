-- A weekly schedule whose end date arrived is over: retire it, so the time
-- shows as free. Runs with the nightly after-package job (00:40 Cancún).
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.apply_after_package_decisions()'::regprocedure);
  n := regexp_replace(d, 'return _n;', E'update recurring_lesson_slots set is_active = false\n   where is_active and ends_on <= _today\n     -- a change scheduled after the end date needs the coach''s answer first\n     and (pending_effective_date is null or pending_effective_date < ends_on);\n  return _n;', 'i');
  if n = d then raise exception 'apply_after_package_decisions not patched'; end if;
  execute n;
end $$;
