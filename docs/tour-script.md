# Town tour script

Click **Town tour** in the console and the browser reads this aloud, with subtitles. It lasts about a minute and a half. **Turn voice off** mutes it, and **Skip** or **Esc** ends it.

The numbers below are the demo's starting totals. The tour always says the live ones.

| # | Starts about | On screen | Title | Voice |
|---|---|---|---|---|
| 1 | 0:00 | Rise from street level to the whole town | **20 failed deliveries. One town.** | Welcome to the NDR desk. In this town, 20 deliveries failed. Every house is one customer still waiting to be helped, or already sorted. |
| 2 | 0:11 | Sweep over all five coloured roads | **Every road is a reason** | Each coloured road is a reason the parcel did not arrive. Customer not reachable, a wrong address, cash not ready, a later day, or refused. |
| 3 | 0:22 | Low flight along the busiest road | **The busiest road** | The busiest road right now: customer not reachable, with 7 customers. |
| 4 | 0:27 | Glide past the depot | **The agent starts the chat** | The agent reads each failed delivery from the delivery system, and starts a chat in the customer's language: English, Hinglish, Hindi or Tamil. |
| 5 | 0:37 | Circle a house that is waiting | **Customers reply in their own words** | The customer can pick a new day, correct the address, pay online, or send the parcel back. The agent always confirms before it saves. |
| 6 | 0:48 | Circle a house with its lights on | **Lights on: the visit is booked** | Once the customer says yes, the new visit is booked, and the lights come on. If the network fails, it tries again, without booking twice. |
| 7 | 0:59 | Circle a house that needs the desk | **3 need a person** | Some cases need a person. 3 customers are waiting for the desk right now. Staff can take over any chat with one click. |
| 8 | 1:09 | The chai stall by the lake | **Safe by design** | Private details are hidden before any AI sees a message. The agent never promises a refund. And if a customer says stop, the messages stop. |
| 9 | 1:20 | Pull back up over the town | **7 of 20 rescued so far** | So far, 7 of 20 deliveries are rescued, at an estimated 99 paise each. One short chat, and the parcel gets another chance to reach home. |

## How the voice works

- It uses the browser's built-in speech, so it is free and needs no key or audio file. The voice differs between browsers. Chrome uses Google UK English Female unless it finds an Indian English voice.
- Chrome's Google voices are made online. The script holds totals only, never a customer's name, phone or address. Outside demo mode only voices on the computer itself are used.
- The camera waits for each sentence. With no voice, the subtitles play at reading speed.
- The words are in [`web/src/town/script.ts`](../web/src/town/script.ts).

## Record it as a video on Windows

1. Open the console in Chrome and press F11 for full screen.
2. Press Win + Alt + R to start recording with Game Bar, then click **Town tour**.
3. Press Win + Alt + R again at the end. The file is in Videos\Captures. Check that it has sound.
