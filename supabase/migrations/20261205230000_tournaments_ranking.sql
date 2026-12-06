-- Junior Golf Series · Ranking (Santiago, 5 dic 2026).
--
-- Una jugada mensual en Puerto Cancún, categorías por edad (8-10, 11-13,
-- 14-17). Cada jugador tiene un handicap ASIGNADO al inicio de la gira,
-- fijo toda la temporada: el neto del torneo es gross - handicap asignado.
-- Es independiente del handicap WHS en vivo: esta migración NO toca el
-- cálculo WHS (solo agrega una columna de enlace en golf_rounds).
--
-- El score se sube con la función existente de subir rondas (LogRoundModal):
-- la ronda queda ligada a la jugada por golf_rounds.tournament_round_id.
--
-- Puntos por jugada y por categoría: 1º 50, 2º 40, 3º 30, 4º 20, 5º 10.
-- El ranking general es la suma de puntos (se calcula en el cliente).
--
-- Nombres: los alumnos solo pueden leer su propio perfil (RLS de
-- profiles), así que tournament_entries guarda un snapshot del nombre
-- (player_name) al inscribir, para que el ranking sea visible para todos
-- sin exponer la tabla profiles.
--
-- APPLY VIA THE SUPABASE DASHBOARD SQL EDITOR (proyecto Academy
-- qitqwtuqcgyedgqcyojq), como las demás migraciones manuales.

-- ── Temporadas ──────────────────────────────────────────────────────────
create table if not exists public.tournament_seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Junior Golf Series',
  year int not null default 2027,
  course_name text not null default 'Puerto Cancún',
  status text not null default 'active' check (status in ('active', 'closed')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Solo una temporada activa a la vez.
create unique index if not exists tournament_seasons_one_active_idx
  on public.tournament_seasons (status) where status = 'active';

alter table public.tournament_seasons enable row level security;

-- El ranking es público dentro de la app: cualquier alumno autenticado lo ve.
drop policy if exists "Authenticated can view seasons" on public.tournament_seasons;
create policy "Authenticated can view seasons"
  on public.tournament_seasons for select to authenticated
  using (true);

-- Solo el admin (Santiago) crea/cierra temporadas.
drop policy if exists "Admins manage seasons" on public.tournament_seasons;
create policy "Admins manage seasons"
  on public.tournament_seasons for all to authenticated
  using (has_role(auth.uid(), 'admin'))
  with check (has_role(auth.uid(), 'admin'));

-- ── Jugadas (una por mes) ───────────────────────────────────────────────
create table if not exists public.tournament_rounds (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.tournament_seasons (id) on delete cascade,
  name text not null,
  round_date date not null,
  course_name text not null default 'Puerto Cancún',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.tournament_rounds enable row level security;

drop policy if exists "Authenticated can view rounds" on public.tournament_rounds;
create policy "Authenticated can view rounds"
  on public.tournament_rounds for select to authenticated
  using (true);

drop policy if exists "Admins manage rounds" on public.tournament_rounds;
create policy "Admins manage rounds"
  on public.tournament_rounds for all to authenticated
  using (has_role(auth.uid(), 'admin'))
  with check (has_role(auth.uid(), 'admin'));

-- ── Inscripciones ───────────────────────────────────────────────────────
create table if not exists public.tournament_entries (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.tournament_rounds (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  -- Snapshot del nombre al inscribir (ver nota arriba: los alumnos no
  -- pueden leer profiles de otros alumnos).
  player_name text not null,
  category text check (category is null or category in ('8-10', '11-13', '14-17')),
  -- Handicap asignado al inicio de la gira, fijo toda la temporada.
  assigned_handicap int check (assigned_handicap is null or (assigned_handicap >= 0 and assigned_handicap <= 54)),
  status text not null default 'pending' check (status in ('pending', 'confirmed')),
  created_at timestamptz not null default now(),
  unique (round_id, student_id),
  -- Confirmado implica categoría + handicap asignado (los pone el coach).
  check (status = 'pending' or (category is not null and assigned_handicap is not null))
);

alter table public.tournament_entries enable row level security;

-- El ranking es público dentro de la app.
drop policy if exists "Authenticated can view entries" on public.tournament_entries;
create policy "Authenticated can view entries"
  on public.tournament_entries for select to authenticated
  using (true);

-- El admin inscribe/confirma/borra a quien sea.
drop policy if exists "Admins manage entries" on public.tournament_entries;
create policy "Admins manage entries"
  on public.tournament_entries for all to authenticated
  using (has_role(auth.uid(), 'admin'))
  with check (has_role(auth.uid(), 'admin'));

-- El alumno solo puede inscribirse a sí mismo, y siempre como pendiente
-- (la categoría y el handicap los asigna el coach al confirmar).
drop policy if exists "Students can enroll themselves as pending" on public.tournament_entries;
create policy "Students can enroll themselves as pending"
  on public.tournament_entries for insert to authenticated
  with check (student_id = auth.uid() and status = 'pending');

-- El alumno puede cancelar su propia inscripción pendiente.
drop policy if exists "Students can cancel their own pending entry" on public.tournament_entries;
create policy "Students can cancel their own pending entry"
  on public.tournament_entries for delete to authenticated
  using (student_id = auth.uid() and status = 'pending');

-- ── Enlace ronda -> jugada ─────────────────────────────────────────────
alter table public.golf_rounds
  add column if not exists tournament_round_id uuid
    references public.tournament_rounds (id) on delete set null;

create index if not exists golf_rounds_tournament_round_id_idx
  on public.golf_rounds (tournament_round_id);
