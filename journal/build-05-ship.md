# Build 5: Ship.installer (Live Product & 2-Minute Video)

Optional working notes. The required build log is on `docs/index.html`.

**Build due:** Monday, Dec 7, 2026 at 12:00 PM (Noon)

---

## 1. What you made
- **PRs / Commits shipped:** Build 5 PR (Dec 7): `/healthz` names the live commit, one privacy-safe log line per API call, `RUNBOOK.md`, Build 5 key check in `SECURITY.md`, PRD v5, Build 5 log, video slot and "Open the Live App" button on the Product Page.
- **Live URL / Demo link:** https://dmr605-serv.onrender.com · Product Page: https://building-with-ai-f26.github.io/dmr605-Serv/
- **Summary of what works now:** from one front door, a tenant reports a repair, the AI reads it against the building file and price list, the owner approves one card, and the pro sees the job. Staff run buildings, pros and codes from `/staff`.

## 2. Metacognition: Security, Cost & Reliability Pre-Mortem
- **3 failure/attack modes and where they lived:**
  1. A leaked AI key runs up a bill. Keys are read from env vars in `app/server.mjs` (`readConfig`), never in `app/public/`. Checked the live browser code and all 93 commits: clean.
  2. A bad deploy breaks the app mid-trial. Fixed by Render's Rollback (no rebuild) and `/healthz` showing the live commit (`app/server.mjs`).
  3. Private links leak through logs or analytics. API log lines in `app/server.mjs` carry only the area; `app/public/analytics.js` scrubs links and masks typed text; a test guards the log line.
- **Guardrails and 2-minute rollback plan:** $10 credit limit on the OpenRouter key (no reset; screenshot on the Product Page), 200 AI calls a day, 5 reports per unit a day; rollback steps in `RUNBOOK.md`. Drill on Dec 7 at 11:22 AM ET: Render's Rollback brought back `e11c2ff` in 11.9 seconds.

## 3. What the agent did
- **Agent(s) & Model(s) used:** Claude Code (Claude Opus) in a cloud session.
- **How you briefed/directed it:** pasted the five Build 5 requirements; asked it to do what it could from the repo and list what needs my hands.
- **Where you had to step in:** Render dashboard (rollback drill, logs), OpenRouter limit screenshot, recruiting the outside tester, recording the video.

## 4. What didn't work
- **Bugs, loops, broken assumptions:** the free Render server sleeps, so the first visit takes 10 to 15 seconds. A dashboard rollback turns auto-deploy off, which would silently stop later pushes from going live.
- **How you diagnosed and fixed them:** keep the app awake before demos; the runbook ends with turning auto-deploy back on.

## 5. What it cost
- **Agent / Token spend this week:** `$0` new (Claude subscription already counted)
- **Hosting / API runtime spend this week:** `$0` (free plans, free OpenRouter model)
- **Your hours spent this week:** `___ hrs`
- **Cumulative project spend to date:** `$20`

## 6. Pod Critique Sign-off
- **Tested by podmate(s):** 
- **Key feedback to address next:** 
