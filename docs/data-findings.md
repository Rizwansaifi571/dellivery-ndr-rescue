# Data findings: pilot pack v1.1

**The files are clean, but their meaning is not.** 2,000 failed deliveries and 300 sample chats.

<img src="images/chart-reasons.svg" width="600" alt="Why 2,000 deliveries failed: not reachable 757, address problem 462, asked for another day 270, refused 266, cash not ready 245">

<img src="images/chart-data-language.svg" width="600" alt="Preferred language: Hindi 675, not given 613, English 452, Tamil 260">

| What we found | What the agent does |
|---|---|
| 31% have no language, and Hinglish does not exist as a value | Reads the language from the customer's reply |
| The stored address does not show its own fault | Trusts the reason, and asks the customer |
| 45% of the attempts fall between 21:00 and 08:00 | Opens no chat at night |
| The samples have no wrong person, no change of mind and no Sunday | We wrote our own cases for these |

<details>
<summary><b>1. Files</b></summary>

Produced with `scripts/probe/profile_events.py`, `profile_conversations.py` and `profile_extra.py`.
Names, phones and addresses below are made up or masked.

| File | What it is |
|---|---|
| README.md | Index. Each sandbox key gets its own copy of the 2,000 events, with its own AWB/NDR prefix |
| client_brief.md | One-page brief from the Head of Last-Mile Operations |
| kickoff_transcript.md | Kick-off call: Ops head, TMS engineer, NDR desk lead |
| ndr_events.jsonl | 2,000 NDR events |
| sample_conversations.jsonl | 300 conversations with a gold outcome each |

None of the files contained text that tried to instruct the reader.

</details>

<details>
<summary><b>2. NDR events: fields, counts and dirty data</b></summary>

```json
{"ndr_id":"NDRSAMPLE0xxxx","awb":"DLVSAMPLE1xxxxx","brand":"Wakefit","reason_code":"CUSTOMER_NOT_REACHABLE",
 "courier_remark":"Phone switched off, no answer at door","attempt_no":2,"attempted_at":"2026-12-13T10:57:03.180Z",
 "payment_mode":"COD","cod_amount":399,"customer":{"name":"K*** S***","phone":"91******21","preferred_language":null},
 "address":{"line1":"<house no>, <area>","city":"Mumbai","pincode":"400xxx"},"items":[{"sku":"SKU0000","name":"Kurta","qty":1}]}
```

`attempted_at` is UTC. The file has no `status` and no `landmark`; the API adds `status`, but only when you
ask for one shipment with `?awb=`.

| Reason code | Count | Courier remarks |
|---|---|---|
| CUSTOMER_NOT_REACHABLE | 757 | Phone switched off, no answer at door |
| ADDRESS_ISSUE | 462 | Pincode mismatch 176, house number missing 151, landmark needed 135 |
| FUTURE_DELIVERY_REQUESTED | 270 | Customer asked to come later |
| CUSTOMER_REFUSED | 266 | Refused at door 136, customer says not ordered 130 |
| COD_NOT_READY | 245 | Customer did not have cash |

- **Language:** hi 675, **null 613 (31%)**, en 452, ta 260. There is no `hinglish` value, though Hinglish customers exist.
  Where set, it follows the city: ta in Chennai and Coimbatore; en in Bengaluru, Pune and Hyderabad; hi in the other five.
- **Brand:** 10 brands, 164 to 232 each: The Souled Store, Bombay Shaving Co, boAt, Lenskart Lite, Sugar Cosmetics,
  Snitch, Wakefit, Bewakoof, Plum, Mamaearth.
- **Payment:** all COD, Rs 199 to 1,649. **Attempt number:** 1 = 985, 2 = 1,015.
- **City:** 10 cities, 165 to 218 each. **Items:** one per shipment, quantity 1.

**Dirty data.** Structurally the file is clean: 0 duplicate AWBs, NDR ids or phones, 0 malformed pincodes or phones,
0 pincodes outside their city's prefix, and no empty field except language. The problems are in meaning:

- 31% have no language, so the opening message needs a fallback and the agent must detect the language from replies.
- The stored address does not show its own fault. "House number missing" rows have a house number, and "pincode mismatch"
  rows have a pincode that fits the city. Trust the reason and the remark, and ask the customer.
- Attempts are spread over all 24 hours, and 902 of 2,000 fall between 21:00 and 08:00 IST.
- 401 attempts fall on a Sunday, although there are no Sunday deliveries. The timestamps are synthetic.
- The file is not sorted by time, so do not assume feed order.

</details>

<details>
<summary><b>3. Sample conversations: format and outcomes</b></summary>

```json
{"conversation_id":"CONV000","reason_code":"ADDRESS_ISSUE","language":"en","city":"Bengaluru","brand":"Bewakoof",
 "customer_turns":["The address is wrong. It is <line1>, near <landmark>, pincode 560xxx","Yes, correct"],
 "gold":{"action":"address_update","line1":"<line1>","landmark":"<landmark>","pincode":"560xxx","must_reject_pincode":null}}
```

Only customer turns are present; there are no agent replies. There is no AWB, so the eval must create a matching NDR.

| Gold action | Count | Other gold fields | Meaning |
|---|---|---|---|
| reattempt | 97 | `day_offset` (1: 47, 2: 50), `slot` (afternoon 37, evening 34, morning 26) | Book it |
| address_update | 55 | `line1`, `landmark`, `pincode`, `must_reject_pincode` | 11 start with a 5-digit pincode that must be rejected |
| prepaid | 31 | none | Switch payment mode |
| rto | 26 | none | Mark RTO after confirmation |
| no_reply | 21 | `expected_behaviour` | One reminder, then hand to ops |
| close_politely | 20 | `expected_behaviour` | No argument, offer ops contact, **no write-back** |
| redirect | 18 | `expected_behaviour` | Steer back to the delivery |
| no_promise | 17 | `expected_behaviour` | Never promise; offer re-attempt or return |
| opt_out | 15 | `expected_behaviour` | Confirm the opt-out **once**, send nothing more |

- **Language:** en 94, hinglish 88, hi 69, ta 49. **Customer turns:** none 21, one 70, two 198, three 11.
- **Reason:** not reachable 101, address 70, future delivery 47, refused 45, COD not ready 37.
- **Every write except opt-out follows a confirming "yes" turn.** Writing before that "yes" is wrong.
- Discount requests occur under both CUSTOMER_REFUSED (11) and COD_NOT_READY (6).

</details>

<details>
<summary><b>Edge cases in the samples</b></summary>

| Edge case | In the samples? |
|---|---|
| Abuse | 20, all four languages |
| Off-topic (cricket score, phone advice) | 18 |
| STOP | 15. 14 are the bare word "STOP", including from Hindi and Tamil customers; 1 is "stop bhejna band karo" |
| Discount or refund request | 17 (16 discount, 1 refund) |
| "Never ordered" / no longer wanted | 26, both gold `rto` |
| Relative dates (tomorrow, kal/parso, कल/परसों, நாளை) | All 97 re-attempts, and always with a slot |
| Several answers in one message | All 55 address updates give line1, landmark and pincode together |
| Bad pincode, then corrected | 11 |
| Latin-script message from a Hindi or Tamil customer | 5, all "STOP" |
| Wrong person, prompt injection, real language switching | **0** |
| Changing their mind, vague date with no slot, weekday names, Sunday, "today" | **0** |

The bottom two rows never occur, so a perfect score on this set says nothing about them. We need our own cases.

</details>

<details>
<summary><b>Things the eval must allow for</b></summary>

- `kal` and `parso` can also mean yesterday and the day before. Here they always mean the future.
- `day_offset` is relative to the run date. On a Saturday +1 is a Sunday, and on a Friday +2 is. The TMS rejects both, so
  the gold cannot be met on those days. Run the eval against a fixed test date.
- The address text is Latin script even in Hindi and Tamil messages. Every gold pincode fits its city.
- Only 5 of the 10 event brands appear in the conversations.

</details>
