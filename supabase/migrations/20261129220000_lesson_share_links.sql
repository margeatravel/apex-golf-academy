-- Shareable lesson links (WhatsApp preview + login to see full lesson).
-- Public access only goes through the lesson-share edge function (service role).
create table if not exists public.lesson_share_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(gen_random_bytes(12), 'hex'),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists lesson_share_links_lesson_idx on public.lesson_share_links(lesson_id);

alter table public.lesson_share_links enable row level security;

create policy "Admins manage lesson share links" on public.lesson_share_links
  for all using (has_role(auth.uid(), 'admin'::app_role))
  with check (has_role(auth.uid(), 'admin'::app_role));

create policy "Coaches manage share links of their lessons" on public.lesson_share_links
  for all using (
    is_coach(auth.uid()) and exists (
      select 1 from public.lessons l where l.id = lesson_id and l.coach_id = auth.uid()
    )
  ) with check (
    is_coach(auth.uid()) and exists (
      select 1 from public.lessons l where l.id = lesson_id and l.coach_id = auth.uid()
    )
  );
