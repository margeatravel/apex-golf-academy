-- Friends and Family prices. Separate table on purpose: coach_lesson_pricing is
-- readable by every signed-in student, these prices are only for the coach.
create table if not exists public.private_lesson_pricing (
  coach_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('friends_family', 'friends_family_pro')),
  pricing jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (coach_id, kind)
);
alter table public.private_lesson_pricing enable row level security;
revoke all on public.private_lesson_pricing from anon;
grant select, insert, update on public.private_lesson_pricing to authenticated;
create policy "Coach manages own private pricing" on public.private_lesson_pricing
  for all to authenticated
  using (coach_id = (select auth.uid()) and (has_role((select auth.uid()), 'admin'::app_role) or has_role((select auth.uid()), 'coach'::app_role)))
  with check (coach_id = (select auth.uid()) and (has_role((select auth.uid()), 'admin'::app_role) or has_role((select auth.uid()), 'coach'::app_role)));
