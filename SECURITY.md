# SECURITY.md: Serv security audit (Build 3)

**Lane:** Beginner. **App type:** no sign-in, saves data, and calls a paid AI API. Owners and tenants open private links; staff use one password. All writes go through the server, never from the browser to the database.

**Live URL:** https://dmr605-serv.onrender.com (Render, Docker; Supabase database; OpenRouter free model on a $0 key).

**Status (Dec 1):** local and live-site checks passed on Nov 24. The Supabase public-key insert/delete test passed (see "Live test"), the manual database backup is done, and the OpenRouter key has a $10 credit limit. Nothing is pending.

## Build 5 check (Dec 7): keys, Git history, spend cap

| Check | How | Result |
| --- | --- | --- |
| Private keys only in env vars | `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_KEY`, `STAFF_PASSWORD` are read from `process.env` in `app/server.mjs` and set in Render's Environment settings; `.env` is in `.gitignore` | PASS |
| Browser code (live) | Fetched `/`, `/config.js` and every page and script the app serves (16 files, 150 KB) from the live URL and searched for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj-`, `sk_live_`, Supabase JWTs (`eyJhbGciOi...`) | PASS: the only key is the public PostHog `phc_` key in `/config.js` |
| Git history | `git log --all -p` over all 93 commits on every branch, searched for the same patterns with real-key lengths, plus `STAFF_PASSWORD=` / `OPENROUTER_API_KEY=` with a value; listed every file ever added named like `.env`, `*.pem`, `*.key`, `db.json`, `secret`, `credential` | PASS: no key; the only such file ever committed is `.env.example` (placeholders) |
| AI spending cap | OpenRouter key credit limit $10 (hard stop, set in the OpenRouter dashboard) plus `AI_DAILY_CALL_LIMIT` (200 calls a day online) and 5 reports per unit a day in code | SET: $10 on the key, no reset (screenshot `docs/img/build5-spend-cap.png`, key id hidden) |

Commands, so anyone can re-run them:
```sh
curl -s https://dmr605-serv.onrender.com/{,config.js,common.js,analytics.js,tenant.js,owner.js,staff.js,pro.js,join.js,style.css,tenant.html,owner.html,pro.html,staff.html,join.html} \
  | grep -oE "sb_secret_[A-Za-z0-9]*|service_role|sk-or-[A-Za-z0-9-]*|sk-ant-|sk-proj-|sk_live_|eyJhbGciOi|phc_[A-Za-z0-9]*" | sort | uniq -c
git log --all -p | grep -nE "sb_secret_[A-Za-z0-9]{10,}|sk-or-v1-[a-f0-9]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9]{20,}|sk_live_[A-Za-z0-9]{10,}"
```

## What I checked

| # | Check | Result |
| --- | --- | --- |
| 1 | Access controls (no sign-in, saved data) | Local: PASS. Live insert/delete with the public key: PASS (both rejected, see "Live test") |
| 2 | Secret key search, repo | PASS (see below) |
| 2 | Secret key search, live site | PASS (see below) |
| 3 | File storage | N/A. Photos are shrunk in the browser and kept inside the one JSON document; no storage bucket |
| 4 | Protect production from the agent | Ask-me-first list in `AGENTS.md`; manual Supabase backup: DONE (exported as JSON, kept out of the repo because it holds private links and codes) |
| 5 | Spending caps and rate limits | In code: PASS (`AI_DAILY_CALL_LIMIT`, 200 calls a day; 5 reports per unit a day). OpenRouter key credit limit: SET, $10 |
| 6 | Dependencies | PASS: no packages (`package.json` has no dependencies), so `npm audit` has nothing to flag |
| 7 | Agent security review | Done, see attack log |

## Access control design
- Nothing is readable from the browser's database key. The browser never talks to Supabase. The `app_state` table has Row Level Security on and no policies, so the public (anon) key can neither read nor write it. Only the server, holding the secret key, can.
- No route lists data. Owner pages need a private building link, tenant pages a private unit link, staff routes a password cookie.
- Staff cookie is `HttpOnly; SameSite=Strict; Secure` online, and compared in constant time.

## Secret key search (repo)
Searched the repo for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj-`, `sk_live_`. Hits: only placeholders in `.env.example` (`sk-or-v1-replace-with-your-key`), fake values in `app/test/`, and the words `service_role` in `DEPLOY.md` instructions. No real key. The PostHog `phc_` key is public by design. `.env` is in `.gitignore`.
Live-site search (PASS, Nov 24): fetched `/`, `/config.js`, `/common.js`, `/analytics.js`, `/tenant.js`, `/owner.js`, `/staff.js`, `/style.css` from the live URL; none contain any of the patterns. `/config.js` carries only the public PostHog `phc_` key. Command used: `curl -s https://<live-url>/ https://<live-url>/config.js https://<live-url>/*.js | grep -E "sb_secret_|service_role|sk-or-|sk-ant-|sk-proj-|sk_live_"` must print nothing.

## Attack log (run against the app locally on Nov 24)
| Attack | What happened |
| --- | --- |
| Guess list routes (`/api/buildings`, `/api/requests`, `/api/owner`, `/api/tenant`) | 404, no data |
| `/api/staff/buildings`, `/api/staff/queue` with no sign-in | 401 |
| Guessed owner and unit links | 404 "This link is not working" |
| Path traversal (`/../../etc/passwd`, `%2e%2e`), request for `data/db.json` and `server.mjs` | 404 on all |
| 12 wrong staff passwords in a row | first 10 got 401, then 429 "Too many tries" |
| Forged staff cookie (`serv_staff=open`) | 401 |
| Per-unit report cap and daily AI cap | covered by the existing automated tests (57 pass) |

## Live-site attack results (https://dmr605-serv.onrender.com, Nov 24)
`/api/buildings`, `/api/requests`, `/api/owner`, `/api/tenant`, `/data/db.json`, `/app/server.mjs` all 404; `/api/staff/buildings` and `/api/staff/queue` 401; a guessed owner link 404. Response headers include `nosniff` and `X-Frame-Options: DENY`.

## Found and fixed
- Nothing exploitable found in the local or live pass.
- Deploy bug, not a security hole: the first Render start failed with Supabase 403 (42501) because the SQL lacked `grant ... to service_role`. Fixed in `DEPLOY.md`. This also confirms the table is closed to everything except the server's role.

## Remaining issues (honest list)
1. Backups are manual: the Supabase free plan has no downloadable automatic backups, so `app_state` is exported by hand (`select * from app_state;`, download as JSON) before any change to the table or the data.
2. No Content-Security-Policy header yet. Other headers (`nosniff`, `X-Frame-Options`, `no-referrer`) are set.
3. Everything is one JSON document in one row: fine for a 10-owner trial, not for scale. Photos inflate it.
4. Per-visitor rate limits are per unit link and per staff login attempt, not per IP, on the report route.
5. The AI runs on a free OpenRouter model ($0 spent so far), which is rate-limited and often unsure; reports then go to a person. The key has a $10 credit limit, as PRD v3 says, so if the app ever calls a paid model it cannot spend more than $10 even if the app's daily count is wrong.
6. Single staff password, no per-person accounts.

## Live test (run after deploy, with the project's public `sb_publishable_` / anon key)
Back up first (`select * from app_state;` exported as JSON from the Supabase SQL editor). Then in the browser console on the live site:
```js
const u = 'https://<project>.supabase.co/rest/v1/app_state', k = '<publishable key>';
const h = { apikey: k, Authorization: 'Bearer ' + k, 'Content-Type': 'application/json', Prefer: 'return=representation' };
await fetch(u, { method: 'POST', headers: h, body: JSON.stringify({ id: 'sectest', doc: {} }) }).then(r => r.status);   // expect 401/403 (rejected)
await fetch(u + '?id=eq.main', { method: 'DELETE', headers: h }).then(async r => [r.status, await r.text()]);        // expect no rows affected
```
Screenshot the two results for submission.

**Result (PASS):** the insert was rejected and the delete removed no rows, so the public key can neither write nor delete. Screenshot submitted with Build 3.
