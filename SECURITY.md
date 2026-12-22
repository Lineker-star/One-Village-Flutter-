# Security policy

One Village (https://www.onevillage.site and the One Village Android app) connects people with local
service providers. It stores contact details, bookings, chats and identity documents, so we take
reports seriously.

## Reporting a vulnerability

**Please do not open a public issue, pull request or discussion for a security problem.**

Report it privately through GitHub: open this repository's **Security** tab → **Report a vulnerability**.
Only the maintainers can see the report.

Please include:

- what an attacker could do, and to whose data
- the steps, request or proof of concept to reproduce it
- the affected URL, API route, table or app version

What to expect:

- We acknowledge the report within **3 working days**.
- We give a first assessment and a fix plan within **10 working days**.
- We tell you when it is fixed, and credit you if you wish.

### Rules for testing

- Use only accounts you created yourself. Never access, change or delete other people's data. If you
  reach someone else's data by accident, stop and include that in the report.
- No denial of service, spam, social engineering, or physical attacks.
- Automated scanning must stay light. Never scan with tools that submit forms in bulk.
- Do not upload real identity documents to test the verification flow.

We will not take action against anyone who follows these rules in good faith.

### Out of scope

- Supabase URL and publishable (anon) key in the web bundle: public by design; access is enforced by
  row-level security.
- Missing headers on third-party domains (Supabase, Google, Vercel).
- Reports from automated scanners with no demonstrated impact.

## Supported versions

Only the live website and the latest Android build (the `android-latest` release) are supported.

## Incident checklist (maintainers)

Work through this in order when a breach is suspected. Write down every action with the time
(UTC), so the timeline can be reconstructed later.

### 1. Contain (first hour)

- [ ] Decide what is affected: which data, which users, since when. Keep the evidence. Don't delete
      logs or rows; `public.audit_log` is append-only on purpose.
- [ ] If the site is under attack: Vercel → Project → Firewall → turn on **Attack Challenge Mode**,
      and add a block rule for the attacking IPs or paths.
- [ ] If an account is compromised: Supabase → Authentication → Users → the user → **Ban user** (or
      suspend it from the admin console). For an admin account, also remove the admin role.
- [ ] If an endpoint is the problem and can't be fixed at once, disable it with a hotfix (returning 503).
      You can also roll back: Vercel → Deployments → previous deployment → **Promote to Production**.

### 2. Rotate secrets (assume every server secret is exposed if the server or Vercel was compromised)

| Secret | Where to rotate | Then update |
|---|---|---|
| Supabase secret key (service role) | Supabase → Project Settings → API Keys → create a new secret key, then delete the old one | Vercel env `SUPABASE_SERVICE_ROLE_KEY` (Production), redeploy |
| Supabase JWT signing key | Supabase → Project Settings → JWT Keys → rotate, then revoke the previous key (this signs everyone out) | — |
| Gemini API key | Google AI Studio / Google Cloud → APIs & Services → Credentials | Vercel env `GEMINI_API_KEY` |
| AI provider keys added in the admin console (Assistant IA tab) | each provider's console: revoke and create a new key | admin console → Assistant IA → edit the key and paste the new one. Keys are stored encrypted (AES-256-GCM) with `AI_KEYS_SECRET`, or a key derived from the service-role key when that is not set: rotating that secret makes every stored AI key unreadable, so re-enter them afterwards |
| `AI_KEYS_SECRET` | generate a new random value (32+ characters) | Vercel env, redeploy, then re-enter every AI key in the admin console |
| VAPID private key | `npx web-push generate-vapid-keys` | Vercel `VAPID_PRIVATE_KEY` and `VITE_VAPID_PUBLIC_KEY`; existing push subscriptions stop working and users must re-enable notifications |
| OneSignal REST key | OneSignal → Settings → Keys & IDs | Vercel `ONESIGNAL_REST_API_KEY` |
| `ANALYTICS_SECRET` (optional; otherwise derived from the service-role key) | generate a new random value | Vercel env, redeploy. Only today's unique-visitor count is affected (it restarts). `CRON_SECRET` is no longer used: the in-memory popularity job it protected was removed on 2026-12-22 |
| Admin console link and admin password | `scripts/setup-admin.mjs` with a new password; new console path | share the new link out of band |
| Google OAuth client secret | Google Cloud → APIs & Services → Credentials → the OAuth client → reset secret | Supabase → Authentication → Providers → Google |
| Supabase personal access token (`SUPABASE_ACCESS_TOKEN`, used by the hourly Auth alerts workflow) | supabase.com → Account → Access Tokens → create a new token, then revoke the old one. It can reach every Supabase project on the account, so keep it only in GitHub secrets, and renew it before the expiry date chosen when it was created | GitHub → repository → Settings → Secrets and variables → Actions → `SUPABASE_ACCESS_TOKEN` → Update; then Actions → Auth alerts → Run workflow once to check |
| Android signing keystore | can't be rotated without a new app identity; if it leaked, revoke the release and contact the store | GitHub secrets `ANDROID_*` |

### 3. Revoke sessions

- [ ] Everyone: rotate the Supabase JWT signing key (above). All sessions and refresh tokens become
      invalid, and everyone has to sign in again.
- [ ] One user: ban them in Supabase → Authentication → Users, or end their sessions in the SQL editor with
      `delete from auth.sessions where user_id = '<id>';` (their refresh tokens go with them). Then reset their password.
- [ ] Admins: reset the TOTP factor of any admin whose device may be compromised.

### 4. Fix and verify

- [ ] Fix the cause on a branch, with a test that reproduces the issue: `npm test`, `npm run test:rls`.
- [ ] Apply any migration to staging first, then production.
- [ ] Check `public.audit_log`, the admin console's audit tab, the Vercel logs (`[client-error]`, 4xx/5xx
      spikes) and the Supabase Auth logs for further activity.

### 5. Notify

- [ ] Affected users: say what happened, what data was involved, what we did, and what they should do
      (change their password, watch for phishing). Send it by e-mail and as an in-app announcement from
      the admin console.
- [ ] Authorities: check notification duties under the data-protection law that applies to the users
      affected. Some laws set short deadlines; GDPR, for example, requires notice within 72 hours of
      becoming aware of the breach. Identity documents are high-risk data.
- [ ] Reporter (if any): keep them informed and credit them.

### 6. Afterwards

- [ ] Within two weeks, write a short post-mortem: timeline, root cause, what worked, what to change.
- [ ] Turn each lesson into a test, a CI check or a checklist item.

## Security tooling in this repository

| What | Where |
|---|---|
| Lint, unit tests, `npm audit`, gitleaks, Semgrep, CodeQL on every PR | `.github/workflows/security.yml` |
| RLS / storage / privilege / audit-log tests (PostgreSQL 17) on every PR | `.github/workflows/db-tests.yml`, `supabase/tests/`; locally `npm run test:rls` |
| Unit tests for the security helpers | `tests/unit/`; `npm test` |
| OWASP ZAP baseline, manual, preview URLs only | `.github/workflows/zap-baseline.yml` |
| Hourly Supabase Auth log alerts | `.github/workflows/auth-alerts.yml` (needs the `SUPABASE_ACCESS_TOKEN` secret) |
| Weekly dependency updates | `.github/dependabot.yml` |
| Full report and manual actions | `security/SECURITY_REPORT.md` |

Running ZAP: if Vercel Deployment Protection is on for previews, the scan only reaches the Vercel login
page. For the scan, use a preview with protection off for that branch, or turn on Vercel's "Protection
Bypass for Automation" and scan from a machine that sends the bypass header.
