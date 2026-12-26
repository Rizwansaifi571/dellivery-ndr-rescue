# Deploy for free

You need free accounts at GitHub, [Neon](https://neon.com), [Vercel](https://vercel.com) and [cron-job.org](https://cron-job.org).
Never paste a secret into a commit, an issue or a chat.

## 1. Database (Neon)

1. Create a project. Region: **AWS Asia Pacific (Singapore)**, the closest one Neon offers to India.
2. Open the project's compute settings and set the size to a **fixed 0.25 CU**. Leave "scale to zero" on. This keeps you inside
   the free 100 CU-hours.
3. Click **Connect**, keep **Connection pooling** on, and copy the connection string. Its host name contains `-pooler`.

## 2. Create the tables

In `.env` on your computer, set `DATABASE_URL` to that string, then run:

```bash
npm run db:migrate
```

It should print `applied 001_init.sql, 002_agent.sql`, or only the files that are new to that database. Run it again after every update that adds a file to `src/db/migrations/`,
**before** deploying. Clear `DATABASE_URL` afterwards if you want to go back to the local database.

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
| `GEMINI_API_KEY`, `GROQ_API_KEY` | Optional. Without them the agent runs on rules only |
| `OUTREACH_PER_TICK` | Optional, default 10. `0` stops the agent from opening new chats |

4. Deploy, then open `https://YOUR-APP.vercel.app/api/health`. It should show `{"ok":true}`. If it shows 503, check
   `DATABASE_URL` and step 2.

Keep `APP_ENCRYPTION_KEY` for good. With a different one, stored TMS keys can no longer be read.

**Region:** `vercel.json` runs the functions in Singapore (`sin1`), next to the database. If your Neon project is elsewhere, change
`regions` to match and redeploy.

## 4. Scheduler (cron-job.org)

Vercel's free plan runs a cron only once a day (already set up in `vercel.json`, between 08:00 and 09:00 IST). For the rest,
create a cron job:

- **URL:** `https://YOUR-APP.vercel.app/api/jobs/tick`
- **Schedule:** custom, time zone **Asia/Kolkata**, hours 8 to 20, minutes 0, 15, 30 and 45. Add a second job for 21:00 if you want it.
- **Advanced:** request method **POST**, and a header `Authorization` with the value `Bearer YOUR_CRON_SECRET`.

Use its test run. The answer should be `202` with `{"started":true}`. A quick second try gives `"already running"`, which is fine.
`401` means the header is wrong.

## 5. Webhook (optional)

Polling finds everything without it; the webhook only makes it faster. Put your key in place of `YOUR_TMS_KEY`:

```bash
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/webhooks \
  -H "Authorization: Bearer YOUR_TMS_KEY" -H "Content-Type: application/json" \
  -d '{"url":"https://YOUR-APP.vercel.app/api/webhooks/tms?secret=YOUR_WEBHOOK_SECRET"}'
```

## Check it afterwards

- `npm run smoke:agent -- https://YOUR-APP.vercel.app` plays 10 chats and checks the TMS. It should end with `10/10`.
- Vercel → Logs: a tick ends with `tick done`.
- Neon → Tables: `ndrs` has rows after the first tick, about 2,000 after a full sweep.
- Look at Neon's and Vercel's usage pages once a week. Do not point an uptime monitor at the app: it would keep the database awake.
