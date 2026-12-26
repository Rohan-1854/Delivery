# Dellivery NDR rescue

When a cash-on-delivery parcel can't be delivered, this agent messages the customer in their language, agrees on a fix, writes it to Dellivery's TMS exactly once, and shows the ops desk everything.

Built for India AI Open, Round 2 (FDE Build). Start with the [discovery note](docs/discovery.md).

**Live app:** https://dellivery-ndr-rescue-tx2y.onrender.com (free hosting, so the first request after a quiet spell can take about a minute)

**What the live app shows:** the console runs in demo mode, with 20 made-up customers and a small TMS built into the app, so anyone can try it without a sandbox key. Click **Open the demo**: no password needed. The agent, TMS client, retries and write queue are the real code. The test endpoints below don't use the demo: they always call the hosted sandbox with the key they are given.

> **Status, 26 Dec 2026:** checked against the live hosted sandbox (`d2fx6o52qv8n2b`, pilot pack v1.1) through the test endpoints, with its "write applied, response lost" fault switched on: 26 of 26 conversations wrote exactly what was agreed, once, each with an idempotency key. The AI fallback has only been tested with stubs.

![The ops console over a 3D town, with a coloured road for each failure reason and a house for each customer](docs/console.png)

**The town is live data.** Each road is a failure reason, each house a customer, and lit windows mean a visit is booked. Click a house or a name to open the chat. When a customer rebooks, a van drives out to them. **Town tour** flies over the town and explains the project aloud with the live numbers ([script](docs/tour-script.md)), and **Play the visit** on a booked chat shows the trip to the customer's door. It is built with [three.js](https://threejs.org) from simple shapes, loads after the page, and stays still for people who turn off motion. Add `?hour=21` to the address to see it at night.

## Run it
You need Node 24 or newer.

```sh
npm ci
npm run build
npm run fake-tms                       # terminal 1: a local TMS with 120 failed deliveries
```
```sh
cp .env.example .env                   # terminal 2: set TMS_URL=http://127.0.0.1:9090, TMS_API_KEY=local, OPS_PASSWORD
npm run dev
```

Open http://localhost:8080 for the ops console. **New test delivery** creates a customer you can chat as.

## How it works

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -->|poll every minute, plus webhook| Feed[Feed reader]
  Feed --> DB[(SQLite)]
  DB --> Engine[Conversation engine]
  Customer[Customer web chat] <--> Engine
  Judge[Eval hooks] <--> Engine
  Engine --> Rules[Local rules]
  Rules -->|unsure, masked text only| LLM[Claude Haiku 5.5]
  Engine -->|confirmed outcome| Outbox[Outbox]
  Outbox -->|same key on every retry| TMS
  DB <--> Console[Ops console]
```

**The AI never decides or writes.** Local rules read each message first. If they're unsure, the AI picks a label from a fixed list. Code checks the dates, pincodes and brand rules, and every reply is a reviewed template. So the agent can't promise a refund.

**Nothing is written twice.** A confirmed outcome is saved with its idempotency key before it is sent. A timeout, a 500 or a restart retries with that same key. A database rule allows one live re-attempt or return per NDR. Changes after a booking go to a person.

**Private data stays here.** Names, phones and addresses are masked before any AI call. Messages that may contain an address are never sent to the AI. Logs hold no message text and no TMS keys.

**STOP always wins.** It is checked first, cancels unsent writes, records the opt-out in the TMS, and silences the chat.

| Folder | What is in it |
|---|---|
| `server/tms` | TMS client: rate limit, retries, `Retry-After`, pages, idempotency keys |
| `server/engine.ts` | Conversation flow, takeover, reminder |
| `server/outbox.ts` | Queue of TMS writes |
| `server/nlu` | Local rules, address reader, AI fallback |
| `server/templates.ts` | Every sentence the agent can say, in four languages |
| `web` | Ops console, 3D town (`web/src/town`) and customer chat |
| `fake-tms` | Our own TMS stand-in, with failures you can switch on |

## Test endpoints
Set `EVAL_HOOKS=true`. They use the same engine as real chats.

```sh
curl -X POST $APP/api/eval/conversations -H 'content-type: application/json' \
  -d '{"awb":"...","tms_api_key":"..."}'
curl -X POST $APP/api/eval/conversations/$ID/messages -H 'content-type: application/json' \
  -d '{"text":"kal shaam ko bhej do"}'
```

The second call answers after the TMS write is settled. If the TMS takes longer than 20 seconds, the agent says it is still saving and the queue carries on.

## Results
| Check | Result (26 Dec, local rules, no AI) |
|---|---|
| Automated tests | 44 of 44 |
| **Live hosted sandbox**, through the test endpoints, write responses lost: ten standard plus sixteen harder conversations (mind changes, Sunday, abuse, refund ask, Tamil and Hindi addresses, "my brother ordered it") | **26 of 26**, no duplicate writes |
| Organiser's sample conversations | 300 of 300 |
| Our harder conversations | 87 of 87 |
| Duplicate TMS writes, first response to every write lost | 0 |
| Organisers' mock, run locally: ten conversations with lost write responses | 10 of 10 |
| Organisers' mock: full feed at 30 calls a minute, app killed twice during the sync | 2,001 of 2,001 NDRs read |
| Organisers' mock: app killed after the TMS saved a booking | 1 booking, customer still told |
| Cost per rescued shipment | about ₹0.68, messages only |

- **These scores flatter us.** We wrote the rules while reading the samples, and wrote the harder set ourselves, adding cases as we found and fixed failures. Expect lower accuracy on real customers.
- **The cost is an estimate:** ₹0.145 per WhatsApp message, ₹90 per dollar, no AI calls, and customers who behave like the samples.

```sh
npm test
npm run eval                 # add -- --llm to include the AI fallback
APP_URL=https://your-app TMS_URL=https://the-sandbox node eval/sandbox.ts   # ten live conversations
APP_URL=https://your-app node eval/sandbox-hard.mjs                    # sixteen harder ones
```

The 300 samples belong to the organisers and carry no licence, so they aren't in this repo. Copy `sample_conversations.jsonl` from the pilot pack into `eval/data/`. Without it, `npm run eval` runs only our harder set.

## Deploy
[`render.yaml`](render.yaml) sets up one free Render service. Create a Blueprint from this repo. It starts in demo mode (`DEMO=true`); adding a `TMS_API_KEY` switches the console to the real feed. In demo mode visitors can open the console without a password, but they can't see test-endpoint chats or change brand rules. With a real `TMS_API_KEY` the password is always required. Render generates `OPS_PASSWORD`; read it in the service's Environment tab, and add `TMS_API_KEY` and `ANTHROPIC_API_KEY` there when you have them. All settings are in [`.env.example`](.env.example).

**The free plan is for the demo only.** It sleeps after 15 minutes without traffic, so the next request is slow, and it loses its database when it sleeps or restarts. Chats and unsent TMS writes go with it. Bookings the TMS already accepted are safe, because the idempotency keys come from the NDR, not the database. A real pilot needs the paid plan with a disk; the two lines to change are in `render.yaml`.

Run one instance only: the queue and rate limiter live in that process.

## Assumptions and limits
- **Slot hours:** slots end at 12:00, 16:00 and 20:00 IST. The brief doesn't say.
- **STOP:** for pilot customers it covers every shipment on that phone number. For test-endpoint and demo chats it covers only that shipment, because sandbox test deliveries share one phone number.
- **Old NDRs:** the first start contacts at most 100 from the backlog (`BACKLOG_CONTACTS`). New ones are always contacted.
- **"Rescued"** means the customer confirmed and the TMS accepted. It doesn't mean delivered.
- **Chat links** are shown in the console, not sent. A real pilot needs WhatsApp for that.
- **Hindi and Tamil wording** needs a review by native speakers before real use.
- **One shared console password.** Real use needs a login per person.
