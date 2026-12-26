# Dellivery NDR Rescue

An agent that contacts customers after a failed delivery, fixes the problem in chat, and writes the result back to
Dellivery's TMS. Runs free on Vercel Hobby and Neon Postgres.

**Status:** the foundation is done (TMS client, safe write-back, NDR import, background job). The conversation agent and the
ops console come next.

- [ARCHITECTURE.md](ARCHITECTURE.md): how it works and why
- [docs/deploy.md](docs/deploy.md): putting it online
- [docs/discovery.md](docs/discovery.md), [docs/tms-findings.md](docs/tms-findings.md), [docs/data-findings.md](docs/data-findings.md)

## Run it locally

You need Node 22 or newer. You do not need Postgres: without `DATABASE_URL` the app uses PGlite, a small Postgres that stores its
data in `.data/`.

```bash
npm install
cp .env.example .env          # then fill in APP_ENCRYPTION_KEY, CRON_SECRET and TMS_WEBHOOK_SECRET
node scripts/probe/00-key.mjs # creates a TMS sandbox key and adds it to .env
npm run db:migrate
npm run dev                   # http://localhost:3000/api/health
```

Stop the dev server before running `db:migrate` again: PGlite allows one process at a time.

## Commands

| Command | What it does |
|---|---|
| `npm test` | All tests, with a fake TMS and an in-memory database |
| `npm run typecheck` | TypeScript check |
| `npm run build` / `npm start` | Production build, and running it |
| `npm run db:migrate` | Applies new SQL migrations. Safe to repeat |
| `npm run smoke:tms` | Runs every write against the real sandbox, about 22 requests |

To run the tests on a real Postgres, set `TEST_DATABASE_URL`. Each test file uses its own temporary schema.
