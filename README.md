# Cadence

A personal, offline-first running app for iPhone (and later Apple Watch). You
export a training plan from Runna as a PDF, and optionally Runna's calendar feed
for the step-by-step detail. You import them here, check every session, and train
from it. Your data lives in your own Supabase project, and stays there after the
Runna subscription ends.

```
apps/mobile         Expo (SDK 58) iPhone app: Expo Router, SQLite, native tabs
packages/core       Shared TypeScript: import schema, Runna PDF parser, workout engine
supabase/           Postgres migrations (RLS) and edge functions (parse-plan, fetch-calendar, strava)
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

## Run it on your iPhone for free: the web app on Vercel

The same Expo code builds a website. Added to the iPhone home screen, it runs
full-screen like an app, with no App Store and no Apple Developer fee. Your plans
are stored on the phone in an in-browser SQLite database and synced to Supabase.

**What the web version does:** sign in with an email code; import PDFs and Runna
calendar files or links; review and edit; follow plans offline once loaded.
**What it can't do (needs the native app):** Sign in with Apple, background GPS,
Apple Watch / WorkoutKit, Apple Health, haptics.

### Deploy

1. Set up Supabase first (steps 1–5 under **Setup** below).
2. In Vercel, add a new project and import `karan-agarwal17/cadence`. Leave the
   root directory as the repository root; `vercel.json` provides the build
   command, output folder, routing and headers. Framework preset: **Other**.
3. Add two environment variables (Production and Preview):
   `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
   Both are public by design; access is enforced by row-level security.
4. Deploy. Then, on your iPhone, open the site in **Safari**, tap **Share →
   Add to Home Screen**, and open Cadence from the home screen.

To try the web build locally:

```bash
cd apps/mobile && pnpm build:web && pnpm preview:web
```

Then open http://localhost:8081.

### How the web build works
* `vercel.json` sends the `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` headers. SQLite in the browser
  needs `SharedArrayBuffer`, which only works with these headers, and Safari
  supports only `require-corp`.
* `scripts/web-postbuild.mjs` adds the home-screen tags (full-screen, status bar,
  icon, manifest, safe-area viewport) and registers `public/sw.js`, which caches
  the app shell so it opens offline.
* Platform differences live in `*.web.ts(x)` files next to their iOS
  counterparts: icons (Lucide instead of SF Symbols), dialogs, tabs, Apple
  sign-in, session storage and file reading.
* **Calendar links on the web:** browsers can't download Runna's feed directly
  (CORS), so the link is sent once over HTTPS to the `fetch-calendar` Supabase
  function. That function requires sign-in, accepts only public `https` hosts,
  doesn't follow redirects to internal addresses, caps time and size, returns only
  calendar data, and never logs, stores or echoes the link. The web app never
  remembers the link. Uploading the `.ics` file avoids sending the link anywhere.

## Runs: Strava and guided runs

**Strava** (`supabase/functions/strava`). Connect once from Today or the **You**
tab. After that, runs from your watch arrive in Cadence without you doing
anything: Strava pushes new activities to the function's webhook, and the app
also checks on open. Each run is linked to the planned session on the same day
(closest distance wins), or one day either side if the distance is within 25%.
The session is then marked done, and its page shows the run: distance, time,
pace, heart rate, elevation, route, splits, and plan vs run per step when the
watch recorded one lap per step. Each run is considered once, so if you unlink
a wrong match it stays unlinked. A run that didn't match shows under **Did you
do this one?** on nearby sessions, with one tap to link it.

* Tokens never reach the app. They live in `strava_connections`, which has RLS
  enabled and no policies, so only the service role can read them. The app sees
  only "connected as X, last synced at Y".
* The OAuth `state` is HMAC-signed with the client secret and expires after 15
  minutes. The return address is either the app's own scheme or the web origin
  that started the connection, never one taken from the URL.
* Imports are idempotent: each Strava activity maps to a fixed row id, and
  `(user_id, source, external_id)` is unique.

**Guided run** (`apps/mobile/src/app/(app)/run/[id].tsx`). **Start run** on any
session gives a 3-2-1 countdown, then each step: time or distance left, Runna's
target pace against your current pace, and what's next. Voice cues announce each
step with its exact stated pace ("Rep 2 of 6. 400 meters at 6 55 per mile"),
each mile or kilometre split, "100 meters left" / "30 seconds left", and "ease
off" or "pick it up" when you're outside a stated range. They never announce a
pace Runna didn't give. Ending a run takes a press and hold, so a pocket tap
can't stop it. Without location access it runs in treadmill mode: timed steps
follow the clock, and you tap Next to end distance steps. The logic is
`features/run/recorder.ts` over the core `reduceSession` state machine, and is
unit tested with simulated GPS. On the web the screen stays awake while you run,
because iOS stops GPS for web apps when the screen locks.

### Strava setup (one time, about 3 minutes)

1. Create an API app at <https://www.strava.com/settings/api>. Set
   **Authorization Callback Domain** to your Supabase host, e.g.
   `abcd1234.supabase.co`.
2. Give the function its credentials. This one command is the only place the
   secret goes:

   ```bash
   supabase secrets set STRAVA_CLIENT_ID=<id> STRAVA_CLIENT_SECRET=<secret>
   ```

3. Apply the migration and deploy (`strava` runs with `--no-verify-jwt`, because
   Strava calls `/callback` and `/webhook` without a Supabase token; it checks
   sign-in itself for everything else):

   ```bash
   supabase db push
   ```

   ```bash
   pnpm functions:deploy
   ```

The first connection registers the webhook subscription automatically.

New Strava API apps allow **one athlete**: you. To connect a second person (for
example a partner using the same deployment), request more capacity from Strava
in the app's settings page.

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

3. Deploy the functions (`parse-plan`, and `fetch-calendar` for the web app). This copies `packages/core` into the function bundle first:

   ```bash
   pnpm functions:deploy
   ```

4. **Auth → URL Configuration**: set the Site URL to your Vercel URL.
   **Auth → Sign In / Providers → Email**: keep it enabled and turn **off**
   "Confirm email", so you can create an account with email and password without
   any email being sent. (Email codes need custom SMTP on newer Supabase projects,
   because the templates are locked without it. Once SMTP is set up, add
   `{{ .Token }}` to the Confirm signup and Magic Link templates to use the
   "Email me a code" option.)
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
| App (Vitest) | `pnpm --filter @cadence/mobile test` | Sync engine on real SQLite (conflicts, paging, details round-trip), private-link redaction and scrubbing, guided-run recorder with simulated GPS (cues, pause, treadmill, ending early), linking runs to sessions |
| Strava function (Deno) | `cd supabase/functions && deno test --allow-read --allow-env --config strava/deno.json strava/handler.test.ts` | Sign-in, signed/expiring state, return-address allowlist, token refresh, idempotent import, revoked access, webhook verification and events, no tokens in responses |
| Web end-to-end | `pnpm --filter @cadence/mobile test:e2e` | 15 checks on an emulated iPhone, including Strava connect → auto-match and a full guided run with simulated GPS |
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
