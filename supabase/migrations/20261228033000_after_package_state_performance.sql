-- Performance only, same result: each step is computed once. Without MATERIALIZED
-- Postgres inlined the steps into each other and repeated the lesson lookups
-- (about 12 s per call, blocking the live calendar).
do $d$
declare f text; k text;
begin
  f := pg_get_functiondef('public.recurring_after_package_state(uuid,uuid)'::regprocedure);
  foreach k in array array['s','c','a','m','n'] loop
    f := replace(f, E'\n  ' || k || ' as (', E'\n  ' || k || ' as materialized (');
  end loop;
  f := replace(f, 'with t as (', 'with t as materialized (');
  if (length(f) - length(replace(f, 'materialized', ''))) / 12 <> 6 then
    raise exception 'recurring_after_package_state has an unexpected shape';
  end if;
  execute f;
end $d$;
