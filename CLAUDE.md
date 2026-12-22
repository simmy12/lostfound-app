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
- `server/` — Express + pg. Routes in `src/routes/` (catalog, reports, admin); database
  changes in `migrations/`, run by `src/db/migrate.js` (see "Changing the database").
  The old one-off scripts `src/db/migrate-*.js` are history, already run everywhere: never run them again.
- Local dev DB: PostgreSQL on localhost:5433, db `lostfound` (see `server/.env`).

## Where it lives
- GitHub: https://github.com/simmy12/lostfound-app (branch `main`)
- Render: client https://lostfound-client.onrender.com , server https://lostfound-app-ue80.onrender.com
  (free plan — the server sleeps; first request can take ~1 min)
- Database: Neon PostgreSQL (DATABASE_URL is set on the Render server service)

## Changing the database
Every change to the structure (or a one-time fix to data) is a new file in `server/migrations/`:
the next number, a dash, a short name, e.g. `0002-add-pickup-date.sql`. Use `.js` exporting
`async (client) => {}` when it needs logic.
- The server runs whatever a database hasn't had yet each time it starts, before accepting requests,
  and lists it in the table `schema_migrations`. So restarting the local server updates the local
  DB, and a deploy updates Neon. By hand: `npm run migrate`; add `-- --dry` to try and undo.
- Never change the structure any other way, and never edit, rename or delete a migration that was
  pushed. To correct one, add another.
- No `BEGIN`/`COMMIT` inside a migration: each file already runs in its own transaction.
- While Render deploys, the old server still runs against the updated DB for a moment. Prefer adding
  over renaming or removing; remove a column only in a later release, once no code uses it.
- If a migration fails, nothing from it is saved and the new server doesn't start (see Render's log).

## Releasing a change
1. Commit locally, after the change and its migration were checked on the local DB.
2. **Pushing to `main` also changes the live database** when there are new migrations. Before a push,
   tell the user which migrations will run on Neon and what they do, and wait for her approval. If one
   deletes or rewrites data, ask her to download a backup first (admin screen, "הגדרות וגיבוי").
3. The user pushes from PowerShell (`git push` with her token) — Render deploys automatically, and the
   new server runs the pending migrations on Neon as it starts.
