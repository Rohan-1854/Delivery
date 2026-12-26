# Project chat log

A running record of what we discuss, decide, and still need to answer.

## 2026-12-21: Project kickoff

**Request**
- Build a lasting solution to a real problem faced by industry and businesses.
- Research the problem fully, then explain how the solution will be built.
- Before that, create a GitHub repo containing this `chat.md` file.

**Done**
- Created the repo and this file.

**Open questions**
- What is the problem statement?

**Next steps**
1. Agree on the problem statement.
2. Research the problem, who has it, and existing solutions.
3. Write up the proposed approach and build plan.

## 2026-12-21: Problem statement and plan

- Hackathon: India AI Open, Round 2, FDE Build. Solo. Due 24 Dec 2026.
- Problem: rescue failed cash-on-delivery shipments for Dellivery with a multilingual chat agent and TMS write-back.
- Researched the pilot pack, costs and hosting. Plan is in `docs/plan.md`.
- Blocker: the TMS sandbox hostname does not resolve.

**Approved:** plan and architecture in `docs/plan.md`. Build started.

## 2026-12-21: First full build

**Done**
- TMS client, conversation engine, write queue, eval hooks, ops console, customer chat, tests and eval.
- Discovery note, README, Docker and Render setup, CI.
- Checked the console and chat in a browser at desktop and phone width.

**Not tested yet**
- The hosted TMS sandbox: its hostname still does not resolve.
- The AI fallback with a real key.

**Next**
1. Deploy to Render.
2. Run `eval/sandbox.ts` once the sandbox is back.
3. Run the eval with the AI fallback.

## 2026-12-21: Tested against the organisers' mock TMS, run locally

- All ten check conversations passed with lost write responses switched on.
- The full 2,001-delivery feed synced at the real rate limit, with the app killed twice partway through.
- **Bug found and fixed:** after a crash during a booking, the TMS had one booking but the customer never got the confirmation.
- **Second gap fixed:** a message left unanswered by a restart now goes to the desk.

## 2026-12-21: Deployed on Render's free plan

- Live at https://dellivery-ndr-rescue-tx2y.onrender.com. Health, console page, login checks and the test endpoint's error handling work.
- Not tested live: a full conversation, because the hosted TMS sandbox still does not resolve.
- Known limits of the free plan: it sleeps after 15 minutes and loses its database when it sleeps or restarts.

## 2026-12-21: Demo mode for the free live app

- Decision: free hosting only for the hackathon. Pay for hosting if the project is accepted.
- The live console now starts with 20 made-up customers covering every outcome, using a TMS built into the app.
- The judges' test endpoints are unchanged and still use the hosted sandbox.

## 2026-12-21: New look: a live 3D town

- Compared ten designs (`design/options.html`). Decision: combine Metro map and Parcel town, with more cinematic, realistic animation that stays easy to use.
- The console now sits over a 3D town. Each failure reason is a coloured road and each customer is a house. Windows light up when a visit is booked.
- When a customer rebooks, a van drives out from the depot on its own. **Play the visit** shows it full screen, and Skip or Esc ends it.
- The sky follows the time in India. Add `?hour=12`, `?hour=17.5` or `?hour=21` to the address to choose day, evening or night.
- Checked at 1440, 1100 and 390 px, with reduced motion, and with a live customer reply. It ran at 60 frames a second on Intel UHD graphics.
- No server code changed.

## 2026-12-21: More cinematic town

- Added a **Town tour** button: a flight of about 30 seconds over the town, captioned with the live numbers. Skip or Esc ends it.
- **Play the visit** is now a longer film: aerial opening, the van leaving, the ride, the customer opening the door, waving and taking the parcel in, then a rising last shot.
- Added people, auto-rickshaws, birds, clouds, boats, a chai stall, fairy lights, headlight beams, a moon and stars, plus plants, cooling units and dishes on houses. This is scenery only and stands for no customer.
- The soft glow runs only during films, and turns itself off on slow computers.
- No server code changed.

## 2026-12-21: Final version for submission

- The design is final. The live site runs this version on the free plan.
- Last check: types clean, 41 of 41 tests, 300 of 300 samples, 87 of 87 harder conversations, 0 duplicate writes.
- The live site is healthy and its console data needs a password. No keys or passwords were found in the repo.
- Still open: the hosted sandbox was unreachable again, so the live run against it (`eval/sandbox.ts`) is waiting on the organisers.

## 2026-12-21: The town tour speaks

- **Town tour** now explains the whole project aloud in nine scenes, with subtitles and a mute button. It lasts about a minute and a half. Script: `docs/tour-script.md`.
- Decision: use the browser's free built-in speech. The script holds totals only, and outside demo mode only voices on the computer are used, so no customer data leaves.
- Heard end to end in Chrome on Windows. Other browsers were not tried.

## 2026-12-21: A more natural voice for the tour

- Replaced the browser's robotic voice with nine recorded clips made by Kokoro, a free open speech model run on our own PC. Every browser now plays the same voice, and nothing is sent to a speech service.
- Spoken lines no longer hold numbers. Live numbers are in the titles.
- The tour clock follows real time, so a slow window can't hold it back.
- Only server change: `.mp3` files are served with the right type.

## 26 Dec: the real sandbox is back
- The brief now points to a new sandbox (`d2fx6o52qv8n2b`) and pilot pack v1.1. The 300 sample conversations in v1.1 are byte-for-byte the ones we already score, and the brief and kick-off call are unchanged.
- Made the new sandbox the default address.
- Ran our app against it through the judges' test endpoints, with "write applied, response lost" switched on: 10 standard and 16 harder conversations, 26 of 26 correct, no duplicate writes.
- The one miss before the fix: "pay online" → readback → "no wait" → "ok yes switch to online" asked to confirm a second time. A clear yes to the readback the customer just declined now confirms it; a bare "no" still never books. New test added (44 of 44).

## 26 Dec: judges can open the console without a password
- In demo mode the sign-in screen has an **Open the demo** button. Outside demo mode the password is still required.
- Guests see only the made-up customers. They can't see the judges' test chats or change brand rules, because those rules also steer the test chats.
