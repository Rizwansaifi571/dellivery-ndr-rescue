# Dellivery NDR Rescue

An agent that contacts customers after a failed delivery, fixes the problem in chat, and writes the result back to
Dellivery's TMS. Runs free on Vercel Hobby and Neon Postgres.

**Live:** https://dellivery-ndr-rescue-pearl.vercel.app

| Page | What it is |
|---|---|
| [/demo](https://dellivery-ndr-rescue-pearl.vercel.app/demo) | Try it as a customer. The chat runs beside a live view of the shipment in the TMS |
| [/how-it-works](https://dellivery-ndr-rescue-pearl.vercel.app/how-it-works) | Click through one parcel from failed delivery to booking, also when the TMS reply gets lost. An illustration |
| [/console](https://dellivery-ndr-rescue-pearl.vercel.app/console) | The ops console. "Enter demo" needs no password |
| [/console/brands](https://dellivery-ndr-rescue-pearl.vercel.app/console/brands) | What the agent may do for each brand, its tone and languages. Demo visitors can look but not edit |
| `/call/{id}` | A browser call for a customer who did not answer the reminder. Start it from a demo: "send the reminder now", then "Call the customer" |

![Demo: the customer's chat beside the shipment in the TMS](docs/images/demo.png)
![Browser call: it stands in for a phone provider](docs/images/call.png)
![Ops console: conversations that need a person come first](docs/images/console.png)
![Brand settings: what the agent may do for each brand](docs/images/brands.png)

All data is sandbox data. **No real customer is contacted:** messages appear only in our own web chat, and the call is a browser page that stands in for a
phone provider. No SMS, WhatsApp message or phone call leaves the app. By itself the live app opens at most 10 chats in total, then it stops.

- [ARCHITECTURE.md](ARCHITECTURE.md): how it works and why
- [docs/requirements.md](docs/requirements.md): each requirement, where its code is, and how it was proven on the live app
- [docs/messages.md](docs/messages.md): every message the agent can send, in four languages
- [docs/eval-results.md](docs/eval-results.md): how well it understands customers
- [docs/deploy.md](docs/deploy.md): how it is deployed, and the measured response times
- [docs/discovery.md](docs/discovery.md), [docs/tms-findings.md](docs/tms-findings.md), [docs/data-findings.md](docs/data-findings.md)

## Run it locally

You need Node 22 or newer. You do not need Postgres: without `DATABASE_URL` the app uses PGlite, a small Postgres that stores its
data in `.data/`.

```bash
npm install
cp .env.example .env          # then fill in APP_ENCRYPTION_KEY, CRON_SECRET, TMS_WEBHOOK_SECRET and CONSOLE_PASSWORD
node scripts/probe/00-key.mjs # creates a TMS sandbox key and adds it to .env
npm run db:migrate
npm run dev                   # http://localhost:3000
```

Stop the dev server before running `db:migrate` again: PGlite allows one process at a time.

## Commands

| Command | What it does |
|---|---|
| `npm test` | All tests, with a fake TMS and an in-memory database |
| `npm run typecheck` | TypeScript check |
| `npm run build` / `npm start` | Production build, and running it |
| `npm run db:migrate` | Applies new SQL migrations. Safe to repeat |
| `npm run eval` | Plays the 300 samples and our own cases. Needs `data/raw/`, which is not in the repo. `-- own` needs no data |
| `npm run eval:ai` | Rules only against rules + AI on 32 unclear messages. Uses about 20 calls of the free AI quota. `-- rules` needs no key |
| `npm run smoke:agent -- URL` | Plays 10 chats over HTTP in four languages and checks the real sandbox |
| `npm run seed:demo -- URL` | Plays 40 invented conversations through a running app, marked "simulated". Needs `CRON_SECRET` |
| `npm run smoke:tms` | Runs every write against the real sandbox, about 22 requests |

## Try the agent

Set `EVAL_HOOKS_ENABLED=true` in `.env`, run `npm run build && npm start`, then `npm run smoke:agent -- http://localhost:3000`.

The agent needs no AI key. `GEMINI_API_KEY` or `GROQ_API_KEY` add an optional second opinion for messages the rules do not know. Personal
data is masked first, and the AI can never confirm anything. The live app uses both.

To run the tests on a real Postgres, set `TEST_DATABASE_URL`. The database must use UTF-8. Each test file uses its own temporary schema.
