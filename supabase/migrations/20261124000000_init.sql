-- Cadence: initial schema.
--
-- Sync model (offline-first, single user, many devices):
--   * Clients generate UUID primary keys, so rows can be created offline.
--   * `updated_at` is set by the client when it changes a row. On conflict the newer
--     `updated_at` wins (last-write-wins); an older write is silently dropped.
--   * `server_updated_at` is set by the server on every accepted write. Clients pull
--     rows with server_updated_at > their cursor.
--   * Deletes are soft (`deleted_at`) so they propagate to other devices.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.sync_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' then
    -- Last write wins: ignore stale writes from a device that was offline.
    if new.updated_at < old.updated_at then
      return null;
    end if;
    -- Ownership never changes.
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  user_id uuid generated always as (id) stored,
  display_name text check (char_length(display_name) <= 80),
  distance_unit text not null default 'mi' check (distance_unit in ('km', 'mi')),
  week_starts_on smallint not null default 1 check (week_starts_on between 1 and 7),
  voice_cues boolean not null default true,
  haptics boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- profiles.user_id is generated, so it needs its own guard.
create or replace function public.profiles_sync_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger profiles_sync before insert or update on public.profiles
  for each row execute function public.profiles_sync_guard();

-- Create a profile for every new account.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Plan imports: one row per uploaded PDF, kept for audit and re-parsing
-- ---------------------------------------------------------------------------

create table public.plan_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  parser text not null,
  parser_version integer not null,
  status text not null default 'parsed' check (status in ('parsed', 'confirmed', 'discarded')),
  draft jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index plan_imports_user_sha on public.plan_imports (user_id, file_sha256);
create index plan_imports_sync on public.plan_imports (user_id, server_updated_at);
create trigger plan_imports_sync before insert or update on public.plan_imports
  for each row execute function public.sync_guard();

-- ---------------------------------------------------------------------------
-- Plans
-- ---------------------------------------------------------------------------

create table public.plans (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  import_id uuid references public.plan_imports (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  goal text not null check (goal in ('5k', '10k', 'half_marathon', 'marathon', 'other')),
  distance_unit text not null check (distance_unit in ('km', 'mi')),
  start_date date not null,
  end_date date not null,
  race_date date,
  week_count integer not null check (week_count between 1 and 104),
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  source text not null default 'runna-plan-overview',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (end_date >= start_date)
);
create index plans_sync on public.plans (user_id, server_updated_at);
create trigger plans_sync before insert or update on public.plans
  for each row execute function public.sync_guard();

-- ---------------------------------------------------------------------------
-- Workouts
-- ---------------------------------------------------------------------------

create table public.workouts (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plan_id uuid not null references public.plans (id) on delete cascade,
  week_number integer not null check (week_number >= 1),
  day_of_week smallint not null check (day_of_week between 1 and 7),
  scheduled_date date not null,
  -- Date as imported. Lets rescheduled workouts be shown and reset.
  original_date date not null,
  type text not null check (type in ('easy', 'intervals', 'tempo', 'hills', 'long_run', 'time_trial', 'race', 'recovery', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  raw_title text not null,
  distance_m double precision check (distance_m > 0),
  distance_value double precision check (distance_value > 0),
  distance_unit text check (distance_unit in ('m', 'km', 'mi')),
  -- WorkoutKit-aligned structure, validated by @cadence/core's workoutStructureSchema.
  structure jsonb not null,
  notes text check (char_length(notes) <= 2000),
  status text not null default 'planned' check (status in ('planned', 'completed', 'skipped')),
  completed_at timestamptz,
  -- Exactly what the PDF said, for traceability.
  source jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((distance_value is null) = (distance_unit is null))
);
create index workouts_plan_date on public.workouts (plan_id, scheduled_date);
create index workouts_user_date on public.workouts (user_id, scheduled_date);
create index workouts_sync on public.workouts (user_id, server_updated_at);
create trigger workouts_sync before insert or update on public.workouts
  for each row execute function public.sync_guard();

-- ---------------------------------------------------------------------------
-- Activities (completed runs)
-- ---------------------------------------------------------------------------

create table public.activities (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workout_id uuid references public.workouts (id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  moving_seconds integer not null check (moving_seconds >= 0),
  distance_m double precision not null check (distance_m >= 0),
  source text not null check (source in ('app', 'watch', 'healthkit', 'manual')),
  -- Per-step results from the workout engine and per-km/mi splits.
  step_results jsonb not null default '[]'::jsonb,
  splits jsonb not null default '[]'::jsonb,
  -- Encoded polyline of the route; null for manual entries.
  route_polyline text,
  perceived_effort smallint check (perceived_effort between 1 and 10),
  notes text check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  server_updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ended_at >= started_at)
);
create index activities_user_started on public.activities (user_id, started_at desc);
create index activities_sync on public.activities (user_id, server_updated_at);
create trigger activities_sync before insert or update on public.activities
  for each row execute function public.sync_guard();

-- ---------------------------------------------------------------------------
-- Row-level security: every row belongs to exactly one user
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.plan_imports enable row level security;
alter table public.plans enable row level security;
alter table public.workouts enable row level security;
alter table public.activities enable row level security;

create policy "own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "own imports" on public.plan_imports
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own plans" on public.plans
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "own workouts" on public.workouts
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.plans p where p.id = plan_id and p.user_id = (select auth.uid()))
  );

create policy "own activities" on public.activities
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (workout_id is null or exists (select 1 from public.workouts w where w.id = workout_id and w.user_id = (select auth.uid())))
  );

-- ---------------------------------------------------------------------------
-- Storage: private bucket for uploaded PDFs, one folder per user
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plan-pdfs', 'plan-pdfs', false, 10485760, array['application/pdf'])
on conflict (id) do nothing;

create policy "upload own pdfs" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'plan-pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "read own pdfs" on storage.objects
  for select to authenticated
  using (bucket_id = 'plan-pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "delete own pdfs" on storage.objects
  for delete to authenticated
  using (bucket_id = 'plan-pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text);
