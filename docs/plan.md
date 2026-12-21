# Dellivery NDR rescue agent: plan and architecture

Solo build, due 24 Dec 2026. Approved 21 Dec.

## What the research changed
- **The TMS API is now known.** The sandbox is still offline, but the organiser's [mock source](https://github.com/neeraj0786/dellivery-tms-mock) is public and includes the docs. I read it as the API spec. It has no licence, so I won't copy its code.
- **Check with the organisers:** that source also shows how the lost-response test works. The brief already announces that test, but ask whether using the repo is allowed.
- **No finished rival found.** Of the two public `dellivery-ndr-rescue` repos, one is empty and one has only a README. The organiser's [bot-lite](https://github.com/neeraj0786/dellivery-bot-lite) shows what to avoid: customer details in prompts, no idempotency keys, no opt-out, UTC dates.
- **Let code hold the rules.** [Rasa CALM](https://arxiv.org/pdf/2402.12234) uses the LLM for understanding and fixed logic for decisions. In [τ-bench](https://arxiv.org/pdf/2406.12045), gpt-4o passed about 61% of retail tasks once, but only about 25% eight times in a row.
- **Hinglish needs its own tests.** A [2026 study](https://www.jmir.org/2026/1/e86545/XML) found models often miss fine-grained intent in it. I found no Tamil-English intent benchmark.

## Architecture
- **Flow:** TMS poller + webhook → SQLite → conversation engine → web chat. Confirmed outcome → outbox → TMS client → TMS.
- **One TypeScript service:** Fastify API, background worker, and React pages for the customer chat and ops console.
- **TMS client:** per-key limiter (30/min, customer actions before polling), backoff with jitter, `Retry-After`, pagination.
- **Understanding:** local rules first, then Claude Haiku 5.5 with a fixed JSON schema. If the LLM is down, ask a simple question or hand to ops.
- **Conversation engine:** open → collect → confirm → write → done, plus reminder, takeover, closed and opted-out states.
- **Replies:** reviewed templates in English, Hinglish, Hindi and Tamil, so the AI never writes a promise.
- **Privacy filter:** phone, name, address and pincode become tokens before any LLM call or log. If unsure, collect address parts one by one without the LLM.
- **Data:** shipments, conversations, messages, outbox, timeline events, opt-outs, brand config, LLM cost.
- **Eval hooks:** the two exact endpoints, behind an env flag, using the same engine. They reply only after the TMS write settles; the supplied TMS key is never logged.

## TMS behaviour to design around
- The key must be unique per shipment **and action**: the mock replays the old response if a key is reused for another action. Save it before sending; reuse it on every retry.
- A second re-attempt with a new key overwrites the first. So we allow one booking, and later changes go to ops.
- Address, prepaid and opt-out writes leave the NDR open. The poller must not message those customers again.
- Closing NDRs shifts the pages, so dedupe by `ndr_id` and rescan regularly.
- After opt-out, other writes return 409. STOP cancels anything not yet sent and silences the chat.
- Address and prepaid writes don't schedule a delivery. After either one, offer a slot and book only if the customer confirms.
- Dates use IST, today to +3 days. "Parso" said on Friday 25 Dec lands on Sunday, so offer another day.

## Build order
- **21 Dec:** discovery note, database, TMS client, our own fake TMS, conversation engine and failure tests.
- **22 Dec:** four languages, privacy filter, chat, eval hooks, 300-conversation eval, first deployment.
- **23 Dec:** ops console (filters, chat view, takeover, timeline, metrics, ₹ per rescue), brand config, reminder.
- **24 Dec:** fixes, README, architecture diagram, walkthrough practice, submit.
- **If time runs short, cut in this order:** brand config screen, webhook, charts. Never cut idempotency, opt-out or takeover.

## Done means
- Lost response, restart and double-click tests each leave exactly one TMS write.
- No phone number or address appears in captured LLM requests or logs.
- At least 95% on the 300 samples, plus our own harder set run several times (the samples have only 130 distinct scripts).
- Bonus live: pincode check, Hindi and Tamil script. Voice calls and real WhatsApp stay out.

