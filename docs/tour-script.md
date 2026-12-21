# Town tour script

Click **Town tour** in the console. A recorded voice explains the project in about a minute and a half, with subtitles. **Turn voice off** mutes it, and **Skip** or **Esc** ends it.

Titles show the live numbers. The ones below are the demo's starting totals.

| # | On screen | Title | Voice |
|---|---|---|---|
| 1 | Rise from street level to the whole town | **20 failed deliveries. One town.** | Welcome to the NDR desk. Every house in this town is a customer whose delivery failed. Some are still waiting. Others are already sorted. |
| 2 | Sweep over all five coloured roads | **Every road is a reason** | Each coloured road is a reason the parcel did not arrive. Customer not reachable, a wrong address, cash not ready, a later day, or refused. |
| 3 | Low flight along the busiest road | **Not reachable: 7 customers** | This is the busiest road right now. One look shows the team what is going wrong most. |
| 4 | Glide past the depot | **The agent starts the chat** | The agent reads each failed delivery from the delivery system, and starts a chat in the customer's language: English, Hinglish, Hindi, or Tamil. |
| 5 | Circle a house that is waiting | **Customers reply in their own words** | Customers answer in their own words. They can pick a new day, correct the address, pay online, or send the parcel back. The agent always confirms before it saves. |
| 6 | Circle a house with its lights on | **Lights on: the visit is booked** | Once the customer says yes, the new visit is booked, and the lights come on. If the network fails, it tries again, without booking twice. |
| 7 | Circle a house that needs the desk | **3 customers need a person** | Some cases need a person. They come straight to the desk, and staff can take over any chat with one click. |
| 8 | The chai stall by the lake | **Safe by design** | Private details are hidden before any AI sees a message. The agent never promises a refund. And if a customer says stop, the messages stop. |
| 9 | Pull back up over the town | **7 of 20 rescued so far, about ₹0.99 each** | That is how a failed delivery gets rescued. One short chat, and the parcel gets another chance to reach home. |

## How the voice works

- It was recorded once with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open speech model (Apache 2.0) that ran on our own computer. It is a computer voice, not a person. Nothing is sent anywhere when the tour plays.
- The nine clips total about 0.8 MB and load only when a tour starts. The camera waits for each one to finish. If sound can't play, the subtitles run at reading speed.
- Spoken lines hold no numbers, so the recording never goes out of date.
- To change a line, edit [`web/src/town/script.ts`](../web/src/town/script.ts) and run [`scripts/record-tour.mjs`](../scripts/record-tour.mjs). A test fails if the recording and the script differ.

## Record it as a video on Windows

1. Open the console in Chrome and press F11 for full screen.
2. Press Win + Alt + R to start recording with Game Bar, then click **Town tour**.
3. Press Win + Alt + R again at the end. The file is in Videos\Captures. Check that it has sound.
