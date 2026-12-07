# RUNBOOK.md: logs and rolling back Serv (Build 5)

Live app: https://dmr605-serv.onrender.com (Render web service, Docker, auto-deploys from `main`).
Data lives in Supabase, outside the container, so a redeploy or rollback never touches it.

## Where the logs are

| What | Where | What to look for |
| --- | --- | --- |
| **Build logs** (Docker build of each commit) | Render dashboard → service `dmr605-serv` → **Events** → click a deploy → its build log | `Successfully built`, or the line where `docker build` failed |
| **Deploy history** (which commit went live, when) | Render → service → **Events** (and the **Deploys** list) | Each deploy names its commit and shows *Live*, *Failed* or *Deactivated* |
| **Runtime logs** (what the running app prints) | Render → service → **Logs** (live tail, searchable) | Start-up lines below, one `api ...` line per API call, `AI call failed (...)` and stack traces |
| **Health and version** | https://dmr605-serv.onrender.com/healthz | `{"ok":true,"version":"abc1234"}`: `version` is the short Git commit now live |
| **What users did** | PostHog → Activity and Session replay (filter host `dmr605-serv.onrender.com`) | `report_submitted`, `triage_completed`, `triage_failed`, `owner_decision`, `entry_role_picked` |
| **AI spend** | OpenRouter → Keys → the Serv key → usage and credit limit | Spend against the $10 limit |

Runtime lines the app writes (from `app/server.mjs`):

```
Serv is running on port 3000
Version (Git commit): abc1234
AI calls are capped at 200 a day.
api POST /api/tenant 200 4210ms
api GET /api/owner 200 38ms
AI call failed (rate_limited): ...
```

The `api` lines log only the area (`/api/tenant`, `/api/owner`, `/api/staff` ...), the status and the time. They never include the private link or code that follows it, or anything a tenant typed. A test checks this (`app/test/app.test.mjs`, "API log lines never carry a private link").

## Rolling back a broken release (target: under 2 minutes)

Render keeps the built image of recent deploys, so a rollback skips the build and only restarts the old image.

1. **Spot it (0:00).** `/healthz` fails, the Render Events page shows a failed deploy, or the Logs show errors after a deploy.
2. **Open Render (0:15).** Dashboard → `dmr605-serv` → **Events** (or **Deploys**).
3. **Pick the last good deploy (0:30).** The newest one marked *Live* before the broken one. Click **Rollback**, then **Rollback to this deploy**.
4. **Wait for "Live" (about 0:45 to 1:30).** No build runs, so it is quick.
5. **Confirm (under 2:00).** Open `/healthz`: `version` must show the good commit's short hash. Then open the front door `/` once.
6. **Afterward (not timed).** A dashboard rollback turns **auto-deploy off**, so a push cannot undo the rollback. Fix the bug on a branch, or `git revert` the bad commit on `main`, then turn auto-deploy back on in **Settings** → Build & Deploy.

Environment variables in the service's own settings go back with the rollback. Supabase data does not; if a bad release wrote bad data, restore from the manual `app_state` export (see `SECURITY.md`).

**Fallback if the Rollback button is missing** (the old image has expired): on GitHub, revert the bad commit on `main` (`git revert <sha> && git push`). Render auto-deploys it. This needs a build, so it takes about 2 to 4 minutes.

## Rollback drill (Build 5)

Run once and record the time. The "broken release" is a harmless one: a commit that only changes `/healthz`, so no user sees anything.

1. Note the live version: open `/healthz` and write down `version`.
2. Push or merge any small commit to `main` (the Build 5 PR is fine) and wait for it to go *Live*; `/healthz` now shows the new version. Treat this as the "broken" release.
3. Start a stopwatch. Do steps 2 to 5 above.
4. Stop when `/healthz` shows the old version. Screen-record the whole thing (it is part of the 2-minute video).
5. Turn auto-deploy back on in Settings, then redeploy the latest commit (**Manual Deploy → Deploy latest commit**).

| Date | From → to | Time | Notes |
| --- | --- | --- | --- |
| Dec 7, 11:22 AM ET | `a9fe112` (PR #28) → `e11c2ff` | 11.9 s (Render's rollback deploy, no rebuild) | Done from the Render dashboard; proof in `docs/img/build5-rollback.png`. Afterwards: auto-deploy back on, redeploy the latest commit. |

## A live talk: the audience reports on a real unit (Build 5 demo)

The QR code on the slide is a real unit's private link (`/t/<link>`), so people land on the report form with no address or code to type.

1. **Before the talk (staff page, `/staff`).** Pick the building and unit. Under that unit, set how many people may report (10 is the default), then press **Open to a room**. For 12 hours the first that many phones to send a report get in, each may send 2 (`ROOM_REPORTS_PER_PHONE`), and each phone sees only its own reports. Everyone after them gets "Thanks for letting us know! A lot of neighbors are reporting issues right now, so the owner is working through those first. Please check back a little later." before any AI call is made. Phones are told apart by a cookie, not by IP address, so a whole room on one wifi network works.
2. **Make the QR code** from the unit's **Copy link**. Open the **Owner** link on your own laptop: it shows every report as it arrives, and you can approve one on stage.
3. **Keep it warm.** About 10 minutes before, open GitHub → **Actions** → **Keep the live app warm** → **Run workflow** (3 hours is the default). It opens `/healthz` every 5 minutes. Also open `/healthz` yourself once; it should answer in under a second.
4. **AI limits.** 10 people × 2 reports, plus one answer each to Serv's questions, is at most 40 AI calls. A free OpenRouter model allows 20 calls a minute and 50 a day for an account that has bought less than $10 of credits (1,000 a day after that), shared by every call that day, rehearsals included. If OpenRouter says "slow down", Serv waits a few seconds and tries once more; if it is still busy, the tenant gets a friendly reply and the report goes to a person on the staff page.
5. **After the talk.** Press **Close the room** on the staff page. The unit goes back to 5 reports a day, and its tenant would then see every report sent to it, so use a unit with no real tenant.
