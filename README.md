# Cadence

A personal, offline-first running app for iPhone (and later Apple Watch). You
export a training plan from Runna as a PDF, and optionally Runna's calendar feed
for the step-by-step detail. You import them here, check every session, and train
from it. Your data lives in your own Supabase project, and stays there after the
Runna subscription ends.

```
apps/mobile         Expo (SDK 58) iPhone app: Expo Router, SQLite, native tabs
packages/core       Shared TypeScript: import schema, Runna PDF parser, workout engine
supabase/           Postgres migrations (RLS) and the parse-plan edge function
```

## How it works

```
iPhone                                   Supabase
──────                                   ────────
pick PDF ──upload──▶ Storage (plan-pdfs/<user>/<uuid>.pdf, private)
         ──invoke──▶ parse-plan (Deno) ── deterministic parser ──▶ plan_imports (draft)
review screen ◀── draft JSON
  every session must be checked
save ──▶ SQLite (source of truth) ◀──sync──▶ plans / workouts / activities (RLS)
```

* **Import is deterministic, with no AI involved.** Runna's "Plan Overview" PDF is
  vector-drawn, so the parser reads each card's exact text and position, plus
  the card's colour, which encodes the workout type. Fields that can't be read
  are left empty and flagged. Nothing is guessed.
* **Review before save.** Every session starts unchecked. Blocking problems
  (unknown type, missing distance, unresolved year) must be fixed before the
  check box is enabled. Editing a session unchecks it again.
* **Offline-first.** The app reads and writes only to on-device SQLite. A sync
  engine pushes changed rows and pulls server changes using last-write-wins on
  `updated_at`, enforced by a Postgres trigger. Importing is the only step that
  needs a connection.
* **Watch-ready workouts.** `WorkoutStructure` mirrors Apple WorkoutKit
  (`SingleGoalWorkout`, `CustomWorkout`, interval blocks, goals, alerts).
  `toWorkoutKit()` produces the payload a native bridge will hand to the Watch.
  The guided-run state machine (`reduceSession`) is pure and tested.

## Two Runna sources, merged

| Source | Gives | Parsed |
|---|---|---|
| Plan overview **PDF** | every date, rest day, type, title, total distance | on the server (`parse-plan`), deterministically |
| Private **calendar feed** (.ics) | warm-ups, repeats, recoveries, pace targets and ranges, notes, Runna UID | on the iPhone, deterministically |

The review screen matches the two by UID, date, title and distance. It shows
every match decision and its reasons, and blocks saving on ambiguous ones. Each
workout keeps the raw text from both sources. Every step records whether it came
from Runna or was edited by you. A session without calendar details stays a
distance-only summary; steps or paces are never invented.

* PDF layout: `docs/runna-overview-format.md`
* Calendar feed: what the upstream project does, our parser, the matching rules,
  full-plan extraction findings, and the data needed to validate:
  `docs/runna-calendar-feed.md`

**The private calendar link is a secret.** It's stored only in the iPhone
Keychain (if you choose), fetched directly from the phone, scrubbed from the
downloaded text, shown only in redacted form, and never sent to Supabase or
written to the database, logs or bundle.

## Setup

Requirements: Node 22, pnpm 10, a Supabase project, an Apple Developer account
(for Sign in with Apple and installing on your iPhone).

```bash
pnpm install
```

```bash
pnpm test
```

### 1. Supabase

1. Create a project. Install the Supabase CLI, then link the project:

   ```bash
   supabase link --project-ref <ref>
   ```

2. Apply the schema (tables, row-level security, the sync trigger and the storage bucket):

   ```bash
   supabase db push
   ```

3. Deploy the import function. This copies `packages/core` into the function bundle first:

   ```bash
   pnpm functions:deploy
   ```

4. **Auth → Providers → Email**: enable it. In **Auth → Email Templates → Magic
   Link**, include `{{ .Token }}` so the email contains the 6-digit code the app
   asks for.
5. **Auth → Providers → Apple**: enable it and add your app's bundle ID
   (`com.cadence.app`, or your own; change it in `apps/mobile/app.json`) as an
   authorised client ID. Native sign-in uses the identity token, so no services
   ID or secret key is needed for iOS-only use.

### 2. The app

```bash
cp apps/mobile/.env.example apps/mobile/.env   # fill in URL + anon key
```

```bash
cd apps/mobile && npx eas-cli@latest build --profile development --platform ios
```

Install the build on your iPhone, then start the bundler:

```bash
cd apps/mobile && npx expo start --dev-client
```

Expo Go won't work: Sign in with Apple and the native modules need a
development build. For a standalone build, use `--profile preview` (internal
distribution) or `production` with `eas submit` (TestFlight).

## Testing

| Suite | Command | Covers |
|---|---|---|
| Core (Vitest) | `pnpm --filter @cadence/core test` | PDF parser on both sample PDFs, calendar reader, Runna step grammar, PDF+calendar merge (matched/probable/ambiguous/extra), step edits, review rules, engine, WorkoutKit mapping |
| App (Vitest) | `pnpm --filter @cadence/mobile test` | Sync engine on real SQLite (conflicts, paging, details round-trip), private-link redaction and scrubbing |
| Edge function (Deno) | `cd supabase/functions && deno test --allow-read --allow-env --config parse-plan/deno.json parse-plan/handler.test.ts` (run `pnpm functions:vendor` first) | Auth, path checks, non-PDF/unsupported PDFs, end-to-end parse |
| App types | `pnpm --filter @cadence/mobile typecheck` | |

## Decisions worth knowing

* **Many plans, one active.** Every saved plan is stored independently, even if
  dates overlap. The *active* plan drives Today. Choose whether a plan becomes
  active when saving it, and switch plans from the **You** tab.
* **Execution vs. generation.** `packages/core/src/engine` *runs* structured
  workouts (timeline, guided-run state machine, WorkoutKit payload). There's no
  workout *generation* engine (VDOT paces, templates). We'll build it only if
  the Runna data turns out to have gaps that need it.
* **One local database per account** (`cadence-<user id>.db`). Signing out keeps
  unsynced changes on the device; they sync when you sign back in.
* **Plain StyleSheet design tokens** (`apps/mobile/src/ui`) instead of a utility-CSS
  library: fewer build steps, and full control over type and spacing.
* **Dependency pinning.** Packages are pinned to releases that have been public
  for at least two weeks.
