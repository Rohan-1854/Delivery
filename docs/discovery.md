# Discovery note: NDR rescue pilot

Sources: the client brief, the kick-off call, and the 2,000 sample NDR events.

## The problem
About 18% of cash-on-delivery shipments fail on the first attempt. A 40-person desk calls those customers from a spreadsheet and reaches about 35% of them, usually after the courier has marked the parcel for return. Each return costs the brand ₹150 to ₹200 in freight, and brands are leaving over it.

The main problem is speed and reach. Most failures have a simple fix, but nobody asks the customer in time.

| Why it failed | Share of 2,000 events | What usually fixes it |
|---|---|---|
| Customer not reachable | 38% | A slot the customer picks |
| Address issue | 23% | House number, landmark, valid pincode |
| Asked for later | 14% | A dated slot |
| Customer refused | 13% | Confirm the return quickly, or book again |
| Cash not ready | 12% | Switch to prepaid, or a slot |

## Users
- **Customer:** replies in English, Hinglish, Hindi script or Tamil. May be angry, or may never have ordered.
- **Desk agent (Fatima's team):** needs to see which chats need a person, and take over without losing context.
- **Ops head (Ritu):** needs rescue numbers and the cost per rescued shipment.
- **TMS engineer (Karan):** needs us to stay under 30 calls a minute and never write twice.
- **Courier and brand:** never open our app. The courier acts on what we write to the TMS. The brand pays for returns and for any promise we make.

## Process today, and in the pilot
| Step | Today | Pilot |
|---|---|---|
| Failure is noticed | Spreadsheet | TMS feed polled every minute; webhook as a shortcut |
| First contact | Phone call, often after the return is marked | Chat message in the customer's language, target under 30 minutes |
| No answer | Call again, or give up | One reminder, then the desk |
| Outcome is recorded | By hand | Customer confirms, then it is written to the TMS once |
| Exceptions | Mixed in with everything else | Separate "Needs desk" list with the reason |

## Success metrics
| Metric | Today | Four-week target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | Below 24% | Returned ÷ shipped, from the TMS, against similar brands not in the pilot |
| Re-attempt success | Not given | Above 70% | Delivered ÷ re-attempts booked, from the TMS |
| Median time to resolve | Not given | Under 2 hours | First message to confirmed TMS write |
| Reached within 30 minutes | Not given | Every customer who can be messaged | Failed attempt to first message |
| Cost per rescued shipment | Not given | Under ₹10 | AI plus messaging cost ÷ rescued shipments |
| Double bookings, messages after STOP | At least one known double booking | 0 | TMS audit and message log |

**"Rescued" in the console** means the customer confirmed a fix and the TMS accepted it. It does not mean delivered. Delivery results must come from the TMS before we claim any drop in RTO.

## In scope
- All five failure reasons, in four languages, through a WhatsApp-style web chat.
- Four outcomes the TMS supports: new slot, corrected address, prepaid, return. Plus opt-out.
- One reminder, then handover. Handover also when the customer asks for a person or wants to change a booking.
- Desk console: live list, filters, chat, takeover, timeline, metrics and brand rules.

## Out of scope for the pilot
- **Real WhatsApp and voice calls.** WhatsApp needs business verification and approved templates, which would use up the placement.
- **Changing a booking automatically.** A second booking is what got couriers penalised, so a person handles it.
- **Discounts, refunds, or disputes about the product.** Nobody may promise these.
- **Predicting which orders will fail.** Useful later, but it does not fix today's failures.

## Risks
| Risk | What we do |
|---|---|
| The TMS saves a write but the reply is lost, so a retry books twice | Save the write and its key before sending; every retry uses the same key; the database allows one live booking per NDR |
| The agent misreads a date or address | Read it back and write only after a clear yes |
| The AI promises money | The AI only labels messages. Every reply is a reviewed template |
| Personal data reaches an AI provider | Names, phones and addresses are masked. Messages that may hold an address are never sent |
| Messages after STOP | STOP is handled before anything else, cancels unsent writes and silences the chat |
| The TMS is down or slow | Writes wait in a queue on disk and survive restarts; the console shows how many are waiting |
| Customers do not trust a link from an unknown sender | Name the brand and item first. Track reply rate from day one |

## Questions for Dellivery
1. What hours do the three slots cover? We assumed they end at 12:00, 16:00 and 20:00, and stop offering a slot once it has ended.
2. Does STOP cover one shipment or every shipment for that phone number? We assume every one.
3. Which hours may we message customers? The pilot has no quiet hours yet.
4. Who approves the Hindi and Tamil wording before real customers see it?
