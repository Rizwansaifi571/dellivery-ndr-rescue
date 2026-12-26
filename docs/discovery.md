# Discovery: Dellivery NDR Rescue

Draft 1, 26 Dec 2026. Sources: client brief, kick-off transcript, pilot pack, live TMS sandbox tests.

## Problem

About 18% of cash-on-delivery shipments fail on the first attempt (a non-delivery report, or NDR). A 40-person desk
calls these customers from a spreadsheet and reaches about 35%, usually after the courier has marked the parcel for
return. Each return (RTO) costs the brand Rs 150-200 in two-way freight, and brands are leaving over RTO rates.

## Users

| User | Needs |
|---|---|
| Customer | To fix the delivery in a minute, in their own language. North: often Hinglish. UP and Bihar: Hindi script, especially older customers. Tamil Nadu: mostly Tamil |
| NDR desk (40 agents, Gurugram) | One screen with every conversation, the ones needing a person first, and a way to take over |
| Ops head | How many were rescued, and the cost per rescue |
| TMS team | A client that respects 30 requests/min and never double-books |
| Brands | Fewer returns, and no promises made in their name |
| Legal | No phone numbers or addresses in third-party AI logs. STOP is final |

## Today and with the pilot

- **Today:** attempt fails → row in a spreadsheet → an agent calls, often too late → about 35% reached → most of the rest return.
- **Pilot:** attempt fails → we pick up the NDR → chat opens in the customer's language → the agent collects one outcome,
  checks it and confirms it back → outcome written to the TMS once and checked → the courier sees it on the next run.
- **To the desk:** no reply after one reminder, abuse, opt-out, or anything the agent cannot settle.

## Success metrics (4 weeks)

| Metric | Baseline | Target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | RTO shipments / base to be agreed (question 1) |
| Re-attempt success | not given | above 70% | Delivered / re-attempts booked by us. Needs a delivery result from the TMS |
| Median time to resolve | not given | under 2 hours | Failed attempt → confirmed TMS write |
| Time to first contact | not given | within 30 minutes | Failed attempt → first message |
| Customers reached | about 35% | above 60% (our proposal) | Customers who reply / customers contacted |
| Cost per rescued shipment | unknown | Rs 10 or less | AI and messaging cost of all chats / rescued shipments |
| Double-booked re-attempts | has happened | 0 | Shipments with a repeated re-attempt entry in the TMS timeline |
| Messages after STOP | n/a | 0, after one confirmation | Audit of the message log |

**Rescued** means the TMS accepted a re-attempt, address fix or prepaid switch. That is a leading indicator: the sandbox
never reports a delivery, so the pilot demo cannot prove RTO reduction or re-attempt success.

## Scope

**In:** the five NDR reasons; English, Hinglish, Hindi and Tamil; new slot, corrected address with landmark and pincode
check, prepaid switch, confirmed return, opt-out; one reminder; per-shipment timeline; ops console with takeover and
metrics; masking of personal data.

**Out:** real WhatsApp or SMS, courier app changes, refunds, taking payments (the TMS sends the link), delivery
prediction, other languages, and changes to the TMS. Voice calls only if time allows.

## Rules the agent must follow

1. Re-attempts run from today to 3 days ahead (India time), never on Sunday, in a morning, afternoon or evening slot.
2. Never offer a slot that has already passed. The TMS accepts one, so we must check.
3. Confirm with the customer before every write, except STOP, which takes effect at once.
4. Check the pincode before writing an address. Collect house number, landmark and pincode.
5. Never promise a refund, a discount or free delivery.
6. "I never ordered this": confirm once, then mark RTO. Do not argue.
7. Abuse: close politely, offer a contact in ops, write nothing.
8. No reply: one reminder, then the desk.

## Risks

| Risk | Mitigation |
|---|---|
| A write succeeds but its response is lost, and a retry books twice | If the answer is missing or wrong, read the shipment first; send again only if needed, with the same key |
| The webhook drops events | Poll as the source of truth; the webhook only makes it faster |
| Backlogs strain 30 requests/min and the 30-minute target | One shared rate limiter, with live conversations ahead of polling |
| Personal data reaches the AI provider | Mask phones, names and addresses before each call; extract the address in our own code |
| The AI promises a discount or follows instructions hidden in a message | AI only interprets and words replies. Code decides actions, and checks each reply before sending |
| "kal" or "parso" lands on a Sunday | Code works out the date, then the agent offers the nearest valid day |
| Samples are clean and repetitive, so scores look better than reality | Add our own cases: change of mind, language switch, wrong person, injection |

## Open questions for Dellivery

1. **What is the base for the 31% RTO rate?** It exceeds the 18% first-attempt failure rate, so the two cannot share a
   base unless pilot brands are far worse than average.
2. Which brands are in the pilot? The data has 10.
3. May we message at night? In the sample data 45% of failed attempts fall between 21:00 and 08:00.
4. How long should we wait before the one reminder? We assume 30 minutes for now.
5. After an address fix or prepaid switch, should we also book a re-attempt? In the sandbox neither closes the NDR nor books one.
6. Does "no addresses in third-party AI logs" also rule out sending them to an AI provider that keeps no logs? We assume it does.
