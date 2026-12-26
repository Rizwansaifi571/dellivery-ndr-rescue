# Architecture

**Core principle: the AI only interprets messages and words replies. Our code decides every action, date, check and TMS write.**

One Next.js project on Vercel Hobby, one Postgres database on Neon, both free. All business logic is in `src/` and knows
nothing about Next.js. The route handlers in `app/api/` only check the request and call it.

```mermaid
flowchart LR
  customer[Customer web chat<br/>next step] --> api
  tests[Eval test hooks<br/>next step] --> api
  sched[External scheduler<br/>every 15 min, 08:00-21:00 IST] -->|POST + secret| tick
  vcron[Vercel cron<br/>once a day] -->|GET + secret| tick
  tms[(Dellivery TMS)] -->|webhook, only a hint| hook

  subgraph Vercel
    api[Conversation agent<br/>rules first, next step] --> wb
    tick["/api/jobs/tick"] --> wb[Write-back service]
    tick --> imp[NDR import]
    hook["/api/webhooks/tms"] --> imp
    wb --> client[TMS client<br/>retries, rate limit]
    imp --> client
  end

  client <--> tms
  wb & imp & client & api <--> pg[(Neon Postgres<br/>data, leases, rate-limit counts)]
  console[Ops console<br/>later] --> api
```

## Components

| Part | Where | Job |
|---|---|---|
| Routes | `app/api/` | Health, tick, webhook, eval hooks (placeholder) |
| Write-back | `src/writeback/` | Gets each customer decision into the TMS exactly once |
| TMS client | `src/tms/` | Typed calls, errors, retries for reads, shared rate limiter |
| Rules | `src/rules/` | Dates, slots and pincodes. No side effects |
| Import | `src/ndr/` | Sweep of open NDRs, single lookups, webhook parsing |
| Jobs | `src/jobs/` | The tick: settle writes, reminders, sweep |
| Database | `src/db/` | Connection, migrations, leases |
| Logger | `src/logger.ts` | Prints only fields on an allow list and masks the rest |

## Write-back

```mermaid
sequenceDiagram
  participant A as Agent
  participant W as Write-back
  participant D as Postgres
  participant T as TMS
  A->>W: performDecision("Wednesday morning")
  W->>D: opted out? (if so: blocked)
  W->>D: save decision with a new random key
  W->>D: take the shipment's lease
  Note over W,D: work through unfinished rows, oldest first
  W->>D: same as the last confirmed state? (then done, nothing sent)
  W->>D: attempts + 1
  W->>T: POST with the saved key and body
  alt 200 and the answer matches
    W->>D: confirmed
  else 4xx
    W->>D: rejected, with the TMS code
  else timeout, dropped, 5xx or a wrong answer
    W->>T: GET the shipment
    alt our decision is there
      W->>D: confirmed
    else not there
      W->>T: POST again, SAME key and body, then check again
    end
  end
  Note over W,D: out of time: "unknown". The next message or tick continues here
```

`attempts` is raised **before** sending. So 0 means "certainly never sent", and anything else means "look before you send".
That one rule makes a crash at any point recoverable, and normal use, retries and the background job share one code path.

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| New random key per decision, saved first | TMS keys are account-wide and replay old answers, so A → B → A with a reused key would stay on B | One extra database write |
| Trust a 200 only if the answer matches | A stale replay is also a 200 | None. We skip the extra GET, because tests share the 30/min limit |
| Never re-send without a successful GET first | The TMS may have applied the write and forgotten the key | If reads fail too, the write waits as "unknown" |
| Settle older writes before newer ones | An old retry must not overwrite a newer choice | A stuck old write delays the new one |
| Leases as rows with an expiry | Neon's pooler makes session locks unsafe; a dead function's lease runs out by itself | A shipment can wait up to 75 seconds after a crash |
| Rate limiter in Postgres | Vercel may run many instances | About 5 short queries per TMS request |
| 25 requests per 60 s, polling only below 15 | Leaves 5 for others using the key and 10 for live chats | A full sweep of 41 pages takes about 2 minutes |
| No transaction open during a TMS call | It would hold a pooled connection for seconds | State changes happen in small steps |
| Only our own tenant is polled | Eval tests bring keys whose quota we must not use up | Other tenants are read on demand |
| The webhook is only a hint | It drops events and is not signed | One extra read |

## Agent principle (not built yet)

Free AI quotas are very small, so the agent is **rules first**:

- Our code handles STOP, yes/no, dates, slots, pincodes, addresses, prepaid, refusal, abuse, discount requests and off-topic
  messages, in English, Hinglish, Hindi and Tamil.
- Replies come from reviewed templates in each language, so a refund or discount can never be promised.
- The AI is called only when the rules are unsure. It gets masked text and returns strict JSON, which our code validates.
- If the AI is slow, over quota or down, the agent asks a clear question or hands over to a person. **It works with no AI at all.**

## Staying free

| Limit (checked 27 Dec 2026) | Our use |
|---|---|
| Neon: 100 CU-hours a month. Sleeps after 5 idle minutes | 53 ticks a day. Each keeps the database awake about 2 to 3.5 min plus the 5 idle ones: 6.3 to 7.5 h a day. At 0.25 CU × 30 days: **47 to 56 CU-hours** |
| The same, worst case | Awake non-stop 08:00-21:00: 13 h × 0.25 × 30 = **97.5 CU-hours** |
| Vercel Hobby: 360 GB-hours of memory a month | 1,590 ticks × 125 to 200 s × 2 GB = **110 to 177 GB-hours** |
| Vercel Hobby: 300 s per function | The tick stops itself at 200 s |
| Vercel Hobby: cron once a day | An external scheduler does the rest |

This only holds if the Neon compute is **fixed at 0.25 CU** (it can scale up by default), so there are no background loops, no
keep-alive pings and no constant queries. The health check must not be called by an uptime monitor.

## Known limits

- With no scheduler, no message and no console use, nothing runs. Between 21:00 and 08:00 only live messages are handled.
- NDRs closed by someone else in the TMS stay "open" in our copy until we look them up again.
- If a request is so slow that the TMS applies it after our timeout, our check and our re-send, only the TMS's own key
  memory prevents a duplicate.
- Before a first write we do not check whether someone else already made the same booking.
- An opt-out covers one shipment. Sandbox NDRs all share one phone number, so blocking by phone would block every test.
