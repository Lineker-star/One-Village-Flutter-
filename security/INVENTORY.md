# One Village — Attack-surface inventory (Phase 1)

Branch `security/hardening-2026-12-20`, based on `main` @ `9b03b9a`. Written 2026-12-20.
Phase 1 is inventory only: no code, config or database was changed to produce this file.
Production was only read: public HTTP response headers, one public RPC result, and zero-row
REST probes (`limit=0`, returns counts but no values). No user data was read and nothing was written.

> **Sensitivity.** This file maps the attack surface, including weaknesses that are not fixed
> yet. The GitHub repository is **public**. Keep this branch local, or move the file out of the
> repo, until the findings below are fixed.

---

## 1. Stack

| Item | Value |
|---|---|
| Frontend | React 19 SPA, Vite 6, Tailwind v4, `vite-plugin-pwa` (Workbox service worker + `public/push-sw.js`) |
| Backend | Express 4 app in `server.ts` (+ `server/adminRoutes.ts`, `server/claimRoutes.ts`), bundled by esbuild into `server.bundle.cjs`. On Vercel it runs as one serverless function, `api/index.js`. |
| Database / Auth / Storage / Realtime | Supabase project `meqegazofwxrzvviixhl`. The browser uses the **publishable** key; the server uses the **service-role** key. |
| Auth methods | Email + password; Google OAuth (`signInWithOAuth`, `src/lib/supabase.ts:612`); TOTP 2FA for admins (Supabase MFA). |
| Mobile | Capacitor 7 Android shell loading the live site (`capacitor.config.json`). A legacy Median.co wrapper is also supported (`src/lib/platform.ts`, OneSignal bridge). |
| Package manager | npm (`package-lock.json`). `npm ci` in CI. |
| Node | 22 (CI `setup-node`). Local: v22.23.2. There is no `engines` field and no `.nvmrc`. |
| Lint / tests | `npm run lint` = `tsc --noEmit`. **There is no automated test suite in the repo.** |
| Local Supabase | Supabase CLI 3.7.0 is available, but **Docker is not installed**, so `supabase start` cannot run here. There is no `supabase/config.toml`. Database changes need Docker or a staging project to be tested (see Manual actions). |

## 2. Entry points and routes

### 2.1 Browser (SPA, `src/main.tsx` → `src/App.tsx`)

The app has no URL router: views are internal state, plus a few paths and query parameters.

| Path / view | Access | Notes |
|---|---|---|
| `/` views `browse`, `ai`, `ads`, `jobs`, `professionals` | Public (visitor or signed in) | |
| views `dashboard`, `messages` | Signed in | Gated in the UI. The real protection is RLS. |
| `/claim#<token>` | Holder of a claim token | Offline provider activates the account an admin created (`src/components/ClaimAccount.tsx`). |
| `/console/<secret>` | Admin + TOTP (aal2) | Only the SHA-256 of the secret is in the code (`src/lib/adminLink.ts`). The link only hides the door; password, 2FA, `requireAdmin` and RLS protect it. |
| `/download`, `/download/android`, `/download/apk` | Public | `vercel.json` redirects to the GitHub release APK. |
| Query parameters | Public | `view`, `thread` (chat id), `chat` (provider id), `providerId`, `category`, `ref` (referral code) — `src/App.tsx`, `src/lib/deepLinks.ts`. |

### 2.2 HTTP API (`server.ts`; Vercel rewrites `/api/(.*)` → `api/index.js`)

Authentication is always a `Authorization: Bearer <Supabase JWT>` header, checked server-side with
`admin.auth.getUser(token)` (`userIdFromRequest`, `server.ts:1412`). No cookies are used, so
cross-site requests carry no ambient credentials.

| Route | Access | Notes |
|---|---|---|
| `GET /api/health` | Public | |
| `POST /api/ai-search` | Public, per-IP limit 40/min | AI category matching (Gemini). |
| `POST /api/ai-guide` | Public, 20/min | Translate / polish / pricing (Gemini). |
| `GET /api/ai/status` | Public | Reports whether AI keys are configured (true/false only). |
| `POST /api/chat`, `POST /api/chat/stream` | Public, 20/min | Assistant chat. Gemini, falling back to Coarena. |
| `POST /api/ai-vision` | Public, 8/min, 6 MB body | Image analysis. |
| `POST /api/chat/reset` | Public | Clears in-memory session memory by session id. |
| `POST /api/providers/:id/view` | **Public, unlimited** | In-memory view counter. |
| `GET /api/cron/refresh-popularity` | **Public, no secret** | In-memory recalculation. Not registered as a Vercel cron. |
| `GET /api/push/config` | Public | VAPID public key. |
| `POST /api/push/subscribe` | Public (binds a user only from a verified JWT) | Upsert into `push_subscriptions`. |
| `POST /api/push/unsubscribe` | **Public** | Deletes any subscription whose endpoint URL is known. |
| `GET /api/push/subscription-count` | **Public** | Total subscriber count. |
| `POST /api/push/event` | Signed in | Server re-reads the row and checks the caller created it. |
| `GET /api/referrals/me`, `POST /api/referrals` | Signed in | |
| `GET /api/promoted-ads` | Public | Strips payment fields. |
| `GET /api/promoted-ads/mine`, `POST /api/promoted-ads`, `POST /api/promoted-ads/:id/pay` | Signed in | "Pay" only records what the provider *says* they paid. An admin verifies before approving. |
| `POST /api/promoted-ads/:id/track-impression`, `/track-click` | **Public, unlimited** | Counter inflation is possible. |
| `/api/claim/preview`, `/api/claim/start`, `/api/claim` | Claim token + per-IP limits | `server/claimRoutes.ts`. |
| `/api/admin/*` (27 routes in `server/adminRoutes.ts`, plus `/api/admin/push/broadcast` and `/api/admin/push/send` in `server.ts`) | Admin role **and** aal2 JWT (`requireAdmin`, `server.ts:~110`) | Non-GET calls are written to `admin_audit_log`. |

There are no Supabase Edge Functions, no webhooks (the old MoMo webhook was removed) and no Vercel
cron jobs.

## 3. Supabase usage

"Client" means the browser with the user's JWT (role `anon` or `authenticated`). "Server" means
the service role, which **bypasses RLS**, so only the server code protects those paths.
Line numbers refer to `src/lib/supabase.ts` unless stated otherwise.

| Table / view | Client (browser) | Expected role | Server (service role) |
|---|---|---|---|
| `profiles` | select `*` own row (73); update own (632, 1225); select `id, full_name, avatar_url` of chat peers (2921); select `full_name, avatar_url, phone, whatsapp_number` of a chat peer (2948); select `full_name` (3032) | authenticated | admin list/edit/role/suspend; referral code; names for push; claim preview |
| `service_providers` | upsert own registration (2487); update own (738, 2715); selects for profile, verification status, admin pending list incl. **`id_card_number`, `id_card_front_url`, `id_card_back_url`** (857, 1316) | authenticated (admin for the pending list) | admin create/edit/verify/suspend |
| `public_provider_cards` (view) | select `*` (756, 785) | anon + authenticated | AI directory grounding (`server.ts:324, 1003`) |
| `provider_services` | upsert own (2521, 2666) | authenticated | admin merge/create |
| `service_categories` | select; insert (2657 — category creation from the wizard) | anon / authenticated | admin CRUD + merge (delete) |
| `category_suggestions` | insert (2538); select (804, 2580); update (2675 — admin) | authenticated / admin | — |
| `bookings` | insert (2759); select own as client/provider (2782, 2802); update status / confirm completion (2824, 2834) | authenticated | admin list / force-action; push events |
| `ratings` | insert (3129); select (3153, 3162); provider response update (3180) | anon (read) / authenticated | admin moderation, delete |
| `chats` | select / insert own pair (2853–2902) | authenticated | push event (`server.ts:1536`) |
| `chat_messages` | select by chat (2909, 2967); insert (2992) | authenticated | push event (`server.ts:1534`) |
| `community_ads` | select with poster **`phone, whatsapp_number`** (2330); insert / update / delete own (2378–2429) | anon (read) / authenticated | admin moderate / delete |
| `companies` | select; insert / update / delete own (1580–1722) | anon (read) / authenticated | admin delete |
| `job_postings` | select (public lists incl. poster **`phone`**, 2144); insert / update / delete own (1999–2065) | anon (read) / authenticated | push event; AI grounding |
| `job_applications` | insert (2186); select own / poster's applicants (2209, 2232); update status (2269) | authenticated | push event |
| `professional_profiles` | select (public directory incl. **`profiles.phone`**, 1494); upsert / delete own (1423, 1432) | anon (read) / authenticated | — |
| `push_subscribers` | upsert / update own (651, 659) — Median / OneSignal | authenticated | admin push send (`server.ts:1829`) |
| `push_subscriptions` | — (server only) | — | subscribe / unsubscribe / count / send |
| `referrals` | — (server only) | — | `/api/referrals*` |
| `promoted_ads` | — (server only) | — | `/api/promoted-ads*`, admin moderation |
| `admin_audit_log` | — (server only) | — | admin writes / reads; claim writes |
| `ads`, `transactions` | **not used by the code** | — | — (present in `init_schema`; check their RLS) |

RPC: the client calls none. `admin_mfa_satisfied()` exists for RLS and is executable by `anon`.

Realtime (`postgres_changes`, which enforces RLS): `chat_messages` INSERT (own threads + global
alerts), `bookings` INSERT/UPDATE, admin `service_providers` and `category_suggestions` INSERT.

Database functions defined in migrations: `admin_mfa_satisfied`,
`check_rating_comment_profanity`, `enforce_booking_update_rules`, `enforce_rating_response_rules`,
`handle_new_user`, `has_applied_to_job`, `is_poster_of_job`,
`protect_service_provider_verification_columns`, `recompute_provider_rating_stats`,
`refresh_service_popularity`, `set_updated_at`, `sync_service_provider_location`,
`touch_push_subscription_updated_at`. Each one's `SECURITY DEFINER` / `search_path` status still
needs checking.

RLS is enabled (according to the migrations) on all 21 tables. The live policies may differ from
the migrations: dashboard changes, and migrations never applied. They must be dumped read-only and
compared (see Manual actions).

## 4. Storage

| Bucket | Public? | Written by | Read via | Policies (from migrations) |
|---|---|---|---|---|
| `id-verification` | private | owner, at `<uid>/…` (`uploadProviderMedia` 1241); admin through a signed upload URL (`server/adminRoutes.ts:540`) | signed URL, 300 s (899, 1285) | owner insert / select; admin select (+ restrictive aal2 rule) |
| `provider-media` | **public** | owner `<uid>/…`; admin through a signed upload URL | `getPublicUrl` | public select; owner insert / update / delete |
| `provider-documents` (CVs) | private | owner `<uid>/…` | signed URL, 300 s | owner insert / select / delete; admin select; **public select of any file that is a published CV** |
| `chat-images` | **public** | any authenticated user, path `<chatId>/<ts>-<rand>.jpg` (3007) | **`getPublicUrl`** — permanent, unauthenticated URL | **anyone may SELECT (no `TO` clause, so `anon` too); any authenticated user may INSERT anywhere in the bucket**; update / delete check `foldername[1] = uid`, which never matches the `<chatId>/` paths |

## 5. Third-party services

| Service | Where | Data sent |
|---|---|---|
| Google Gemini (`@google/genai`) | server | User prompts, chat history, photos, provider directory snapshot |
| Coarena (OpenAI-compatible fallback) | server | Same as Gemini |
| Web Push (VAPID; browser vendors' push services) | server + `public/push-sw.js` | Notification title / body (chat preview text) |
| OneSignal (Median wrapper) | server `/api/admin/push/send`; client bridge | user ids (external_id), notification text |
| Supabase Auth email (signup / claim OTP) | Supabase | email addresses |
| Google OAuth | Supabase Auth | — |
| OpenStreetMap tiles, Unsplash images, Google Fonts | browser | visitor IP / referrer |
| WhatsApp (`wa.me` links), `tel:` links | browser | pre-filled text |
| GitHub Releases (APK download) | redirect | — |
| Payments | **none** (Mobile Money is "coming soon"; promoted-ad "pay" is manual) | — |
| Analytics | **none found** | — |

## 6. Environment variables

| Variable | Used in | Exposed to the browser? |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | `src/lib/supabase.ts`; also read by the server | **Yes** (by design; publishable key) |
| `VITE_VAPID_PUBLIC_KEY` | `src/lib/notifications.ts`, `src/lib/push.ts`, server | **Yes** (public key, by design) |
| `VITE_IOS_APP_STORE_URL` | `src/components/AppDownload.tsx` | Yes (URL) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | server | No |
| `SUPABASE_SERVICE_ROLE_KEY` | server only (5 references) | No — confirmed absent from the live bundle |
| `GEMINI_API_KEY`, `GEMINI_MODELS` | server | No |
| `COARENA_API_KEY`, `COARENA_URL`, `COARENA_MODEL` | server | No |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | server | No |
| `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY` | server | No |
| `NODE_ENV`, `PORT`, `VERCEL`, `DISABLE_HMR` | server / vite | No |

`.env*` is git-ignored except `.env.example` (variable names only). `server.ts` loads `.env.local`
with `override: true`. `vite.config.ts` has no `define` that would inline server variables.

**Secret scan:** tracked files and full git history were searched for Google API keys, Supabase
secret keys / service-role JWTs, `sk-` keys, GitHub tokens, private-key blocks and VAPID private
keys. **None were found.** No keystore or signing file is tracked (`android-signing/`, `*.p12`,
`*.jks` and `*.keystore` are ignored).

## 7. CI/CD and deployment

| File | What it does | Secrets |
|---|---|---|
| `.github/workflows/main.yml` | On push / PR to `main`: `npm ci`, `tsc`, build, smoke-test `/api/health`. No deploy step (Vercel's Git integration deploys). | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (public values). Runs on `pull_request`, but GitHub withholds secrets from fork PRs. No explicit `permissions:` block. Actions are pinned by tag, not SHA. |
| `.github/workflows/android.yml` | On `android/**` changes or manual run: build the signed APK, publish the `android-latest` release | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`. `permissions: contents: write`. Third-party `softprops/action-gh-release@v2` and `npx --yes @capacitor/assets@3` run in the job that holds the signing secrets. |
| `vercel.json` | SPA rewrites; `/assets` long cache; extra headers only on `/console/*` and `/claim`; APK redirects | — |
| `api/index.js` | Vercel function wrapping the Express bundle | — |
| `scripts/setup-admin.mjs` | One-off local script that creates the admin account (service role, run by the owner) | Reads `.env.local` |

**Live response headers** (read-only `curl -I`, 2026-12-20):

- `/`: `Access-Control-Allow-Origin: *`, HSTS `max-age=63072000` without `includeSubDomains; preload`. No CSP, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` or `Permissions-Policy`.
- `/api/*`: additionally `X-Powered-By: Express`. CORS preflight from an arbitrary origin returns 200.
- Apex `onevillage.site` → 308 to `www`.

**Dependencies** (`npm audit`, all including dev): 23 advisories — 3 critical, 10 high, 9 moderate, 1 low.

- Direct: `vite` (critical, dev server only), `vite-plugin-pwa` (moderate).
- Runtime-relevant transitive: `body-parser`, `qs` and `proxy-addr` (Express), `ws`, `dompurify` (jsPDF).
- The rest are build-time.

## 8. Preliminary observations to verify in Phase 2

Ranked by expected impact. Items 1 and 2 were **confirmed on the live database** on 2026-12-21
with zero-row probes as a signed-out visitor (`select=<columns>&limit=0` + `Prefer: count=exact`:
proves the column is readable and counts the rows without returning any value).

1. **CONFIRMED — national ID numbers readable by anyone.** The `service_providers` SELECT policy
   (`20260714010000_provider_discovery_updates.sql:109`) has no `TO authenticated` clause, and
   `verification_status = 'approved'` matches for signed-out visitors too. No column grant is
   revoked anywhere. A signed-out request for `id_card_number, id_card_front_url` returns 200
   over **3 rows**. The ID images themselves sit in the private bucket; the **numbers** and file
   paths do not.
2. **CONFIRMED — every profile's contact details readable by anyone.** The `profiles` policy
   `USING (true)` (`20260714050000_handle_new_user_trigger.sql:83`) exposes every column. A
   signed-out request for `phone, whatsapp_number, referral_code, role` returns 200 over **all
   22 profiles**. It is also used for joins: ads, jobs and CVs show the poster's phone.
3. **`chat-images` is world-readable and probably listable.** Public bucket, `SELECT` for everyone, and `getPublicUrl` links that never expire. Storage's list API runs through the same `SELECT` rule, so a signed-out visitor can probably enumerate and download every private chat photo. Any authenticated user can also upload into any chat's folder. (Not probed live: listing would
   return users' file names.)
4. **Unauthenticated write endpoints:** `/api/push/unsubscribe`, `/api/cron/refresh-popularity`, `/api/providers/:id/view`, `/api/promoted-ads/:id/track-*`. Also `/api/push/subscription-count` discloses the subscriber count.
5. **Missing security headers / CORS `*`; `X-Powered-By` disclosure.**
6. **Rate limiter** is in-memory per serverless instance, so it is only a soft limit on Vercel.
7. **Client-side category creation** (`service_categories` insert) and **`ads` / `transactions`** tables: confirm their RLS.
8. **Dependency advisories** (Express chain, `ws`, `dompurify`).
9. **CI hardening:** add explicit `permissions: contents: read` to `main.yml`; pin third-party actions by SHA in the signing job.

## 9. Fix status (branch `security/hardening-2026-12-20`, 2026-12-21)

All database fixes were tested on a local PostgreSQL 17 copy built from the 29 repo migrations, with
Supabase's roles, `auth.*` and `storage.*` stubbed. Docker isn't installed, so `supabase start` was not
available. Each case was run as anon, a member, the owner, an admin without 2FA (aal1) and an admin
with 2FA (aal2). Nothing was run against production.

| # | Finding | Fix | Commit |
|---|---------|-----|--------|
| 1 | ID numbers / paths readable by anyone | Per-column SELECT grants without `id_card_*`; `get_provider_id_documents()` for the owner and aal2 admins (`20261221000000`) | c3d4139 |
| 2 | Phones / referral data readable by anyone | Per-column grants: anon gets public fields, members also get phone / WhatsApp, the owner reads the full row through `get_my_profile()`, and codes resolve through `resolve_referral_code()` (`20261221010000`) | 5b58538 |
| 3 | `chat-images` public / listable / uploads anywhere | Bucket private (10 MB, `image/*`). A restrictive policy allows participants of the path's chat only, and the client signs URLs, including for old messages (`20261221020000`) | 927b69b |
| 4 | Open server endpoints, X-Powered-By | Unsubscribe needs the subscription's auth key or the bound user; cron needs `CRON_SECRET`; subscriber count is admin-only; counters take UUIDs only and are rate-limited | 6bf6f4b |
| 5 | Headers / CORS | CSP, HSTS + includeSubDomains, nosniff, XFO, Referrer-Policy, Permissions-Policy, COOP, site-origin ACAO | c37d80f |
| 6 | Rate limiter is per instance | **Not changed** (needs a shared store such as Upstash or Supabase; see decisions) | — |
| 7 | `service_categories` / `ads` / `transactions` | Checked. Categories: admins only. Transactions: read-only for the parties. `ads`: a provider can mark their own row `active`, but no code reads the table (promoted ads use `promoted_ads`, server-only). Left as is. RLS is enabled on every public table. | — |
| 8 | Dependencies | `npm audit fix` + express update: 23 → 5 advisories, 0 in production dependencies. Left: glob / minimatch (workbox-build) and tar (@capacitor/cli), build-time only, which need major upgrades | c7e36b5 |
| 10 | Admin accounts identifiable (`profiles.role` public) | Policies call `is_admin()` instead of reading role; role not readable by anon / members; admin rows hidden from non-admins and from `public_provider_cards` (`20261221030000`) | b550bff |
| 9 | CI | `main.yml` contents: read; all actions pinned by SHA; `@capacitor/assets@3.0.5` pinned | 3cda942 |

### Behaviour changes

- Admin accounts no longer appear anywhere for other users: a chat with an admin shows "Membre One Village".
- Signed-out visitors no longer see phone / WhatsApp on community ads (they must sign in). Signed-in
  members still see them everywhere they did before.
- New chat photos are stored as private paths and shown through 1-hour signed URLs. Someone outside
  the chat, including an admin, can no longer open a chat photo link.
- `GET /api/cron/refresh-popularity` returns 404 until `CRON_SECRET` is set. Nothing schedules it today.
- `GET /api/push/subscription-count` needs an admin session (nothing in the app calls it).

## 10. Phases 2–4 (branch `security/hardening-2026-12-21`, 2026-12-21)

### Phase 2: Secrets and sensitive data

- **gitleaks, full history:** two `generic-api-key` hits, in `.env.example` (commit 75705e4, line 4) and
  `.env.local` (commit e307c73, line 5). Both are the Supabase URL and the **publishable** key, which are
  public by design. No server secret was ever committed, so no history rewrite is needed.
- **gitleaks, working tree:** a PKCS#12 keystore in `android-signing/`, a key in `android-signing/README.txt`
  and five values in `.env.local`. All are git-ignored and untracked: local only. trufflehog is not installed.
- **Client bundle:** no server secret in `src/` or `dist/`. The only `VITE_*` values are the Supabase URL,
  the publishable key, the VAPID **public** key and the iOS store URL.
- **URLs:** no personal data in query strings. The OAuth `redirectTo` is the site origin.
- **Browser storage:** chat history, the outbox, read markers, the referral code and the onboarding flags
  are now wiped at sign-out, along with the old private SW caches.
- **Server:** the AI chat no longer keeps transcripts in memory. Error responses no longer include
  upstream `details`. `console.log/info/debug` are stripped from the production client build.

### Phase 3: Dependencies and supply chain

- `npm audit`: **0 vulnerabilities**. glob and tar are pinned to fixed versions through `overrides`
  (build-time tools only; the build and `cap sync android` were checked).
- Unused `autoprefixer` was removed (the CSS output is byte-identical). `zod` was added for validation.
  No abandoned or typosquatted packages were found.
- The lockfile is committed and Vercel installs with `npm ci`. Dependabot runs weekly for npm (minor and
  patch updates grouped) and GitHub Actions.

### Phase 4: OWASP Top 10:2025

| Area | Result | Commit |
|---|---|---|
| A01 Access control | Members can no longer set their own verification status, rating, booking status, sender id, `referred_by` or `referral_code`, or edit job applications beyond `status`. Database triggers and RLS enforce this. | 11635bd |
| A02 Misconfiguration | The service worker caches public data only (categories, provider cards, public images, public API). Everything else under Supabase and `/api/` is network-only, and the old private caches are purged. | 9a80390 |
| A03 Supply chain | See Phase 3. | 490cd76, a2e867a, ee4372d |
| A04 Crypto | Session ids and file names use `crypto.getRandomValues` instead of `Math.random`. | 3b58534, 42beb6d |
| A05 Injection / XSS | No `dangerouslySetInnerHTML`. AI markdown renders only `http(s)` links. User-entered website, portfolio and social links are accepted only as `http(s)` on save and on display. `.or()` filters use only the session uid or ids read from the database. No SQL is built from strings. | 2f9636c |
| A06 Insecure design | Per-user database rate limits: chat 30/min and 800/day, ads 5/day, jobs 10/day, applications 30/day, companies 3/day, bookings 20/day, category suggestions 10/day. A referral is recorded only through `/api/referrals` (self-referral, existing referrer and the 30-day window are checked on the server). | 11635bd |
| A08 Integrity | Zod schemas on every API body; UUID `:id` checks; magic-byte checks on ai-vision and on uploads, with the stored type taken from the bytes; images re-encoded client-side; bucket size and MIME limits; CHECK constraints (lengths, prices, phone format, `http(s)` website, enums). | 080614e, 42beb6d, 11635bd |
| A09 Logging | Admin verification decisions, role changes and admin deletions (ratings, ads, jobs, companies, messages) are written to `admin_audit_log` by database triggers. | 11635bd |
| A10 Errors | `requireAdmin` fails closed on every error path (401/403/503/500). | — |
| Redirects | OAuth goes back to the site origin. Push broadcast links must be in-app paths (`/…`, not `//host`). | 080614e |

Tested locally: all 34 migrations on PostgreSQL 17, with the integrity suite covering cases 1a–9; the
Zod schemas (21 cases); a live request probe against the built server bundle; then lint and build.

### Behaviour changes (Phases 2–4)

- Signing out wipes the local chat history, the offline outbox and the read markers on that device.
- The AI assistant forgets a conversation once the page closes (the server keeps nothing).
- A new provider profile always starts as **pending** with no rating, whatever the client sends.
- Posting too fast returns "Trop de publications en peu de temps. Réessayez plus tard."
- Uploads above 10 MB, or files that are not real images or PDFs, are refused before upload.
- A website or link that isn't `http(s)` is refused with a message, and bare domains get `https://`.
- Malformed API requests get a 400 "Requête invalide (field)."
- The new CHECK constraints are `NOT VALID`: existing rows are not re-checked, but any new or edited row must pass.

## 11. Phases 5–7 (branch `security/hardening-phase5-7-2026-12-21`, 2026-12-21)

Reviewed from the live catalogs (read-only queries) and the Supabase advisors. Every database change is
in `20261221050000_least_privilege_rls.sql`, tested by `supabase/tests/rls_security.sql` (120 checks,
also run in CI by `.github/workflows/db-tests.yml`; locally: `npm run test:rls`).

### Phase 5: database, storage, functions

| Area | Before | After |
|---|---|---|
| Grants | anon held INSERT/UPDATE/DELETE/TRUNCATE on almost every table (RLS was the only barrier; TRUNCATE bypasses RLS) | anon is read-only and only on public listing data; TRUNCATE/TRIGGER/REFERENCES/MAINTAIN revoked from the API roles; audit log, push endpoints and paid promotions are service-role only; default privileges keep new tables the same |
| RLS | enabled everywhere, not forced; overlapping permissive policies; implicit WITH CHECK; `auth.uid()` evaluated per row | FORCE RLS on every table; one permissive policy per table, operation and role set; explicit WITH CHECK on every UPDATE; `(SELECT auth.uid())` |
| Privileged columns | guarded by triggers (verification, rating, booking terms, referral) | unchanged and covered by tests; a job posting may only name a company its poster owns; no self-rating |
| Functions | 24 SECURITY DEFINER functions callable over `/rpc`; 6 with `search_path=public`, 4 with none | helpers and triggers moved to a `private` schema (not exposed); every function pins `search_path = ''`; only `get_my_profile` and `get_provider_id_documents` are callable, by members, and both check `auth.uid()` |
| Views | `public_provider_cards` ran with its owner's rights | `security_invoker = true`; admins are excluded by the profiles RLS |
| `service_popularity` | readable by anyone (booking revenue per category) | closed to the API roles; its refresh trigger runs as the owner |
| `spatial_ref_sys` (PostGIS) | writable by anon through the API | a statement trigger refuses writes from anon and authenticated |
| Storage | policies per bucket | one policy per operation; writes only in the user's own folder; ID files and private CVs: owner and 2FA admins; chat photos: participants, path `<chat_id>/<uuid>`; MIME lists narrowed (ID files and documents: JPEG, PNG, PDF) |
| Realtime | — | only `postgres_changes` channels are used, and Realtime applies the caller's RLS; `realtime.messages` has no policy, so private broadcast channels stay closed |
| Edge Functions | none deployed | — |
| Indexes | 21 foreign keys without an index | covering indexes added |

**Advisor findings left on purpose:**
- `extension_in_public` (PostGIS, unaccent) and `rls_disabled_in_public` (`spatial_ref_sys`): both extensions
  belong to `supabase_admin`. Moving them needs `DROP EXTENSION`, which would drop `service_providers.location`.
  Writes to `spatial_ref_sys` are blocked by the trigger above.
- `authenticated_security_definer_function_executable` for the two app RPCs: they need the definer's rights
  and check the caller themselves.
- `rls_enabled_no_policy` (info) for `admin_audit_log`: service role only, by design.
- `unused_index` (info): recent indexes, kept.

### Phase 6: authentication

- Roles come from `profiles.role`, which members cannot change (tested). Admin access needs that role
  **and** a 2FA (aal2) session, checked on the server and in RLS.
- **Fixed:** claim-flow verifier accounts were recognised by `user_metadata`, which members can edit;
  the marker is now in `app_metadata`.
- **Fixed:** sign-in and sign-up show fixed messages that don't reveal whether an address has an account.
  New passwords need 8+ characters with upper case, lower case and a digit (sign-up and claim).
- Sign-out calls `signOut()` and wipes local data (Phase 2). OAuth returns to the site origin.
- Live config (from `supabase config pull`): email confirmation on, TOTP on, Google on, 8-digit OTP,
  **site URL `http://localhost:3000`**, redirect URLs `https://onevillage.site` and `https://www.onevillage.site`.
  Everything else is at the defaults: minimum password length 6, no complexity, no CAPTCHA, leaked-password
  protection off. See the checklist below.

### Phase 7: Vercel

- Headers have been enforced since Phase 1 and were checked on the live site with no CSP violation (that check
  replaced the Report-Only step). Now also: HSTS `preload`, camera and microphone disabled (unused), and the
  site-wide `Access-Control-Allow-Origin` removed (nothing is cross-origin).
- `public/` and `dist/` hold no source maps, env files or backups; `.well-known` holds the app-link files.
- The service worker caches public data only (Phase 4).
- Auth alerting: `.github/workflows/auth-alerts.yml` checks the Auth logs hourly (counts only).

### Behaviour changes (Phases 5–7)

- Signed-out visitors can no longer read the legacy `ads` table, `service_popularity`, or providers'
  rejection reasons and CV paths (the app never showed them).
- A job posting can only be linked to a company its poster owns.
- The categories of providers who are not approved are hidden from the public.
- ID files and documents: JPEG, PNG or PDF only (photos are already converted to JPEG on the device).
- New passwords: 8+ characters with upper case, lower case and a digit. Existing passwords keep working.
- A wrong e-mail and a wrong password give the same message.
- **For later migrations:** the helpers are now `private.is_admin()`, `private.is_regular_member()`, etc.,
  and new functions are not executable by `anon` unless granted explicitly.

## 12. Phases 8–10

See `security/SECURITY_REPORT.md`: CI/CD hardening, the security audit log, client error reporting,
`SECURITY.md`, the consolidated findings table and the manual-actions checklist.

## Manual actions

Do these in this order. The client changes for findings 2 and 3 fall back gracefully if they reach
production first; finding 1's admin ID view does not, so apply the migrations before merging.

- [x] **Apply the Phase 1 migrations on production** (`20261221000000`–`20261221030000`): done and
      verified 2026-12-21 (anon gets 401 on `id_card_number`, `phone` and `role`).
- [x] **Merge** `security/hardening-2026-12-20` into `main`: done (PR #1), redeployed and checked live.
- [x] **Phases 2–4:** `20261221040000` applied on production and `security/hardening-2026-12-21` merged (PR #2).
- [x] **gitleaks in CI:** `.github/workflows/gitleaks.yml` (PR #9).
- [x] **Phases 5–7:** `20261221050000` applied on production and PR #17 merged.
- [x] **Members-only content:** `20261221060000` applied on production and PR #18 merged.
- [x] **Phases 8–10:** apply `20261221070000_security_audit_log.sql`, then merge
      `security/hardening-phase8-10-2026-12-21`. The full checklist from here on is in
      `security/SECURITY_REPORT.md` section 4, which replaces this list.
- [x] **Auth alerts** (done 2026-12-22): Supabase → Account → Access Tokens → *Generate new token* (for example "auth-alerts");
      GitHub → repository → Settings → Secrets and variables → Actions → *New repository secret* named
      `SUPABASE_ACCESS_TOKEN` with that value (or in a terminal: `gh secret set SUPABASE_ACCESS_TOKEN` and
      paste it at the hidden prompt). Then Actions → *Auth alerts* → *Run workflow* once to check.
      Failed runs e-mail you when GitHub → Settings → Notifications → Actions is set to e-mail.
- [x] **Supabase → Authentication → URL Configuration** (done 2026-12-22): Site URL `https://www.onevillage.site` (was
      `http://localhost:3000`, which e-mail links fall back to). Redirect URLs: only
      `https://www.onevillage.site/**` and `https://onevillage.site/**` (plus `http://localhost:3000/**` only
      while developing locally). No `*.vercel.app` wildcard.
- [ ] **Supabase → Authentication → Sign In / Providers → Email:** Confirm email ON (already on);
      Secure email change ON (confirms both addresses); Secure password change ON; minimum password length 8;
      password requirements "lowercase, uppercase letters and digits"; email OTP expiry 3600 s or less.
- [ ] **Supabase → Authentication → Attack Protection:** Leaked password protection ON (HaveIBeenPwned; Pro plan).
      **Do not turn on CAPTCHA yet:** the sign-in, sign-up and claim screens don't send a CAPTCHA token, so every
      sign-in would fail. Ask me to add Cloudflare Turnstile first.
- [ ] **Supabase → Authentication → Rate Limits:** review e-mails (30/h today), sign-ups and sign-ins
      (30 per 5 min per IP) and token verifications (30 per 5 min per IP).
- [ ] **Supabase → Authentication → Sessions:** access-token expiry 3600 s; refresh-token rotation ON with a
      10 s reuse interval (the defaults; confirm). MFA → TOTP stays ON.
- [ ] **Google Cloud Console → APIs & Services → Credentials → the OAuth client:** Authorized JavaScript origins
      only `https://www.onevillage.site` and `https://onevillage.site`; Authorized redirect URI only
      `https://meqegazofwxrzvviixhl.supabase.co/auth/v1/callback`. Keep the client secret only in Supabase.
- [ ] **Vercel → Settings → Environment Variables:** `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, the VAPID private
      key, AI keys and SMTP keys set for Production only. Previews must not get production secrets (a preview runs
      any branch, including Dependabot's); if previews need a database, use a Supabase branch or a staging project.
- [ ] **Vercel → Settings → Deployment Protection:** Vercel Authentication ON for preview deployments.
- [ ] **Vercel → Firewall:** keep Attack Challenge Mode for incidents; add rate-limit rules (for example 20 requests
      per minute per IP) for paths starting `/api/claim`, `/api/ai-` and `/api/push/`.
- [ ] **Vercel → Team → Members:** 2FA on for every member; remove anyone who no longer needs access.
- [ ] **Vercel → Settings → Domains:** `onevillage.site` is connected to Production (2026-12-22, for HSTS preload);
      remove unused domains.
- [x] **Decided 2026-12-21:** professional profiles, CVs and full company pages are for signed-in members only
      (`20261221060000`). Anonymous visitors keep a company name and logo next to public job postings.
- [x] **Data decisions (confirmed 2026-12-21):** signed-in members see every member's phone / WhatsApp;
      admin identities are never shown to non-admins (`20261221030000`). Still open: approved providers'
      latitude / longitude / address_text stay public for the map.
- [x] **HSTS preload** (submitted 2026-12-22, status "pending" at hstspreload.org; requested 2026-12-21; no other subdomain or mail record exists). hstspreload.org rejects the
      domain today because the apex redirect is Vercel's domain-level redirect, which sends Vercel's default
      `max-age=63072000` without `includeSubDomains; preload`. `vercel.json` now redirects the apex itself, so:
      1. Vercel → Project → Settings → Domains → `onevillage.site` → *Edit* → choose *Connect to an environment:
         Production* instead of *Redirect to www.onevillage.site* → Save.
      2. Check: `curl -sI https://onevillage.site/` shows a 308 to www **and** the full HSTS header.
      3. Submit `onevillage.site` at https://hstspreload.org (tick both owner boxes).
- [ ] **CRON_SECRET (optional):** to schedule the popularity job, add a random `CRON_SECRET` in Vercel →
      Project → Settings → Environment Variables (Production) and a `crons` entry in `vercel.json`.
- [ ] **Shared rate limiting (optional):** to make the limits hold across serverless instances, add
      Upstash Redis (Vercel Marketplace) and give me the env var names; I'll wire it in.
- [ ] Earlier pending items still apply: `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, run
      `scripts/setup-admin.mjs` with a new password, optional SMTP.
- [x] Keep this file off the public repository until the migrations are live (all live since 2026-12-21).
