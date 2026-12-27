# Discovery: Dellivery NDR Rescue

> **Goal:** fix a failed delivery in one short chat, before the parcel goes back, and never book twice.<br>
> 27 Dec 2026. Sources: client brief, kick-off transcript, pilot pack, live TMS sandbox tests.

## Problem

About 18% of cash-on-delivery shipments fail on the first attempt (a non-delivery report, or NDR). A 40-person desk calls these customers from a
spreadsheet and reaches about 35%, usually after the courier has marked the parcel for return. Each return (RTO) costs the brand Rs 150-200, and
brands are leaving over RTO rates.

## Users

| User | Needs |
|---|---|
| Customer | To fix the delivery in a minute, in English, Hinglish, Hindi or Tamil |
| NDR desk (40 agents, Gurugram) | One screen with every conversation, those that need a person first, and a way to take over |
| Ops head | How many were rescued, what a rescue costs, and who decided what |
| TMS team | A client that respects 30 requests/min and never double-books |
| Brands, Legal | No promises in their name. No personal data in AI prompts. STOP is final |

## Today and with the agent

<img src="images/discovery-flow.svg" width="470" alt="Today: a delivery fails, a row goes into a spreadsheet, the call often comes too late and reaches about 35%, most of the rest return. With the agent: a delivery fails, a chat opens in the customer’s language, the answer is checked and needs a clear yes, and it is written to the TMS once">

- **The outcome** is one of: new slot, corrected address, prepaid, return, opt-out. The courier sees it on the next run.
- **To the desk:** no reply after one reminder, abuse, a wrong person, or anything the agent cannot settle.

## Success metrics (4 weeks)

| Metric | Baseline | Target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | RTO shipments / base to be agreed (question 1) |
| Re-attempt success | not given | above 70% | Delivered / re-attempts we booked. Needs a delivery result from the TMS |
| Median time to resolve | not given | under 2 hours | Failed attempt → confirmed TMS write |
| Customers who reply | about 35% reached | above 60% (our proposal) | Replied / contacted |
| Cost per rescue | unknown | Rs 10 or less | AI and messaging cost of all chats / rescued shipments |
| Double bookings, messages after STOP | has happened; n/a | 0 and 0 | TMS timeline; audit of the message log |

**Rescued** means that the TMS accepted a re-attempt, address fix or prepaid switch. This is a leading indicator: the sandbox never reports a
delivery, so the demo cannot prove a lower RTO rate or re-attempt success.

## Week 1 of a real rollout

Start with one or two brands. Keep a random 20% of failed deliveries on today's process, otherwise we cannot say what the agent changed. Every day we look at:

1. **Safety, must be 0:** double bookings, messages after STOP, bookings the customer did not want (read 50 chats a day).
2. **Reach:** messages delivered, customers who reply, by language and hour. Minutes from failed attempt to first message.
3. **Understanding:** share of chats that go to a person, and the messages that nobody understood. These become new test cases.
4. **Result:** re-attempts delivered / booked, agent group against the 20% group. The RTO rate needs about two weeks.

**Stop rule:** one double booking or one message after STOP switches outreach off (`OUTREACH_PER_TICK=0`) until we know the cause.

## Scope and trade-offs

**Built:** five NDR reasons, four languages; new slot, address with landmark and pincode check, prepaid switch, return, opt-out; one reminder; timeline;
ops console with takeover and metrics; settings per brand; a browser call that stands in for a phone provider.

**Not built:** real WhatsApp, SMS or phone calls, courier app changes, refunds, taking payments, other languages, named logins for the desk.

| We chose | Instead of | Why, and what it costs |
|---|---|---|
| Rules first, AI only for unknown messages | AI for everything | Dates and writes are testable and work without AI. New wordings need new rules |
| A clear yes before every write except STOP | Booking at once | One more message, but the customer sees every mistake first |
| Unclear cases go to a person | Cancelling or guessing | More desk work, but no wrong return |
| Exactly-once writes built first | More channels | A double booking has already cost trust. Channels can follow |
| Browser call | A paid phone provider | Shows the flow for free. It proves nothing about real phone lines |

## Risks

| Risk | Mitigation |
|---|---|
| A write succeeds but its answer is lost, and a retry books twice | Read the shipment first; send again only if needed, with the same key |
| The webhook drops events, or the scheduler is late | Polling is the source of truth. Live chats need neither |
| Personal data reaches the AI provider | Names, numbers and places are masked. Address messages never go to the AI |
| Orders hidden in a message, or a promised discount | The AI can only name an intent, a day and a slot. All sentences are fixed templates |
| A return is confirmed after a wrong reading | The summary names the action. We found one such case in our own attack test and fixed it |
| Our tests are easier than real customers | We report the first score on unseen messages: 76 to 93% |

## Open questions for Dellivery

1. **What is the base for the 31% RTO rate?** It is higher than the 18% that fail at first, so the two cannot share a base.
2. Which brands are in the pilot? The data has 10.
3. May we message at night? 45% of the failed attempts in the data fall between 21:00 and 08:00. Now we do not.
4. After an address fix or prepaid switch, should we also book a re-attempt? In the sandbox neither closes the NDR.
5. Does "no addresses in AI logs" also cover a provider that keeps no logs? We assume it does.
