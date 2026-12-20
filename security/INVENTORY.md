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

## Manual actions (so far)

- [ ] **Decide where Phase 2 database fixes are tested.** Either install Docker Desktop so `supabase start` works here, or create a staging Supabase project and share its URL / publishable key (never the production service-role key).
- [ ] **Allow a read-only dump of the live RLS policies, column grants and storage policies.** In the SQL editor, run `select * from pg_policies;` and send me the output, or connect the Supabase MCP / CLI with a read-only role. Without it I can only audit the migrations, not the live state.
- [ ] Keep this file off the public repository until the findings are fixed.
