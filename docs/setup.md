# Setup

Requirements: Node 22, pnpm 10, a Supabase project, an Apple Developer account
(for Sign in with Apple and installing on your iPhone).

```bash
pnpm install
```

```bash
pnpm test
```

## 1. Supabase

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

## 2. The iPhone app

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

## 3. The web app (optional, free)

The same Expo code builds a website that runs full-screen from the iPhone home
screen. Background GPS, Apple Watch, Apple Health, haptics and Sign in with Apple
need the native app.

1. Set up Supabase first (section 1 above).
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

## 4. Strava (one time, about 3 minutes)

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
