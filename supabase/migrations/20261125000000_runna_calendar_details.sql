-- Calendar-feed details for workouts.
--
--   runna_uid         Stable Runna identifier (VEVENT UID); used to re-match on later imports.
--   structure_origin  Where `structure` came from: 'runna-pdf' (distance only),
--                     'runna-ics' (steps from Runna's calendar) or 'user'.
--   details           Raw calendar data (summary, description, full VEVENT text, header,
--                     estimated duration, unparsed lines) plus the match decision and its reasons.

alter table public.workouts
  add column runna_uid text,
  add column structure_origin text not null default 'runna-pdf'
    check (structure_origin in ('runna-pdf', 'runna-ics', 'user')),
  add column details jsonb;

create index workouts_runna_uid on public.workouts (user_id, runna_uid) where runna_uid is not null;
