# Deploy for free

**Live app:** https://dellivery-ndr-rescue-pearl.vercel.app (health check: `/api/health`). Every push to `main` deploys it.

You need free accounts at GitHub, [Neon](https://neon.com) and [Vercel](https://vercel.com). The steps below use the websites. Our own setup used the official
command line tools instead (`gh`, `npx neonctl`, `npx vercel`), with the same settings.
Never paste a secret into a commit, an issue or a chat.

## 1. Database (Neon)

1. Create a project. Region: **AWS Asia Pacific (Singapore)**, the closest one Neon offers to India.
2. Open the project's compute settings and set the size to a **fixed 0.25 CU**. Leave "scale to zero" on. This keeps you inside
   the free 100 CU-hours.
3. Click **Connect**, keep **Connection pooling** on, and copy the connection string. Its host name contains `-pooler`.

## 2. Create the tables

In `.env` on your computer, set `DATABASE_URL` to that string (with `sslmode=verify-full` at the end), then run:

```bash
npm run db:migrate
```

It should print `applied 001_init.sql, …, 005_console_id.sql`, or only the files that are new to that database. Run it again after every update that adds a file to `src/db/migrations/`,
**before** deploying. Clear `DATABASE_URL` right afterwards, so that
local work can never touch the live database.

## 3. App (Vercel)

1. Push the project to GitHub. Check first that `git status` shows no `.env` file and no zip.
2. In Vercel choose **Add New → Project** and import the repository. Keep the detected Next.js settings.
3. Before the first deploy, add these environment variables:

| Name | Value |
|---|---|
| `DATABASE_URL` | The Neon pooled connection string |
| `APP_ENCRYPTION_KEY` | Output of `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `CRON_SECRET` | Output of `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |
| `TMS_WEBHOOK_SECRET` | Run the same command again for a different value |
| `TMS_API_KEY` | Your TMS sandbox key |
| `EVAL_HOOKS_ENABLED` | `true` for the hidden tests |
| `CONSOLE_PASSWORD` | A new random password for the desk. `node -e "console.log(require('crypto').randomBytes(15).toString('base64url'))"` |
| `DEMO_ACCESS` | `true` lets visitors enter the console without a password. They can change only demo and simulated chats. Leave it out for real customers |
| `GEMINI_API_KEY`, `GROQ_API_KEY` | Optional. Without them the agent runs on rules only. With both, Groq answers when Gemini is slow or out of quota. After setting them, redeploy, write something unclear in a demo and look for "AI helped" in the timeline. `HTTP_401` or `HTTP_400` in the logs means a wrong key, often one pasted with quotes |
| `OUTREACH_PER_TICK` | Optional, default 10. `0` stops the agent from opening new chats. The live app uses `2` |
| `OUTREACH_TOTAL` | Optional, default 10. All chats the agent may ever open by itself. After that it stops for good, until you raise the number. The live app uses `10` |

4. Deploy, then open `https://YOUR-APP.vercel.app/api/health`. It should show `{"ok":true}`. If it shows 503, check
   `DATABASE_URL` and step 2.

Keep `APP_ENCRYPTION_KEY` for good. With a different one, stored TMS keys can no longer be read.

**Login page:** Vercel protects preview deployments with a login. The production address above is public, which the tests need.

**Region:** `vercel.json` runs the functions in Singapore (`sin1`), next to the database. If your Neon project is elsewhere, change
`regions` to match and redeploy.

## 4. Scheduler

**Vercel crons need no setup.** Vercel's free plan starts each cron once a day, at any minute of its hour. So [vercel.json](../vercel.json) has 25 daily crons, two for each hour
from 08:00 to 20:30 IST. Each needs its own path, because Vercel keeps only one cron per path; that is why they end in `?utc=0230` and so on.
`npx vercel crons ls` should list all 25.

**GitHub Actions is an optional second trigger.** [tick.yml](../.github/workflows/tick.yml) calls the same job twice an hour. GitHub does not promise to start
scheduled runs, and on our first day it started none for at least 11 hours. It needs two values in the GitHub repository:

```bash
gh variable set APP_URL --body https://YOUR-APP.vercel.app
gh secret set CRON_SECRET     # paste the value from .env when asked
gh workflow run tick.yml      # or: Actions -> tick -> Run workflow
```

A green run shows `{"started":true}`. `"already running"` is fine too. A red run with `unauthorized` means the secret differs from the one in
Vercel. GitHub may start runs late or skip one when it is busy; the next one continues the work. GitHub also switches the schedule off after
60 days without a commit, with an email before that.

## 5. Webhook (optional)

Polling finds everything without it; the webhook only makes it faster. Put your key in place of `YOUR_TMS_KEY`:

```bash
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/webhooks \
  -H "Authorization: Bearer YOUR_TMS_KEY" -H "Content-Type: application/json" \
  -d '{"url":"https://YOUR-APP.vercel.app/api/webhooks/tms?secret=YOUR_WEBHOOK_SECRET"}'
```

## 6. Example conversations (optional)

```bash
npm run seed:demo -- https://YOUR-APP.vercel.app
```

This plays 40 invented conversations through the live app against the sandbox, marked "simulated". It takes about 9 minutes, because it leaves room for
other users in the TMS rate limit. It needs the same `CRON_SECRET` in your `.env`. You can stop it and run it again: finished chats are skipped. Add a
name such as `batch-2` at the end for 40 more. Do not run it during a demo: it uses most of the shared TMS limit, and a booking can then wait 15 seconds.

## Updating

If an update adds a file to `src/db/migrations/`, run step 2 (`npm run db:migrate` against Neon) **before** you push. The new code needs the new tables.

## Check it afterwards

- `npm run smoke:agent -- https://YOUR-APP.vercel.app` plays 10 chats and checks the TMS. It should end with `10/10`.
- Vercel → Logs: a tick ends with `tick done`.
- Neon → Tables: `ndrs` has rows after the first tick, about 2,000 after a full sweep.
- Look at Neon's and Vercel's usage pages once a week. Do not point an uptime monitor at the app: it would keep the database awake.

## Response times

Measured on 27 Dec 2026 from a computer in India against the live app.

| Eval hook | Warm, median of 5 | After 7 minutes without any request (app and database asleep), 1 run |
|---|---|---|
| Start a conversation (reads the TMS) | 0.28 s | 1.7 s |
| Message, agent asks something | 0.16 s | 0.20 s |
| Message with a TMS write | 0.30 s | 0.29 s |

If the TMS is slow or loses a response, a message can take up to 90 seconds, because the answer is sent only after the write is settled.
