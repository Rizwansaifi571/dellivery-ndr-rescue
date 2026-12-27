# Dellivery NDR Rescue

**An agent that chats with the customer after a failed delivery, gets a clear yes, and books the fix in Dellivery's TMS exactly once.**

<a href="https://dellivery-ndr-rescue-pearl.vercel.app/demo.mp4"><img src="docs/images/preview.gif" width="100%" alt="Preview of the demo video: a customer changes the slot in Hinglish, the agent asks again, and the TMS shows one booking. Opens the full video"></a>

<a href="https://dellivery-ndr-rescue-pearl.vercel.app/demo.mp4"><img src="docs/images/btn-video.svg" height="44" alt="Watch the video"></a>
<a href="https://dellivery-ndr-rescue-pearl.vercel.app/demo"><img src="docs/images/btn-demo.svg" height="44" alt="Try the live demo"></a>
<a href="https://dellivery-ndr-rescue-pearl.vercel.app/console"><img src="docs/images/btn-console.svg" height="44" alt="Open the ops console"></a>
<a href="https://dellivery-ndr-rescue-pearl.vercel.app/how-it-works"><img src="docs/images/btn-how.svg" height="44" alt="See how it works"></a>

The console needs no password: choose "Enter demo". All data is sandbox data, and no real customer is contacted.

## How it works

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  F([Delivery fails]):::warn --> M[Agent writes first,<br/>in the customer's language]:::ink
  M --> C{Customer<br/>answers?}:::gold
  C -->|yes| S[Agent repeats the plan<br/>and asks for a yes.<br/>New wish: it asks again]:::ink
  C -->|no reply,<br/>or unclear| P[Reminds or asks<br/>again, then calls<br/>a person]:::soft
  C -->|STOP| X[Opted out<br/>at once]:::warn
  S -->|clear yes| W[Write to the TMS<br/>once, then check]:::ink
  W --> K([Customer hears<br/>confirmed]):::good
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

More diagrams: [ARCHITECTURE.md](ARCHITECTURE.md).

<details>
<summary><b>What it can do, in six pictures</b></summary>

<p>
<img src="docs/images/tile-languages.svg" width="265" alt="Four languages: English, Hinglish, Hindi, Tamil">
<img src="docs/images/tile-yes.svg" width="265" alt="A clear yes first: nothing is booked without it">
<img src="docs/images/tile-once.svg" width="265" alt="Booked once, even if the TMS reply gets lost. Proven in tests">
<img src="docs/images/tile-rules.svg" width="265" alt="Rules decide. AI only reads unclear messages">
<img src="docs/images/tile-person.svg" width="265" alt="People can step in: one click, and the agent goes silent">
<img src="docs/images/tile-stop.svg" width="265" alt="STOP is final: no more messages for that delivery">
</p>

</details>

## Results

<img src="docs/images/chart-scores.svg" width="640" alt="First and final score of all eight test sets. 300 sample chats: 262 passed at first, 300 now. Messages from an author who had not seen the rules: 16 of 21 at first, 21 now">

The rules were tuned on these sets, so expect **76 to 93%** on new messages, not 100%. All numbers: [docs/eval-results.md](docs/eval-results.md).

## Quick start

You need Node 22 or newer. No Postgres and no AI key are needed.

```bash
npm install
cp .env.example .env          # then fill in the four secrets, see the comments in the file
node scripts/probe/00-key.mjs # creates a TMS sandbox key and adds it to .env
npm run db:migrate
npm run dev                   # http://localhost:3000
```

<details>
<summary><b>More about running it</b></summary>

You do not need Postgres: without `DATABASE_URL` the app uses PGlite, a small Postgres that stores its data in `.data/`.

Stop the dev server before running `db:migrate` again: PGlite allows one process at a time.

Set `EVAL_HOOKS_ENABLED=true` in `.env`, run `npm run build && npm start`, then `npm run smoke:agent -- http://localhost:3000`.

The agent needs no AI key. `GEMINI_API_KEY` or `GROQ_API_KEY` add an optional second opinion for messages the rules do not know. Personal
data is masked first, and the AI can never confirm anything. The live app uses both.

To run the tests on a real Postgres, set `TEST_DATABASE_URL`. The database must use UTF-8. Each test file uses its own temporary schema.

</details>

<details>
<summary><b>All commands</b></summary>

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

</details>

<details>
<summary><b>All pages</b></summary>

| Page | What it is |
|---|---|
| [/demo](https://dellivery-ndr-rescue-pearl.vercel.app/demo) | Try it as a customer. The chat runs beside a live view of the shipment in the TMS |
| [/how-it-works](https://dellivery-ndr-rescue-pearl.vercel.app/how-it-works) | Click through one parcel from failed delivery to booking, also when the TMS reply gets lost. An illustration |
| [/console](https://dellivery-ndr-rescue-pearl.vercel.app/console) | The ops console: an inbox with every chat. "Enter demo" needs no password |
| [/console/brands](https://dellivery-ndr-rescue-pearl.vercel.app/console/brands) | What the agent may do for each brand, its tone and languages. Demo visitors can look but not edit |
| `/call/{id}` | A browser call for a customer who did not answer the reminder. Start it from a demo: "send the reminder now", then "Call the customer" |

All data is sandbox data. **No real customer is contacted:** messages appear only in our own web chat, and the call is a browser page that stands in for a
phone provider. No SMS, WhatsApp message or phone call leaves the app. By itself the live app opens at most 10 chats in total, then it stops.

</details>

<details>
<summary><b>Screenshots</b></summary>

![Start page: a chat becomes a confirmed booking](docs/images/start.png)
![Demo: the customer's chat beside the booking ticket, which appears only after the TMS confirmed](docs/images/demo.png)
![Ops console: an inbox, here the chats that need a person](docs/images/console.png)
![Conversation: a person took over, replied and booked a slot](docs/images/conversation.png)
![Browser call: it stands in for a phone provider](docs/images/call.png)
![Brand settings: what the agent may do for each brand](docs/images/brands.png)
![How it works: the TMS reply gets lost, and the app reads first](docs/images/how.png)

</details>

<details>
<summary><b>All documents</b></summary>

| Document | What it answers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it works and why |
| [docs/discovery.md](docs/discovery.md) | The problem, users, metrics, scope and risks |
| [docs/requirements.md](docs/requirements.md) | Each requirement, where its code is, and how it was proven on the live app |
| [docs/eval-results.md](docs/eval-results.md) | How well it understands customers |
| [docs/messages.md](docs/messages.md) | Every message the agent can send, in four languages |
| [docs/deploy.md](docs/deploy.md) | How it is deployed, and the measured response times |
| [docs/tms-findings.md](docs/tms-findings.md) | How the TMS sandbox really behaves |
| [docs/data-findings.md](docs/data-findings.md) | What is in the client's data |

</details>

<details>
<summary><b>Known limits</b></summary>

- **Phone:** the call runs in the browser. No phone rings. A microphone and a Tamil voice were not tested.
- **Lost TMS replies:** the sandbox never lost one on the live app, so "booked once" after a lost reply is proven only in automated tests.
- **Real results:** no real customer has used it, and the sandbox never reports a delivery. A lower return rate is not proven.
- **AI:** it reads about half of the messages the rules do not know. The agent asks again, and after two misses a person takes over.
- **Load:** everybody shares 30 TMS requests a minute, so many demos at once have to wait.
- **STOP** covers one delivery, because all sandbox shipments share one phone number.

The full list: [ARCHITECTURE.md](ARCHITECTURE.md#known-limits).

</details>
