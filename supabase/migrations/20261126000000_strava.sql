-- Strava: imported runs land in `activities`; OAuth tokens live in a table
-- only the service role can read.

alter table public.activities drop constraint if exists activities_source_check;
alter table public.activities
  add constraint activities_source_check check (source in ('app', 'watch', 'healthkit', 'manual', 'strava'));

alter table public.activities
  add column external_id text,
  add column name text check (char_length(name) <= 200),
  add column sport text,
  -- The runner's own calendar day for the run (Strava's start_date_local).
  add column local_date date,
  add column elevation_gain_m double precision,
  add column average_heartrate double precision,
  add column max_heartrate double precision,
  add column laps jsonb not null default '[]'::jsonb,
  -- Set once the app has tried to link this run to a planned session, so a
  -- link the runner removes is never put back.
  add column match_checked_at timestamptz;

-- One row per imported run. App-recorded runs have no external id (NULLs are distinct).
alter table public.activities add constraint activities_external_unique unique (user_id, source, external_id);

create table public.strava_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  athlete_id bigint not null unique,
  athlete_name text,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  scope text not null,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- RLS on with no policies: signed-in users can't read or write tokens at all.
-- The `strava` edge function uses the service role and exposes status only.
alter table public.strava_connections enable row level security;
revoke all on public.strava_connections from anon, authenticated;
