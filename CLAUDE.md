# השבת אבידה (lostfound-app)

Lost-and-found reporting system: citizens report lost/found items, reps see matches, an admin
manages the item catalog and the questions asked about each item.

**Not to be confused with `shidduchim-app`** — a separate matchmaking system that started as a
copy of this code. Never change, deploy or migrate that one from here.

## Talking to the user
- Always reply in simple Hebrew, non-technical. The user is the admin/owner, not a developer.
- Before big or ambiguous change lists, summarize what you understood and wait for "מאשרת".
- Test changes in a real browser (headless Chrome via puppeteer-core in the scratchpad) before
  saying they work; say plainly what was and wasn't verified.

## Layout
- `client/` — React + Vite. Pages: `CitizenWizard.jsx` (report form, also `/rep/new` for phone
  reports), `RepSearch.jsx` (rep search + matches), `Admin.jsx` (catalog/questions admin).
- `server/` — Express + pg. Routes in `src/routes/` (catalog, reports, admin); one-off migrations
  in `src/db/migrate-*.js` (each supports `--dry` where destructive); `schema.sql` documents tables.
- Local dev DB: PostgreSQL on localhost:5433, db `lostfound` (see `server/.env`).

## Where it lives
- GitHub: https://github.com/simmy12/lostfound-app (branch `main`)
- Render: client https://lostfound-client.onrender.com , server https://lostfound-app-ue80.onrender.com
  (free plan — the server sleeps; first request can take ~1 min)
- Database: Neon PostgreSQL (DATABASE_URL is set on the Render server service)

## Releasing a change
1. Commit locally.
2. If the change needs a DB migration: run it on the local DB, then on Neon **only after the user
   approves**, and **before** the code is pushed (new server code may need the new columns).
3. The user pushes from PowerShell (`git push` with her token) — Render deploys automatically.
