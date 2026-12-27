# TMS findings

**The TMS does not protect us from double bookings. Our client has to.** Tested with 360 real requests on the live sandbox.

```mermaid
%%{init: {"themeVariables": {"fontSize": "18px"}, "flowchart": {"nodeSpacing": 18, "rankSpacing": 30, "padding": 9}}}%%
flowchart TB
  k{Same<br/>booking,<br/>sent twice}:::gold
  k -->|same key,<br/>same content| a([One<br/>booking]):::good
  k -->|two keys,<br/>or no key| b([Double<br/>booking]):::warn
  k -->|same key,<br/>new content| c([New wish<br/>is lost]):::warn
  a --> r[So: one new key per decision,<br/>saved before sending,<br/>reused only for retries]:::ink
  b --> r
  c --> r
  classDef ink fill:#0f1b2d,stroke:#788697,color:#ffffff
  classDef gold fill:#f7a823,stroke:#b8740a,color:#0f1b2d
  classDef good fill:#0f6140,stroke:#4cc38a,color:#ffffff
  classDef warn fill:#96380f,stroke:#ff9b70,color:#ffffff
  classDef soft fill:#e3eaf1,stroke:#788697,color:#0f1b2d
```

| Finding | What we do |
|---|---|
| A 200 can be an old answer | Compare shipment and values with what we asked for |
| It accepts slots that have passed, and a re-attempt after a return | Check these rules ourselves |
| An address fix does not book a delivery | Only a re-attempt or a return closes the case |
| After STOP every other write is refused | Remember the opt-out ourselves |
| "Today" is counted in India time. No Sundays, at most 3 days ahead | All dates use Asia/Kolkata |
| Reads fail about 1 time in 9 | Retry reads with a growing pause |

<details>
<summary><b>What this means for our client, in full</b></summary>

Tested against the live sandbox from Sat 26 Dec 2026, 23:40 IST to Sun 27 Dec 2026, 00:01 IST. 360 requests on one key,
never above 24 in a minute. Scripts are in `scripts/probe/`; raw logs stay local. Personal data below is masked.

1. **Create one random idempotency key per customer decision, save it before sending, and reuse it only for retries of that
   decision.** Never build the key from the AWB, the action or the body.
2. **Do not trust a 200 on its own.** A reused key returns an old answer. Compare the AWB and values in the answer with what we
   asked for. If they match, no extra read is needed, which matters because everyone shares 30 requests/min. Read the shipment
   back only when the answer is missing, a 5xx, or does not match.
3. **Enforce the safety rules ourselves.** The TMS allows a re-attempt after RTO, a slot that has passed, repeat bookings,
   and a pincode that does not match the city.
4. **Address and prepaid writes do not close the NDR or book a delivery.** Only a re-attempt or an RTO closes it.
5. **Do every other write before opt-out.** After opt-out all other writes return 409.

</details>

## Details

<details>
<summary><b>Endpoints</b></summary>

| Call | Success |
|---|---|
| `POST /v1/sandbox/tenants {"name"}` | 201 `{"tenant_id":"t9b...","api_key":"<hidden>","ndr_events":2000}` |
| `POST /v1/sandbox/ndr {"reason_code","language","customer_name"}` | 201, NDR event |
| `GET /v1/ndr?status=&page=&per_page=&awb=` | 200 `{"data":[...],"page":1,"per_page":50,"total":2024,"next_page":2}` |
| `GET /v1/shipments/{awb}` | 200, shipment with timeline |
| `POST /v1/shipments/{awb}/reattempt`, `/address`, `/payment-mode`, `/rto`, `/opt-out` | 200, shipment without timeline |
| `GET /v1/pincodes/{pincode}` | 200 `{"pincode":"400021","valid":true,"serviceable":true}` |
| `POST /v1/webhooks {"url"}` | 200 `{"url":"..."}`. Not validated: `{}` and `"not-a-url"` also return 200 |

Response to a write:

```json
{"awb":"DLVS55463283","status":"REATTEMPT_SCHEDULED","next_attempt":{"date":"2026-12-28","slot":"morning"},
 "address":{"line1":"<masked>","city":"Mumbai","pincode":"400xxx"},"payment_mode":"COD","payment_link":null,"opted_out":false}
```

`GET /v1/shipments/{awb}` adds `brand`, `cod_amount` and `timeline`. It has no customer name, phone, language or reason
field, so those must come from `GET /v1/ndr?awb=`.

| Write | Timeline event | Detail |
|---|---|---|
| (failed attempt) | `DELIVERY_FAILED` | reason code |
| reattempt | `REATTEMPT_SCHEDULED` | `2026-12-28 morning` |
| address | `ADDRESS_UPDATED` | `<line1>, <pincode>` |
| payment-mode | `PAYMENT_LINK_SENT` | the payment link |
| rto | `RTO_CONFIRMED` | the reason we sent |
| opt-out | `CUSTOMER_OPTED_OUT` | empty |

</details>

<details>
<summary><b>a. Valid values and errors</b></summary>

`POST /v1/sandbox/ndr` does not validate. It accepted all five reason codes from the pilot pack and also `OTHER`; languages
`en`, `hi`, `ta`, `hinglish`, `te` and `null`; and an empty body, which became CUSTOMER_NOT_REACHABLE with a null language.
The courier remark was "Phone switched off, no answer at door" for **every** reason, so trust `reason_code`, not the remark.

All errors look like `{"error":{"code":"BAD_DATE","message":"..."}}`.

| Status | Codes seen |
|---|---|
| 400 | `BAD_JSON` |
| 401 | `UNAUTHORIZED` (missing or wrong key) |
| 404 | `NOT_FOUND` (unknown shipment or route) |
| 409 | `OPTED_OUT` |
| 422 | `BAD_DATE`, `SUNDAY`, `BAD_SLOT`, `BAD_PINCODE`, `NOT_SERVICEABLE`, `BAD_ADDRESS`, `BAD_MODE` |
| 500 | `INTERNAL`: "Upstream timeout" (random, retry) or "Unexpected error" (always, for `per_page=abc`) |

</details>

<details>
<summary><b>b. Pagination</b></summary>

- Maximum and default `per_page` is **50**. Larger values are silently cut to 50; 0 and negatives become 1.
- A full read took 41 pages: 2,024 rows, 2,024 unique AWBs, **no duplicates**. At 24 requests/min that is about 1 min 45 s.
- `next_page` is null on the last page. A page past the end returns 200 with no rows.
- **List rows have no `status` field**, whatever the filter. Only `?awb=` lookups include it (`open` or `closed`).
- With no `status` filter, only open NDRs were counted. `?awb=` returns closed ones too. An unknown status returns no rows, not an error.
- Rows are not in time order. New NDRs were added at the **end**.
- **Rows can be skipped.** Closing one NDR on page 1 moved the first row of page 2 onto page 1. A reader already past
  page 1 misses it until the next full poll.

</details>

<details>
<summary><b>c. Re-attempt dates</b></summary>

Each case used a fresh shipment. The sandbox had just passed midnight IST while UTC was still Saturday, and the allowed
window moved, so **the TMS uses IST**.

| Case | Sat 26 Dec, 23:40-23:42 IST | Sun 27 Dec, 00:00 IST |
|---|---|---|
| Yesterday | 25 Dec: 422 `BAD_DATE` | 26 Dec: 422 `BAD_DATE` |
| Today | 26 Dec: **200** | 27 Dec: 422 `SUNDAY` |
| +1 | 27 Dec: 422 `SUNDAY` | 28 Dec: 200 |
| +2 | 28 Dec: 200 | 29 Dec: 200 |
| +3 | 29 Dec: 200 | 30 Dec: 200 |
| +4 | 30 Dec: 422 `BAD_DATE` | 31 Dec: 422 `BAD_DATE` |

- `BAD_DATE` gives the window: "date must be between 2026-12-27 and 2026-12-30". A missing or malformed date gives the same error.
- **Slots that have passed are accepted.** At 23:41 on Saturday, "today, morning" and "today, evening" both returned 200.
- `night`, `Morning` (capital M) and a missing slot return 422 `BAD_SLOT`.

</details>

<details>
<summary><b>d. Idempotency: the full key test</b></summary>

| Case | Result |
|---|---|
| Same key, same body | Replayed: 200, one timeline entry |
| Same key, **different body** | 200 with the **old** booking. The new one is silently dropped |
| Two keys, same body | **Duplicated:** two `REATTEMPT_SCHEDULED` entries |
| No key, sent twice | **Duplicated** |
| Same key, **different shipment** | 200 with the **first shipment's** data. Nothing written to the second |
| Same key, different endpoint | 200 with the old answer. Nothing written |
| Key first used on a 422, then a valid body | Works. Failed validations are not stored |
| Book A, then B (new key), then A with A's old key | Response says A, but the shipment **stays on B** |

Keys are shared across the whole account. Replays carry no marker in the body, and we logged no replay header among those checked.

</details>

<details>
<summary><b>e. Confirming a write, and the note of a re-attempt</b></summary>

A write's own answer has the same fields as `GET /v1/shipments/{awb}`, so the same check works on both:

| Write | Landed when |
|---|---|
| reattempt | `status` is `REATTEMPT_SCHEDULED`, and `next_attempt` has our date and slot |
| address | `address` has our line1, landmark and pincode |
| prepaid | `payment_mode` is **`PREPAID_PENDING`** (not `PREPAID`) and `payment_link` is set |
| rto | `status` is `RTO_CONFIRMED` |
| opt-out | `opted_out` is true |

After a lost response: **read first**. If the write is not there, send it again with the **same key**, then check again. Do not use `next_attempt` alone, because it stays filled after an RTO.

### The note of a re-attempt

Checked on 27 Dec 2026 with `scripts/probe/12-note.mjs`:

- `next_attempt` holds only date and slot. The note appears only in the timeline: `2026-12-28 evening: Use the back gate`.
- So a note does not disturb the check above, and the check cannot tell whether a note arrived.
- Same key, same body with a note: replayed, one entry. Hindi text and 300 characters are accepted.
- A second booking of the same slot with another note is a second entry. So we never send a booking only because of a new note.

</details>

<details>
<summary><b>f. What is allowed when</b></summary>

| After | reattempt | address | prepaid | rto | opt-out | NDR status |
|---|---|---|---|---|---|---|
| address | 200 | 200 | not tested | not tested | not tested | **open** |
| prepaid | 200 | not tested | 200, second link event | not tested | not tested | **open** |
| reattempt | 200, replaces the slot | 200, keeps the slot | not tested | 200 | not tested | closed |
| RTO | **200, undoes the RTO** | 200* | 200* | not tested | 200 | closed |
| opt-out | 409 | 409 | 409 | 409 | 200, second event | **open** |

\* Tested after the RTO had already been undone by a re-attempt, not directly after an RTO.

- A re-attempt can follow an address change or a prepaid switch, and both changes are kept.
- `payment-mode` accepts only `prepaid`; `COD` returns 422 `BAD_MODE`. We found no way back to COD.
- Opt-out leaves the NDR open, so polling keeps returning it. We must remember the opt-out ourselves.

</details>

<details>
<summary><b>g. Pincodes</b></summary>

| Pincode | Response |
|---|---|
| Six gold pincodes from the samples (e.g. 400021) | 200, `valid: true, serviceable: true` |
| 999999, 000000, 744101, 194101, 781001, 682001 | 200, `valid: true, serviceable: false` |
| 40002, 4000211 | 200, `valid: false, serviceable: false` |
| abcdef | 404 "No such route" |

Check `serviceable`, not the status code. `valid` only means six digits. The address write also enforces this:
`BAD_PINCODE` for a wrong length and `NOT_SERVICEABLE` for an area not served. It requires `line1`, but not
landmark or city. **Leaving out the landmark clears it to null**; leaving out the city kept Mumbai. It also accepted a Mumbai
pincode with city Chennai.

</details>

<details>
<summary><b>h. Do errors hide a write that landed?</b></summary>

**Not seen here.** All 162 shipment writes were answered: none returned a 5xx or dropped its connection. In the dedicated
test, 90 writes in a row all returned 200 and the timeline held exactly 90 new entries. Random 500s hit only reads:
15 of about 140, or 1 in 9 (NDR lists 9 of 78, shipment reads 5 of 48, pincode checks 1 of 16).

The brief says the hidden TMS does lose responses to writes, so we must simulate that ourselves in tests.

</details>

<details>
<summary><b>Webhook delivery</b></summary>

- `POST /v1/webhooks` with our URL returned 200.
- We created 6 sandbox NDRs in two batches of 3. **6 of 6 webhooks arrived**, each within about a second.
- The query string of the URL is kept: all 6 carried our secret and were accepted with 202. Their body held the AWB in one of the shapes that
  `src/ndr/webhook.ts` accepts; we did not record which one, because we never log payloads.
- The app then read each NDR from the TMS and saved it, after 26 seconds in one batch and 42 in the other. That wait is ours: a full sweep
  had just used up the 15 polling requests a minute, and webhook reads share that limit.
- Six deliveries are too few to say how often webhooks get lost. Polling stays the safety net.

</details>

## Not tested

We never saw a lost answer to a write, and we stayed under the rate limit on purpose.

<details>
<summary><b>The full list</b></summary>

- **429 and Retry-After:** we stayed under the limit on purpose.
- **Webhook retries and signature.** We did not make a delivery fail on purpose, and we did not look at the headers.
- **A lost response to a write**, and whether a key is stored when the write itself returns a 5xx. Neither occurred.
- How long keys are remembered, and how two simultaneous writes behave.
- What happens when the customer pays the link, or after a delivery. The sandbox showed no such event.

</details>
