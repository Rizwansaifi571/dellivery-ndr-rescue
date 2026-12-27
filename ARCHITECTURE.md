# Architecture

> **The AI only interprets messages. Our code decides every action, date, check and TMS write.**

| Part | The one idea |
|---|---|
| [Diagram](#diagram) | One Next.js app and one database, both free |
| [The conversation](#the-conversation) | Rules first. No write without a clear yes |
| [The exactly-once write](#the-exactly-once-write) | Look before you send again |
| [Human takeover](#human-takeover) | Person and agent never answer at the same time |
| [Data model](#data-model) | Every decision is saved before it is sent |
| [Trade-offs](#trade-offs) | Why, and what each choice costs |

## Diagram

Everything ends in one place: only the write-back service may change a shipment.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  cron([25 daily<br/>Vercel crons]):::soft --> tick[Background job]:::ink
  customer([Customer chat<br/>and test hooks]):::gold --> agent
  tick -->|reminders,<br/>first messages| agent[Agent: rules first,<br/>AI only if unsure]:::ink
  agent --> wb[Write-back<br/>exactly once]:::good
  desk([Person at the<br/>console inbox]):::gold --> wb
  tick -->|unfinished writes| wb
  wb --> client[TMS client:<br/>retries, rate limit]:::ink
  client <--> tms[(Dellivery TMS)]:::warn
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

Agent, write-back, import and rate limiter keep all their state in Neon Postgres. Nothing is kept in memory.

<details>
<summary><b>The parts, and where their code is</b></summary>

One Next.js project on Vercel Hobby, one Postgres database on Neon, both free. All business logic is in `src/` and knows
nothing about Next.js. The route handlers in `app/api/` only check the request and call it.

| Part | Where | Job |
|---|---|---|
| Pages | `app/` | Start page, `/how-it-works` (an illustration, it calls nothing), `/demo`, `/chat/[id]`, `/console`. They show data and call our API, nothing else. Colours and fonts are CSS variables in `app/globals.css` |
| Routes | `app/api/` | Health, tick, webhook, eval hooks, chat, demo, console |
| Customer chat | `src/chat-api.ts` | What a customer may see and send |
| Demo | `src/demo.ts` | Fresh sandbox shipments for judges and for the seed script |
| Ops console | `app/console/`, `src/console/` | The inbox: chat list with tabs and filters, the open chat beside it, metrics. Login, and what a person may do |
| Agent | `src/agent/` | Understands a message, decides, answers. See below |
| Write-back | `src/writeback/` | Gets each customer decision into the TMS exactly once |
| TMS client | `src/tms/` | Typed calls, errors, retries for reads, shared rate limiter |
| Rules | `src/rules/` | Dates, slots and pincodes. No side effects |
| Import | `src/ndr/` | Sweep of open NDRs, single lookups, webhook parsing |
| Jobs | `src/jobs/` | The tick: settle writes, reminders, sweep, outreach |
| Database | `src/db/` | Connection, migrations, leases |
| Logger | `src/logger.ts` | Prints only fields on an allow list and masks the rest |

</details>

<details>
<summary><b>The full system diagram, with routes and triggers</b></summary>

On a phone, use the ↔ button to enlarge it.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  customer[Customer web chat<br/>/chat, /demo] --> api
  tests[Eval test hooks] --> api
  vcron[25 daily Vercel crons<br/>about every 30 min,<br/>08:00-20:30 IST] -->|GET + secret| tick
  sched[GitHub Actions<br/>second trigger,<br/>may not start] -->|POST + secret| tick
  tms[(Dellivery TMS)] -->|webhook, only a hint| hook

  subgraph Vercel
    api[Conversation agent<br/>rules first] --> wb
    api -. only if unsure .-> llm[Gemini or Groq<br/>optional]
    tick["/api/jobs/tick"] --> wb[Write-back service]
    tick -->|reminders, outreach| api
    tick --> imp[NDR import]
    hook["/api/webhooks/tms"] --> imp
    wb --> client[TMS client<br/>retries, rate limit]
    imp --> client
  end

  client <--> tms
  wb & imp & client & api <--> pg[(Neon Postgres<br/>data, leases,<br/>rate-limit counts)]
  console[Ops console<br/>/console: inbox] --> desk[Desk actions] --> wb
```

</details>

<details>
<summary><b>The scheduler: why 25 crons</b></summary>

The free Vercel plan starts each cron once a day, at any minute of the planned hour. So `vercel.json` lists 25 daily crons, two for each hour of the
day. Vercel keeps one cron per path, therefore each has its own `?utc=` text, which the code does not read. GitHub Actions is a second trigger only: in the first 11 hours
it started no scheduled run at all. A tick takes one lease, so two triggers at the same moment do no harm.

</details>

## The conversation

A booking needs a clear yes to the last summary. If the answer changes anything, the agent asks again.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  msg([Customer message]):::gold --> stop{STOP?}:::ink
  stop -->|yes| out[Opt out<br/>at once]:::warn
  stop -->|no| rules[Rules read day, slot,<br/>address, intent]:::ink
  rules -->|nothing found| ai[AI reads the<br/>masked text]:::soft
  ai --> decide
  rules -->|found| decide{Clear yes<br/>to our last<br/>summary?}:::ink
  decide -->|yes| write[Write to<br/>the TMS]:::good
  decide -->|no| ask[New wish: new summary.<br/>Unclear: ask again, and<br/>after two misses a person]:::soft
  write --> done([Confirmed, or saved<br/>and still checking]):::good
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

<details>
<summary><b>Why a wrong write is hard to cause</b></summary>

- A write needs a clear yes to the exact summary we sent last. If a message changes anything, a new summary is sent instead.
  So "haan but shaam ko" and "parso subah theek hai" never confirm the old slot.
- STOP is the only write without a yes. Our own record is saved first, so it holds even if the TMS is down.
- "Confirmed" is said only when `performDecision()` returns `confirmed`. Otherwise the customer reads that the choice is saved,
  and hears the result with the next message.
- The LLM can only name an intent, a day and a slot. "Yes" and "stop" do not exist in its answer format, so it can never cause a write.

</details>

<details>
<summary><b>How one message runs through the code</b></summary>

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  text[Customer message] --> lease[Lease: one message<br/>at a time] --> settle[Finish old<br/>unfinished writes]
  settle --> understand["understand()<br/>word lists, dates, address"]
  understand --> decide["decide()<br/>rules, next question"]
  understand -. nothing recognised .-> llm[Optional LLM<br/>masked text, JSON] -.-> decide
  decide -- clear yes to our summary, or STOP --> write["performDecision()"]
  write --> after["afterWrite()<br/>confirmed, saved or rejected"]
  decide -- anything else --> reply
  after --> reply[Template in the<br/>customer's language]
```

| File in `src/agent/` | Job |
|---|---|
| `text.ts`, `words/` | One spelling for each word; one word list per language |
| `when.ts`, `address.ts`, `language.ts` | Find a day and slot, address parts, and the language |
| `understand.ts` | Turns a message into plain facts. Pure |
| `decide.ts` | Turns facts and state into a new state, replies and at most one decision. Pure |
| `state.ts` | What we remember: collected fields, the summary waiting for a yes, the open question |
| `templates/` | Every sentence the agent can send. Listed in [docs/messages.md](docs/messages.md) |
| `service.ts` | Loads, calls the above, writes to the TMS, saves |
| `llm/` | Optional second opinion for messages the rules do not know |

</details>

<details>
<summary><b>The AI is optional: when it is asked, and what it never sees</b></summary>

**The LLM is optional.** With no key the agent works the same. It is asked only when the rules recognise nothing, never while we collect an address
and never for a text with an address word or a long number. Names, numbers, emails and places are masked, because Google's free plan may use the text
for training. Limit: a rare name in small letters, in a sentence with no hint that it is a name, cannot be recognised. Gemini is asked first, then Groq,
with one try of 2.5 seconds each, and at most 5 times a day for one chat, so that one visitor cannot use up the free quota. A slow or broken provider is skipped for a minute; after a quota error, for as long as it asks (10 minutes if it does
not say). Tokens are stored in `llm_calls`, and the timeline shows what the AI read and what it cost.

</details>

<details>
<summary><b>Delivery notes, reminders and first messages</b></summary>

**Delivery notes.** "Leave it with my neighbour" or "call before coming" is saved as a short note without phone numbers, repeated in the summary, and
sent in the TMS `note` field of a confirmed re-attempt. A note never triggers a write alone and is not part of the comparison "is it already booked?",
so it cannot cause a second booking ([docs/tms-findings.md](docs/tms-findings.md)).

**Reminders and outreach** run in the tick. One reminder after 30 minutes without an answer, then a person after 30 more; both wait for the next tick, so
each can come up to about an hour later. Outreach opens
at most `OUTREACH_PER_TICK` chats per tick (2 on live), 08:00 to 21:00 IST, for our own tenant only, and stops for good after `OUTREACH_TOTAL` chats (10 on
live). Counting and opening run under one lease, so two ticks at the same moment cannot go over the total.

**No real customer is ever contacted.** The shipments are sandbox data, and our messages appear only in our own web chat. No SMS, WhatsApp
message, email or phone call leaves the app. A real rollout would send the chat link through a messaging provider.

</details>

Scores: [docs/eval-results.md](docs/eval-results.md).

## The exactly-once write

If the TMS reply gets lost, we read the shipment first, and send again only if the booking is not there.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  yes([Clear yes]):::gold --> save[Save the decision<br/>with its own key]:::ink
  save --> send[Send it]:::ink
  send --> ok{Right<br/>answer?}:::gold
  ok -->|yes| conf([Confirmed]):::good
  ok -->|refused| rej([Customer<br/>chooses again]):::warn
  ok -->|lost, or 5xx| read[Read the<br/>shipment]:::ink
  read -->|booked| conf
  read -->|not booked| again[Send again,<br/>SAME key,<br/>check again]:::ink
  again --> conf
  read -->|no answer| wait([Next job<br/>continues]):::soft
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

<details>
<summary><b>The same as a sequence, step by step in the code</b></summary>

On a phone, use the ↔ button to enlarge it.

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

</details>

## Human takeover

One lock per chat: a person's action waits until the agent has finished, and then the agent is silent.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  need([Inbox tab<br/>Needs a person]):::gold --> take[Person clicks Take over]:::ink
  take --> lease[Wait until the agent<br/>has finished its answer]:::ink
  lease --> quiet[Agent stays silent and<br/>only stores messages]:::soft
  quiet --> reply[Person<br/>replies]:::ink
  quiet --> book[Person<br/>books a slot]:::ink
  book --> same[Same checks, same<br/>exactly-once write]:::good
  reply --> back([Hand back<br/>to the agent]):::gold
  same --> back
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

<details>
<summary><b>The same, step by step</b></summary>

On a phone, use the ↔ button to enlarge it.

```mermaid
sequenceDiagram
  participant P as Person at the desk
  participant L as Conversation lease
  participant A as Agent
  participant W as performDecision()
  A->>L: holds it while it answers
  P->>L: "Take over" waits for the same lease
  L-->>P: agent is finished
  Note over P,A: human_takeover = on. The agent stores messages and stays silent
  P->>L: reply, or book a slot
  L->>W: same date, pincode and opt-out checks, same exactly-once path
  W-->>P: confirmed. The customer is told in their language
  P->>L: "Hand back to the agent"
```

</details>

<details>
<summary><b>Details: lock, STOP, access and login</b></summary>

- **One lease for both.** The agent's answer and every action of a person run under `conversation:<id>`. They can never answer at the same time.
- **Taking over clears the open question.** A "yes" meant for the person can therefore never confirm what the agent asked before.
- **STOP always counts,** also while a person has the chat. After it, replies and decisions are refused.
- **A person has no shortcut.** Decisions go through `performDecision()`, and the timeline shows the name.
- **Access:** one shared password and a signed, httpOnly cookie, checked on every page and in every API route. With `DEMO_ACCESS=true` anybody can
  look around, but can change only demo and simulated chats. Otherwise a visitor could disturb a hidden test. The console
  knows a chat only by its `console_id`: the real id would let a visitor write as that customer. **A real rollout would use the
  company login (SSO)**, with a named account and a role for each agent, and would switch demo access off.

</details>

## Data model

From the migrations [001](src/db/migrations/001_init.sql) to [005](src/db/migrations/005_console_id.sql). The pictures show the columns that matter most. A dotted line
means that the link may be empty.

**The heart:** one failed delivery, its chat, and what was written to the TMS.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}}}%%
erDiagram
  tenants ||--o{ ndrs : has
  ndrs ||--o{ conversations : "is discussed in"
  conversations ||--o{ messages : contains
  conversations |o..o{ tms_writes : decides
  conversations |o..o{ events : logs
  tenants {
    int id PK
    text key_encrypted
    text key_hash UK
    boolean poll_enabled
  }
  ndrs {
    int tenant_id PK, FK
    text ndr_id PK
    text awb
    text reason_code
    text status
  }
  conversations {
    uuid id PK
    uuid console_id UK
    int tenant_id FK
    text ndr_id FK
    text awb
    jsonb agent_state
    boolean needs_human
    boolean human_takeover
    text source
  }
  messages {
    bigint id PK
    uuid conversation_id FK
    text sender
    text body
    uuid client_id
  }
  tms_writes {
    int seq PK
    int tenant_id FK
    uuid conversation_id FK
    text awb
    text action
    text body
    uuid idempotency_key UK
    text status
    int attempts
  }
  events {
    bigint id PK
    int tenant_id FK
    uuid conversation_id FK
    text awb
    text type
    jsonb detail
  }
```

`conversations`, `tms_writes` and `events` also point to `tenants`. These lines are left out to keep the picture readable.

**Around it:** state per TMS key, limits, locks and settings. The last five tables stand alone.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}}}%%
erDiagram
  direction LR
  tenants ||--o{ shipments : has
  tenants ||--o{ opt_outs : has
  tenants ||--o{ tms_requests : "uses quota"
  tenants ||--o| ndr_sweeps : "is swept"
  conversations |o..o{ llm_calls : asks
  shipments {
    int tenant_id PK, FK
    text awb PK
    text status
    jsonb next_attempt
  }
  opt_outs {
    int tenant_id PK, FK
    text awb PK
    text phone_hash
  }
  tms_requests {
    int tenant_id FK
    timestamptz sent_at
  }
  ndr_sweeps {
    int tenant_id PK, FK
    int next_page
  }
  llm_calls {
    bigint id PK
    uuid conversation_id FK
    text provider
    int input_tokens
  }
  brand_settings {
    text brand PK
    text tone
    text_array actions
    text_array languages
  }
  brand_changes {
    bigint id PK
    text brand
    text changed_by
  }
  leases {
    text name PK
    timestamptz expires_at
  }
  action_counts {
    text name PK
    timestamptz window_start PK
    int count
  }
  llm_pauses {
    text provider PK
    timestamptz paused_until
  }
```

| Table | What it is for |
|---|---|
| `tenants` | One row per TMS key. The key is encrypted, and found by its hash |
| `ndrs` | Failed deliveries, as imported from the TMS |
| `ndr_sweeps` | Where the current import has got to, so that the next job can go on |
| `shipments` | Each shipment as the TMS last showed it |
| `conversations` | One chat. A database rule allows only one open chat per shipment |
| `messages` | Every message. A database rule allows only one reminder per chat |
| `tms_writes` | One row per customer decision, saved **before** it is sent, with its own key |
| `events` | The timeline, ours and the TMS's. Rows can only be added |
| `opt_outs` | Our permanent record of STOP. The phone number is only a keyed hash |
| `llm_calls` | Tokens, time and errors of each AI call. Never any text |
| `llm_pauses` | Until when an AI provider without quota is skipped |
| `brand_settings` | Tone, allowed actions and languages of a brand |
| `brand_changes` | Who changed a brand setting, before and after |
| `leases` | Short locks for chats, shipments and jobs. They expire by themselves |
| `tms_requests` | Requests of the last minute, for the rate limit |
| `action_counts` | Counters for limits, such as demos per hour |

## Trade-offs

Every choice has a price. This table names both.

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

## More details

<details>
<summary><b>Settings per brand</b></summary>

Edited at `/console/brands`, stored in `brand_settings`. A brand without a row uses the default: friendly, everything allowed, all four languages.

- **Allowed actions are enforced in code,** in `nextQuestion()`. Every write except STOP needs a summary, and all summaries come from there. A request that
  is switched off gets no summary, so it can never become a write. The chat goes to a person, who may still do everything. The check runs again
  at the "yes", so a change in between counts, too.
- **STOP is not a setting.** It is not in the list of actions, and the API and the database refuse it there.
- **Tone** swaps the greeting and a few sentences. **Languages** limit the replies; all four are always understood.
- **Eval hook chats never read the table** (`settingsFor()`), so a setting cannot break a hidden test.
- Each change is saved with its author in `brand_changes`, in the same transaction. Demo visitors can look but not edit.

</details>

<details>
<summary><b>The web chat</b></summary>

- The conversation id is a random UUID, and it is the only key to a chat. `getChat()` picks each field that the customer may see, so
  internal state, phone, address and account data cannot slip into the answer.
- The browser gives every message its own id. A unique index stores it once, so a double click or a retry is never handled twice. If the first
  try died half-way, the retry finishes it (`messages.handled`).
- Quick-reply buttons come from the open question in the agent's state. A button sends normal text through the same rules. A test
  checks that the agent understands every button in all four languages.
- At most 20 messages a minute per conversation and 1,000 characters per message. One visitor can start 25 demos an hour, everybody together 100.
- The two eval hooks have no limit per visitor or address, because the tests send everything from one server. Only the TMS limit per key applies.

</details>

<details>
<summary><b>The browser call (bonus)</b></summary>

For a customer who did not answer the reminder. It is a page at `/call/{id}`, or the left side of a demo, that rings, reads the agent's sentences aloud and
takes answers by voice, keypad or text. **It stands in for a phone provider: no phone rings and no number is dialled.** The page and the timeline say so.

- **One brain.** Every answer becomes text for the same `/api/chat` route. So the agent, the lease, the summary, the clear yes, STOP and the exactly-once write
  are the same code. `src/call.ts` adds only the steps ring, answer, miss and end, as events in the timeline.
- **It never ends in silence.** A call that is missed or ends without a result goes to a person. If the browser is just closed, the wait after the reminder does that.
- **Keypad.** 1 to 3 choose what the chat shows as buttons, 0 calls a person, 9 sends STOP. When a pincode is wanted, the keys type digits.
- **Voice comes from the browser.** Without a Hindi or Tamil voice on the device, the page says so and shows the text in large letters. Speech input needs
  Chrome, Edge or Safari, and starts only with a button. Such a browser may send the sound to its own maker to turn it into text; we only get the text.
- A real provider would replace the page: its webhook would call the same steps and `receiveMessage()`.

</details>

<details>
<summary><b>Browser safety</b></summary>

React prints messages, names and notes as text, never as HTML. `next.config.ts` adds security headers to every page: a content policy that loads nothing from other sites,
no framing, no type guessing, no full address in links to other sites, and the microphone for our own pages only.

</details>

<details>
<summary><b>Metrics: every formula</b></summary>

Every number counts conversations opened in the chosen period, from the chosen source. The SQL is in `src/console/metrics.ts`, and each number on
screen shows its formula.

| Metric | Formula |
|---|---|
| Contacted | Conversations with at least one message from the agent |
| Replied | Contacted, with at least one customer message |
| Resolved | Contacted, with a confirmed TMS write: re-attempt, address, prepaid or RTO |
| Rescued % | Rescued / contacted. Rescued: a confirmed re-attempt, address fix or prepaid switch, and the shipment is not a return now |
| RTO confirmed | Contacted, and the latest of all re-attempts and RTOs of the shipment (ours or in the TMS timeline) is an RTO |
| Opted out, needs a person | Contacted, with a STOP on record; contacted, and waiting for a person now |
| Time to resolve | Median of: first confirmed write minus our first message, and minus the failed attempt. Resolved only |
| Cost per rescue | (AI tokens x list price x Rs 90 per dollar + contacted x Rs 0.80) / rescued shipments. The Rs 0.80 for messages is an **assumption** |

Rescued is a **leading indicator**: the sandbox never reports whether a parcel was delivered.

Each conversation has a source: pilot, demo, test hook or simulated. If the numbers mix sources, the console says how many of each.

</details>

## Staying free

<img src="docs/images/chart-free.svg" width="600" alt="Estimate for January. Neon: 26 of 100 CU-hours with Vercel crons only, 53 with GitHub runs. Vercel: 78 to 160 of 360 GB-hours">

<details>
<summary><b>How these numbers were calculated</b></summary>

| Limit (checked 27 Dec 2026) | Our use |
|---|---|
| Neon: 100 CU-hours a month, starts again on 1 January. Sleeps after 5 idle minutes | A tick took 182 s today, so the database is awake about 8 min for each. 25 Vercel ticks × 8 min × 31 days × 0.25 CU = **26 CU-hours** in January |
| The same, if GitHub starts all its runs, too | 51 ticks a day: **53 CU-hours** |
| Measured: first 11.5 hours, with all tests and three ticks | 0.47 CU-hours of Neon, 1.04 GB-hours and 1,965 calls at Vercel, 13 MB of data (0.5 GB is free) |
| Vercel Hobby: 360 GB-hours of memory a month | 25 to 51 ticks × 31 days × 182 s × 2 GB = **78 to 160 GB-hours** |
| Vercel Hobby: 300 s per function | The tick stops itself at 200 s |
| Vercel Hobby: 100 crons, each once a day | We use 25 |
| GitHub Actions: free for public repositories | At most 26 short runs a day |

The console and the chat ask for news every 5 and 3 seconds, but only while the tab is visible, and stop after 10 minutes without activity. An open
console still keeps the database awake: 0.25 CU-hours for each hour of use. Four hours a day would add 31 CU-hours a month, which still fits. A 40-person desk needs a paid database.

This only holds if the Neon compute is **fixed at 0.25 CU** (it can scale up by default), so there are no background loops, no
keep-alive pings and no constant queries. The health check must not be called by an uptime monitor.

</details>

## Known limits

<details>
<summary><b>The full list</b></summary>

- The AI reads about half of the messages the rules do not know ([docs/eval-results.md](docs/eval-results.md)). The free quotas are small; without them only the rules answer.
- Speech in the browser call depends on the device. We tested the voice in English, the text fallback in Hindi, the keypad and typing, but not a microphone.
- The shared console password does not prove who somebody is. The name in the timeline is what they typed at login.
- Everybody shares 30 TMS requests a minute on our own account. A demo needs 3 to start, so many at once have to wait.
- "Last read" shows how old the TMS status in the console is. We read again after a write or with the button, never by polling.
- With no scheduler, no message and no console use, nothing runs. Between 21:00 and 08:00 only live messages are handled.
- NDRs closed by someone else in the TMS stay "open" in our copy until we look them up again.
- If a request is so slow that the TMS applies it after our timeout, our check and our re-send, only the TMS's own key
  memory prevents a duplicate.
- Before a first write we do not check whether someone else already made the same booking.
- An opt-out covers one shipment. Sandbox NDRs all share one phone number, so blocking by phone would block every test.
- The rules know common phrases, not every phrase. New wordings get a question, and after two misses a person.
- A delivery note that arrives after the booking is shown in the console but does not reach the TMS: a second booking would be needed for it.
- If a function dies in the middle of a message, that conversation waits up to 2 minutes for its lease to run out.
- A change of the same shipment made outside our app is not noticed until we read the shipment again.

</details>
