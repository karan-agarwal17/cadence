# Cadence

[![CI](https://github.com/karan-agarwal17/cadence/actions/workflows/ci.yml/badge.svg)](https://github.com/karan-agarwal17/cadence/actions/workflows/ci.yml)

An offline-first running app for iPhone. It turns a training plan PDF into
structured workouts, coaches you through each run by voice, and ticks sessions
off when your watch uploads them to Strava.

I built it because I train from [Runna](https://www.runna.com) plans and wanted
to own the data: follow a plan with no signal, see planned vs actual for each
step, and keep everything after the subscription ends.

<p>
  <img src="docs/images/today.png" width="19%" alt="Today screen with the next session">
  <img src="docs/images/plan.png" width="19%" alt="16-week plan with weekly mileage chart">
  <img src="docs/images/workout.png" width="19%" alt="Tempo workout broken into steps with target paces">
  <img src="docs/images/guided-run.png" width="19%" alt="Guided run with live pace against target">
  <img src="docs/images/matched-run.png" width="19%" alt="Strava run matched to a planned session">
</p>

*Screenshots come from the end-to-end test, so the runs in them are simulated.*

## What it does

* **Imports a plan from a PDF.** The parser reads each card's text, position and
  colour. Anything it can't read is flagged for review, never guessed.
* **Merges a second source.** An optional calendar feed adds warm-ups, repeats and
  target paces. Sessions are matched on ID, date, title and distance, and the
  review screen shows why each pair matched.
* **Guides the run.** Live pace against target, voice cues, splits, pause, and a
  treadmill mode when there's no GPS.
* **Syncs with Strava.** A webhook brings in new runs and links each one to the
  planned session it fits best.
* **Works offline.** The app reads and writes to SQLite on the phone and syncs in
  the background.

## How it fits together

```
iPhone / web                             Supabase
────────────                             ────────
pick PDF ──upload──▶ private storage
         ──invoke──▶ parse-plan (Deno) ──▶ draft plan
review screen ◀──── draft
save ──▶ SQLite (source of truth) ◀──sync──▶ Postgres (row-level security)
                                              ▲
Strava ──webhook──▶ strava function ──────────┘
```

| Path | What's there |
|---|---|
| `apps/mobile` | Expo (React Native) app for iPhone, plus the web build |
| `packages/core` | Pure TypeScript: parsers, matching, workout engine |
| `supabase` | Postgres migrations and three edge functions |

## Design decisions

* **No AI in the importer.** The PDF layout is consistent, so a deterministic
  parser is exact, testable and free to run. A wrong distance in a training plan
  is worse than a blank one.
* **The phone is the source of truth.** Reads and writes never wait on the
  network. Conflicts resolve by last write wins on `updated_at`, enforced by a
  Postgres trigger. That is simple, and good enough for one person on a few
  devices. It would not suit shared editing.
* **The guided run is a pure state machine.** `reduceSession` takes a state and an
  event and returns the next state, so whole runs can be tested with simulated GPS.
* **Tokens stay on the server.** Strava tokens live in a table with row-level
  security on and no policies, so only the service role can read them. The OAuth
  `state` is signed and expires after 15 minutes.
* **Imports are idempotent.** Each Strava activity maps to a fixed row ID, so a
  repeated webhook can't create a duplicate.

## Tests

CI runs all of these on every push.

| Suite | Tests | Covers |
|---|---|---|
| Core | 76 | PDF and calendar parsing, matching, workout engine, splits |
| App | 16 | Sync on real SQLite, private-link redaction, guided-run recorder |
| Edge functions | 25 | Auth, signed state, webhook handling, request limits, no tokens in responses |
| End to end | 15 checks | Sign-up to finished run in Chromium, emulating an iPhone 15 |

```bash
pnpm install
pnpm test
pnpm --filter @cadence/mobile exec playwright install chromium
pnpm --filter @cadence/mobile test:e2e
```

## Run it yourself

You need Node 22, pnpm 10 and a Supabase project. Full steps, including the web
app and Strava, are in [docs/setup.md](docs/setup.md).

## More detail

* [How the plan PDF is laid out and parsed](docs/runna-overview-format.md)
* [How the calendar feed is read and matched](docs/runna-calendar-feed.md)
* [Third-party notices](THIRD_PARTY_NOTICES.md)

Cadence is a personal project and isn't affiliated with Runna or Strava.
