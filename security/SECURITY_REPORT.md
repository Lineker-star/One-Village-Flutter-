# One Village security report

**Scope:** web app (https://www.onevillage.site), Express API (`server.ts`, Vercel), Supabase project
`meqegazofwxrzvviixhl` (Postgres, Auth, Storage), Android shell (Capacitor), GitHub repository and CI.
**Period:** 2026-12-20 to 2026-12-21, Phases 1–10.
**Method:** code review, live read-only probes as a signed-out visitor, read-only catalog queries and Supabase
advisors, a local PostgreSQL 17 copy built from every migration, automated tests, and CI scanners (gitleaks,
Semgrep, CodeQL, npm audit). No write was made in production without explicit approval, and none was a
destructive change. The detailed working notes are in `security/INVENTORY.md`.

## 1. Executive summary

**Before: critical.** Anyone with the public web key could read through the Supabase API:
- every provider's national ID card number;
- every member's phone, WhatsApp number, referral code and role, including which accounts were administrators.

Anyone could also list and download private chat photos. The anonymous role could write to, and
`TRUNCATE`, almost every table. Members could approve their own provider listing, change ratings and
booking terms, and upload into other people's folders. 24 privileged database functions were callable
over the API. There were no security headers, no input validation, no audit trail of security events and
no security checks in CI.

**After: low residual risk, with dashboard settings still to finish.**
- **Database:**
  - access is least-privilege, row-level security is forced on every table, and 143 automated checks run on every pull request;
  - ID documents, contact details, chats, CVs and admin identities are visible only to the people who should see them;
  - privileged changes are enforced by the database, not the client;
  - security events go to an append-only audit log.
- **API:** validates every body, checks uploads by their real file type, and rate-limits public endpoints.
- **Site:** sends strict security headers.
- **CI:** scans each change for secrets, vulnerable dependencies and insecure code.

Most of what remains is in dashboards (section 4): the Supabase Site URL, password rules, branch
protection, Dependabot alerts and Vercel environment scoping. A few risks are accepted, with reasons
(section 6).

| | Critical | High | Medium | Low | Total |
|---|---|---|---|---|---|
| Found | 1 | 9 | 19 | 11 | 40 |
| Fixed in code / database | 1 | 9 | 15 | 6 | 31 |
| Needs manual action | 0 | 0 | 4 | 2 | 6 |
| Accepted risk | 0 | 0 | 0 | 3 | 3 |

## 2. Findings

OWASP categories follow the OWASP Top 10:2025: A01 Broken Access Control, A02 Security Misconfiguration,
A03 Software Supply Chain Failures, A04 Cryptographic Failures, A05 Injection, A06 Insecure Design,
A07 Authentication Failures, A08 Software or Data Integrity Failures, A09 Logging & Alerting Failures,
A10 Mishandling of Exceptional Conditions.

| ID | Title | Severity | OWASP | Location | Description | Fix applied | Commit | Status |
|---|---|---|---|---|---|---|---|---|
| F-01 | National ID numbers readable by anyone | Critical | A01 | `service_providers` (`id_card_number`, `id_card_*_url`); policy in `20260714010000_provider_discovery_updates.sql:109` | The public SELECT policy applied to signed-out visitors and every column was granted, so `id_card_number` and the ID image paths of approved providers were public (confirmed live, 3 rows). | Per-column grants without `id_card_*`; `get_provider_id_documents()` for the owner and admins with 2FA (`20261221000000`) | c3d4139 | Fixed |
| F-02 | Contact details, referral codes and roles of all profiles public | High | A01 | `profiles`; `20260714050000_handle_new_user_trigger.sql:83` | `USING (true)` and full grants exposed phone, WhatsApp, referral code and role of all 22 profiles to signed-out visitors. | Column grants: anon gets public fields, members also phone/WhatsApp (owner decision), owner reads the full row via `get_my_profile()` (`20261221010000`) | 5b58538 | Fixed |
| F-03 | Chat photos public, listable, uploadable into any chat | High | A01 | Storage bucket `chat-images` | Public bucket with SELECT for everyone and permanent public URLs; any member could upload into any chat folder. | Private bucket, participant-only policy, 1-hour signed URLs (`20261221020000`); paths `<chat_id>/<uuid>` | 927b69b, 4ec2c54 | Fixed |
| F-04 | Administrator accounts identifiable | High | A01 | `profiles.role`, `public_provider_cards` | Anyone could list admin accounts, which made them targets. | `is_admin()` checks; role unreadable by anon and members; admin rows hidden from non-admins (`20261221030000`) | b550bff | Fixed |
| F-05 | Anonymous role could write and TRUNCATE almost every table | High | A01 | Table grants (all public tables) | RLS was the only barrier; `TRUNCATE` bypasses RLS. | anon read-only, on public listing data only; TRUNCATE/TRIGGER/REFERENCES/MAINTAIN revoked from API roles; default privileges updated (`20261221050000`) | 402e15a | Fixed |
| F-06 | 24 SECURITY DEFINER functions callable over `/rpc`, mutable `search_path` | High | A01 | `public` functions | Helpers and triggers ran with owner rights and could be called directly; 10 had no pinned `search_path`. | Moved to a non-exposed `private` schema; `search_path = ''` everywhere; EXECUTE revoked (`20261221050000`) | 402e15a | Fixed |
| F-07 | Members could change privileged fields | High | A01 | `service_providers`, `ratings`, `bookings`, `chat_messages`, `job_applications`, `profiles` | Clients could set their own verification status, rating, booking terms/status, sender id, `referred_by`. | Guard triggers, RLS WITH CHECK, CHECK constraints (`20261221040000`) | 11635bd | Fixed |
| F-08 | Stored XSS through user links | High | A05 | `src/lib/safeUrl.ts:4`; company/portfolio/social links | `javascript:`/`data:` URLs were saved and rendered in `<a href>`. | Only `http(s)` accepted on save and on display | 2f9636c | Fixed |
| F-09 | Claim-flow verifier trusted from `user_metadata` | High | A07 | `server/claimRoutes.ts:49` | Members can edit `user_metadata`, so a member could mark themselves as a claim verifier. | Marker moved to `app_metadata` (server-only); legacy value only for never-signed-in accounts | 6fd5d27 | Fixed |
| F-10 | Open / unauthenticated server endpoints | High | A01 | `server.ts:1526`, `server.ts:864`, `/api/providers/:id/view`, `/api/promoted-ads/:id/track-*` | Anyone could unsubscribe others' push endpoints, trigger the cron job, inflate counters, read the subscriber count. | Auth key or bound user for unsubscribe; `CRON_SECRET`; admin-only count; UUID checks and rate limits | 6bf6f4b | Fixed |
| F-11 | No security headers, `Access-Control-Allow-Origin: *`, `X-Powered-By` | Medium | A02 | `vercel.json:24` | No CSP, HSTS, framing or MIME protections. | CSP, HSTS (`includeSubDomains; preload`), nosniff, XFO DENY, Referrer-Policy, Permissions-Policy, COOP; site-wide ACAO removed | c37d80f, ab0e6c0 | Fixed |
| F-12 | Vulnerable dependencies | Medium | A03 | `package.json`, lockfile | 23 npm advisories (Express chain, ws, dompurify, glob, tar). | Updates and overrides; `npm audit`: 0 | c7e36b5, 490cd76 | Fixed |
| F-13 | Service worker cached signed-in responses | Medium | A02 | `vite.config.ts:80` | Private API/Supabase responses were cached on shared devices. | Public data only; private caches purged on load | 9a80390 | Fixed |
| F-14 | Personal data left in the browser after sign-out | Medium | A06 | `src/lib/localData.ts:28` | Chat history, outbox, read markers and referral code stayed on the device. | Wiped at sign-out | 3b58534 | Fixed |
| F-15 | AI transcripts kept on the server; upstream error details returned | Medium | A10 | `server.ts` (AI routes) | Conversations were kept in memory; errors leaked provider details. | No transcript storage; generic errors | f2aa7a5 | Fixed |
| F-16 | No validation of API request bodies | Medium | A08 | `server/validation.ts` | Handlers trusted arbitrary JSON. | Zod schemas on every body; UUID `:id` checks | 080614e | Fixed |
| F-17 | Upload type trusted from the file name | Medium | A08 | `src/lib/uploadCheck.ts`; storage buckets | A renamed HTML/SVG file could be stored as an image. | Magic-byte check, 10 MB limit, sniffed content type; bucket MIME lists narrowed | 42beb6d, 402e15a | Fixed |
| F-18 | Overlapping permissive policies, implicit WITH CHECK, RLS not forced | Medium | A01 | All public tables | Hard to reason about; owner bypass; per-row `auth.uid()` calls. | One policy per operation and role set, explicit WITH CHECK, FORCE RLS, `(SELECT auth.uid())` | 402e15a | Fixed |
| F-19 | `public_provider_cards` view ran with owner rights | Medium | A01 | View `public_provider_cards` | Bypassed the caller's RLS. | `security_invoker = true` | 402e15a | Fixed |
| F-20 | `spatial_ref_sys` writable through the API | Medium | A01 | `public.spatial_ref_sys` (PostGIS) | Owned by `supabase_admin`, RLS can't be enabled by the project. | Statement trigger refuses writes from API roles | 402e15a | Fixed |
| F-21 | Account enumeration and weak password rule | Medium | A07 | `src/lib/authErrors.ts`, `src/lib/passwordPolicy.ts` | Errors revealed whether an e-mail had an account; 6-character passwords. | Neutral messages; 8–72 chars with upper, lower and digit in the app | ef3aed9 | Fixed (server-side rule: see M-S2) |
| F-22 | Professional profiles, CVs and company pages public | Medium | A01 | `professional_profiles`, `companies`, `provider-documents` | Owner decided these are for members only. | anon refused; company name/logo kept for job listings (`20261221060000`); members-only screen | b7cf3d9, fdfaed1 | Fixed |
| F-23 | No alerting on authentication abuse | Medium | A09 | `.github/workflows/auth-alerts.yml` | Brute force or mass sign-ups would go unnoticed. | Hourly Auth-log thresholds; failing run e-mails the owner | d470fcb | Needs manual action (token, M-G6) |
| F-24 | No audit trail for security events | Medium | A09 | `public.audit_log` | Role changes, ID decisions, booking status changes and account deletions were not recorded (admin console actions only). | Append-only `audit_log` written by triggers, readable by admins with 2FA, shown in the console (`20261221070000`) | 5d994a5, 54eb22b | Fixed (migration pending, M-S1) |
| F-25 | No client error reporting | Medium | A09 | `src/lib/errorReport.ts`, `server.ts:573` | Front-end crashes were invisible. | Scrubbed reports (no path, e-mail, phone, id, token) to `/api/client-error` → Vercel logs | aa51942 | Fixed |
| F-26 | No security checks in CI | Medium | A03 | `.github/workflows/security.yml` | Nothing stopped a vulnerable dependency, secret or injection bug from merging. | Lint, unit tests, `npm audit`, gitleaks, Semgrep, CodeQL on every PR; RLS tests on every PR; ZAP on previews | 285d144, 73c9d91, c8d53ee | Fixed |
| F-27 | `main` not protected; Dependabot alerts off | Medium | A03 | GitHub settings | Anyone with push access could push or force-push to `main` without checks; no vulnerability alerts. | Checklist M-G1–M-G3 | — | Needs manual action |
| F-28 | Supabase Site URL is `http://localhost:3000` | Medium | A02 | Supabase → Auth → URL Configuration | E-mail links fall back to localhost. | Checklist M-S3 | — | Needs manual action |
| F-29 | Production secrets may reach preview deployments | Medium | A02 | Vercel → Environment Variables | A preview builds any branch, including Dependabot's. | Checklist M-V1, M-V2 | — | Needs manual action |
| F-30 | Workflow hardening gaps | Low | A03 | `.github/workflows/*` | Checkout kept the token on disk; Android job had write rights at workflow level; RLS tests path-filtered. | `persist-credentials: false`; job-level `contents: write` in `production-android` environment; RLS tests on every PR; actions pinned to SHAs; Dependabot 7-day cooldown | 3cda942, 73c9d91, f7246aa | Fixed (environment reviewers: M-G4) |
| F-31 | Public write endpoints without rate limits | Low | A06 | `server.ts:63` (`perIp`) | Push, referral and promoted-ad endpoints could be spammed. | Per-IP limits | c955173 | Fixed |
| F-32 | `Math.random` for ids and file names | Low | A04 | `src/lib/*` | Predictable identifiers. | `crypto.getRandomValues` / `randomUUID` | 3b58534, 42beb6d | Fixed |
| F-33 | `service_popularity` revenue data public | Low | A01 | Materialized view `service_popularity` | Booking revenue per category readable by anyone. | Closed to API roles; refresh runs as owner | 402e15a | Fixed |
| F-34 | No vulnerability disclosure policy or incident plan | Low | A09 | `SECURITY.md` | No safe way to report; no runbook. | Private reporting, testing rules, incident checklist | d8df274 | Fixed (enable private reporting: M-G5) |
| F-35 | HSTS preload not accepted | Low | A02 | Vercel domain redirect for `onevillage.site` | The apex redirect sends Vercel's default HSTS without `preload`. | `vercel.json` apex redirect; Vercel domain setting | 44f163b | Fixed 2026-12-22: both hosts send the full header; preload submitted (status "pending") |
| F-36 | Leaked-password protection off, no CAPTCHA | Low | A07 | Supabase → Auth → Attack Protection | Credential stuffing relies on rate limits only. | Checklist M-S4; CAPTCHA needs a Turnstile client change first | — | Needs manual action |
| F-37 | Rate limiter is per serverless instance | Low | A06 | `server.ts:49` | Limits reset per instance; a distributed attacker can exceed them. | Database-side limits cover writes; Vercel Firewall rules recommended (M-V3) | — | Accepted risk |
| F-38 | PostGIS and unaccent in `public`; PostGIS SECURITY DEFINER `st_estimatedextent` executable | Low | A02 | Extensions owned by `supabase_admin` | Supabase advisor findings. | Moving needs `DROP EXTENSION` (would drop `service_providers.location`); functions are harmless read-only stats | — | Accepted risk |
| F-39 | Approved providers' coordinates and address public | Low | A01 | `service_providers.location`, `address_text` | Column SELECT revoked from `anon` and `authenticated`. The server (`GET /api/providers/:id/location`) returns a ~1 km grid square by default; the exact pin and address only to signed-in members when the provider turns on `show_exact_location`, and always to the provider. | Private by default; owner to confirm (section 4) | `20261222110000` | Fixed (pending production migration) |
| F-40 | Self-rating possible on old rows | Low | A01 | `ratings` | Constraint added `NOT VALID`. | New and edited rows are checked; old rows not re-validated | 402e15a | Fixed |

## 3. Migrations

All in `supabase/migrations/`, applied in this order:

| # | File | What it does | Production |
|---|---|---|---|
| 1 | `20261221000000_hide_provider_id_documents.sql` | Hides ID-card numbers and image paths; `get_provider_id_documents()` for the owner and 2FA admins | Applied 2026-12-21 |
| 2 | `20261221010000_private_profile_columns.sql` | Column grants on `profiles`; members see phone/WhatsApp; `get_my_profile()`, `resolve_referral_code()` | Applied 2026-12-21 |
| 3 | `20261221020000_private_chat_images.sql` | Private `chat-images` bucket, participant-only access | Applied 2026-12-21 |
| 4 | `20261221030000_hide_admin_accounts.sql` | Admin accounts hidden from non-admins; `is_admin()` everywhere | Applied 2026-12-21 |
| 5 | `20261221040000_integrity_and_abuse_limits.sql` | Guard triggers, CHECK constraints, per-user rate limits, admin audit triggers, upload limits | Applied 2026-12-21 |
| 6 | `20261221050000_least_privilege_rls.sql` | Least-privilege grants, `private` schema, `search_path = ''`, one policy per operation, FORCE RLS, security-invoker view, FK indexes | Applied 2026-12-21 |
| 7 | `20261221060000_members_only_profiles.sql` | Professional profiles, CVs and full company pages for members only | Applied 2026-12-21 |
| 8 | `20261221070000_security_audit_log.sql` | Append-only `audit_log` for role, ID-verification, booking-status and account-deletion events | **Pending approval** |
| 9 | `20261222100000_provider_portfolio.sql` | Work photos: public `provider-portfolio` bucket (5 MB, JPEG/PNG/WebP), `provider_portfolio_items` (own folder only, 12 max, approved providers public) | **Pending approval** |
| 10 | `20261222110000_provider_location_privacy.sql` | F-39: exact coordinates and address no longer readable through the API; `show_exact_location` opt-in | **Pending approval** |
| 11 | `20261222120000_ratings_after_real_exchange.sql` | Reviews after a two-way conversation or a completed booking; one review per member and provider, editable by its author; stats on edit/delete | **Pending approval** |
| 12 | `20261222130000_provider_activity.sql` | Server-only `member_last_seen` (date only) and `provider_activity_summary()` for the activity badges | **Pending approval** |

**How to apply.** The recommended process for future migrations:
1. **Test locally:** `npm run test:rls` builds a throwaway database from every migration and runs the checks.
2. **Apply to staging:** `supabase link --project-ref <staging-ref>`, then `supabase db push`. Check the app on staging.
3. **Apply to production:** `supabase link --project-ref meqegazofwxrzvviixhl`, then `supabase db push`. Run the
   advisors (`supabase issues --type all`) and the anonymous REST probes again afterwards.

There is no staging project yet (M-S7). The production migration history table is also incomplete, so
`db push` would try to re-run old files. For now, each file was applied on its own after local testing:
`supabase db query --remote=<ref> -f supabase/migrations/<file>.sql`.
To use `db push` again, mark the existing files as applied first:
`supabase migration repair --status applied <version>…`.

## 4. Manual actions checklist

### Secrets to rotate

The git history and working tree were scanned with gitleaks. No server secret was ever committed, and no
key is known to be exposed, so nothing has to be rotated. As a precaution:

- [ ] **Admin console link and admin password:** both were created and stored in local files during the
      AI-assisted setup session. Run `scripts/setup-admin.mjs` with a new password you choose, generate a
      new console path, then delete the old local copies.
- [ ] Keep `SUPABASE_SERVICE_ROLE_KEY` only in `.env.local` (git-ignored) and in Vercel Production. If it was ever
      pasted anywhere else, rotate it: Supabase → Project Settings → API Keys.

### Supabase

- [x] **M-S1** Apply `20261221070000_security_audit_log.sql` (after approval). Applied 2026-12-21.
- [ ] **M-S2** Authentication → Sign In / Providers → Email:
  - Secure email change ON; Secure password change ON;
  - Minimum password length 8; Password requirements "Lowercase, uppercase letters and digits";
  - Email OTP expiration ≤ 3600 s.
- [x] **M-S3** Authentication → URL Configuration (done 2026-12-22, checked with a read-only `supabase config pull --dry-run`):
  - Site URL `https://www.onevillage.site`;
  - Redirect URLs `https://www.onevillage.site/**` and `https://onevillage.site/**` only.
- [ ] **M-S4** Authentication → Attack Protection:
  - Leaked password protection ON (Pro plan);
  - CAPTCHA stays OFF until Turnstile is added to the client.
- [ ] **M-S5** Authentication → Rate Limits: review the e-mail, sign-up/sign-in and token-verification limits.
      Authentication → Sessions: refresh-token rotation ON (10 s reuse interval), access-token expiry 3600 s.
- [ ] **M-S6** Database → Backups: enable daily backups / Point-in-Time Recovery (Pro plan) before scaling.
- [ ] **M-S7** Create a staging project (or Supabase Branching) and use it for every migration (section 3).

### Vercel

- [ ] **M-V1** Settings → Environment Variables: set `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`,
      `VAPID_PRIVATE_KEY`, `ONESIGNAL_REST_API_KEY` and `CRON_SECRET` for **Production only**.
- [ ] **M-V2** Settings → Deployment Protection: Vercel Authentication ON for previews.
      To run the ZAP workflow, use "Protection Bypass for Automation".
- [ ] **M-V3** Firewall → Rules → add rate limits, for example 20 requests/min per IP on paths beginning with
      `/api/claim`, `/api/ai-`, `/api/push/` and `/api/client-error`.
- [ ] **M-V4** Team Settings → Members: 2FA required for everyone; remove unused members.
- [x] **M-V5** (done 2026-12-22; `onevillage.site` submitted to hstspreload.org, status "pending") Settings → Domains → `onevillage.site` → Edit → "Connect to an environment: Production" instead of
      "Redirect to www". Then check that `curl -sI https://onevillage.site/` shows a 308 to www with the full HSTS
      header, and submit the domain at https://hstspreload.org.
- [ ] **M-V6** Settings → Git: production deploys only from `main`. With M-G1, every production deploy then has
      passed the required checks. Vercel deploys through its Git integration, not GitHub Actions, so a GitHub
      environment can't gate it.
- [ ] **M-V7** Log retention: Hobby plan runtime logs (including `[client-error]` reports) are kept only briefly.
      For incident work, add a log drain (Pro) or a Sentry project (send me the DSN and I'll wire it in with the same
      scrubbing).

### GitHub (repository → Settings)

Checked on 2026-12-21. Already on: secret scanning, push protection, read-only default workflow token.

- [x] **M-G1** (done 2026-12-22: ruleset "Protect main", id 30236912, active, empty bypass list) Rules → Rulesets → New branch ruleset:
  - name "main", enforcement Active, target "Default branch";
  - turn on Restrict deletions and Block force pushes;
  - Require a pull request before merging (0 approvals while you are the only maintainer; 1 once there is a second);
  - Require status checks to pass, up to date: `lint, tests, npm audit`, `gitleaks`, `semgrep`, `codeql`, `rls`, `web`.
- [ ] **M-G2** Advanced Security (Code security):
  - [x] Dependabot alerts → Enable; Dependabot security updates → Enable (done 2026-12-22);
  - Secret Protection: also enable "non-provider patterns" and "validity checks";
  - Code scanning: keep CodeQL "default setup" off, because the workflow runs it.
- [ ] **M-G3** Actions → General:
  - "Require actions to be pinned to a full-length commit SHA";
  - Fork pull request workflows: "Require approval for all external contributors";
  - Workflow permissions: keep "Read repository contents".
- [ ] **M-G4** Environments → `production-android`. GitHub creates it on the first APK run, or create it with
      "New environment".
  - Required reviewers: you; Deployment branches: `main` only.
  - Move `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` into this
    environment's secrets, then delete the repository-level copies.
- [x] **M-G5** (done 2026-12-22) Advanced Security → Private vulnerability reporting → Enable (`SECURITY.md` relies on it).
- [x] **M-G6** (done 2026-12-22; first manual run passed with "No auth alert in the last hour") Secrets and variables → Actions → `SUPABASE_ACCESS_TOKEN`:
  - create the token at supabase.com → Account → Access Tokens;
  - or, in a terminal, run `gh secret set SUPABASE_ACCESS_TOKEN`;
  - then Actions → Auth alerts → Run workflow once.
- [ ] **M-G7** Your account → Settings → Password and authentication: two-factor authentication ON (passkey or
      authenticator app). Any future collaborator must have 2FA too.

### Google Cloud Console

- [ ] **M-C1** APIs & Services → Credentials → OAuth 2.0 client:
  - Authorized JavaScript origins: only `https://www.onevillage.site` and `https://onevillage.site`;
  - Authorized redirect URI: only `https://meqegazofwxrzvviixhl.supabase.co/auth/v1/callback`.
- [ ] **M-C2** APIs & Services → Credentials → the Gemini API key:
  - API restrictions: "Generative Language API" only;
  - set a daily quota in APIs & Services → Quotas, so a leaked or abused key can't run up costs.

### Decisions to confirm

- [ ] Provider map location (F-39), now private by default: everyone sees a ~1 km area; a provider can
      choose to show their exact pin and address to signed-in members. Confirm, or ask for exact pins by default.
- [ ] Work photos are public (like the banner), because provider profiles are public. Members-only is possible.
- [ ] "Actif cette semaine" uses the last day a provider opened the app signed in (date only, stored server-side,
      skipped for Do Not Track browsers), their last message, booking or photo. Only the badge is shown.

## 5. Tests added and how to run them

| Suite | What it covers | Run |
|---|---|---|
| `supabase/tests/rls_security.sql` (143 checks) | RLS, grants, storage policies, RPCs, guard triggers, members-only content, admin 2FA, audit log (written by triggers, append-only, admin-only), structural checks (FORCE RLS, no anon EXECUTE, no anon writes) | `npm run test:rls`, with a local PostgreSQL 17 and `PGHOST`/`PGPORT`/`PGUSER` set. CI: `db-tests.yml` on every PR |
| `tests/unit/security-helpers.test.ts` (6 tests) | Password rule, neutral auth messages, safe URLs, upload sniffing, API schemas and image magic bytes, error-report scrubbing | `npm test`. CI: `security.yml` |
| `security.yml` | `npm ci`, type-check, unit tests, `npm audit --audit-level=high`, gitleaks, Semgrep (`p/owasp-top-ten`, `p/javascript`, `p/react`, `p/secrets`), CodeQL (`security-extended`, JS/TS and Actions) | Every PR, push to `main`, weekly |
| `zap-baseline.yml` | OWASP ZAP passive baseline | Actions → "ZAP baseline (preview only)" → paste a `*.vercel.app` preview URL. Production hosts are refused |
| `auth-alerts.yml` | Hourly failed sign-ins, failed MFA, password resets, sign-ups, 429s | Scheduled; needs M-G6 |

Last results (2026-12-21):
- RLS 143/143 passed;
- unit tests 6/6 passed;
- `npm audit`: 0 vulnerabilities;
- CodeQL: 0 alerts;
- gitleaks: clean;
- Semgrep: clean after the Dependabot cooldown fix;
- lint and build: pass.

## 6. Remaining risks and recommendations

1. **External penetration test** before scaling or taking payments. This review was done by the
   developers' own tooling. An independent test of the API, Supabase policies and the Android app would find
   what this one missed.
2. **Identity documents.** ID card images and numbers are the most sensitive data held.
   - Check compliance with Cameroon's 2024 personal data protection law and with any other law
     that applies to your users: lawful basis, a privacy notice, retention limits and data-subject requests.
   - Delete ID images a fixed time after the verification decision (for example 90 days), and keep only the outcome.
   - Restrict and log every admin view of ID documents.
3. **Rate limiting** is per serverless instance (F-37). Vercel Firewall rules (M-V3) or a shared store
   (Upstash Redis) would make the limits global.
4. **CAPTCHA** (Cloudflare Turnstile) on sign-up, sign-in, password reset and the claim flow, then turn on
   Supabase CAPTCHA.
5. **Bug bounty or disclosure programme.** `SECURITY.md` is in place. Once private reporting is on, consider a
   small reward to encourage reports.
6. **Staging environment and backups** (M-S6, M-S7), so migrations and incident recovery are rehearsed off
   production.
7. **Monitoring retention.** Hobby-plan logs are short-lived (M-V7). For incidents, keep `audit_log` and
   `admin_audit_log` (both in the database), and add a log drain or Sentry.
8. **Android.**
   - The app is a shell around the website, so web fixes apply to it automatically.
   - Keep the signing keystore offline with a backup; it cannot be rotated.
   - Do the next Capacitor major upgrade by hand and test it on a device.
9. **Admin access.** One admin with 2FA, behind a secret console path. Use a long, unique password and an
   authenticator app. Review the admin console's audit tab regularly.
