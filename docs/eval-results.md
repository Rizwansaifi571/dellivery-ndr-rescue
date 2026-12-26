# Eval results

Run on 27 Dec 2026 with `npm run eval`: the real conversation service, a fake TMS, a fixed "today" (Tuesday 29 Dec 2026, 10:30 IST) and
**no LLM**. A conversation passes only if every check passes: exact writes, date, slot, line1, landmark, pincode, language, and
the expected behaviour (one opt-out message, one reminder, hand-over, refusal).

## First score and final score

"First" is the score before we changed any rule because of that set.

| Set | Size | First | Final |
|---|---|---|---|
| 300 sample conversations from the pilot pack | 300 | 262 (87.3%) | 300 (100%) |
| Our own cases, written before any rule existed | 151 | 148 (98.0%) | 151 (100%) |
| Second set, written after tuning on the two above | 70 | 65 (92.9%) | 70 (100%) |
| Third set, long and chatty messages | 26 | 22 (84.6%) | 26 (100%) |
| Samples with lost answers and 500s (75 with a write) | 75 | 70 (93.3%) | 75 (100%) |

**Read the final column with care.** The rules were tuned on these sets, so 100% only shows that nothing broke. The honest estimate for
new customers is the first score on unseen messages: **85 to 93%**. The same person wrote the rules and our own cases, which also makes
those cases easier than real customers.

## The 300 samples in detail

| Outcome | Size | First | Final |
|---|---|---|---|
| reattempt | 97 | 97 | 97 |
| address_update | 55 | 45 | 55 |
| prepaid | 31 | 31 | 31 |
| rto | 26 | 26 | 26 |
| no_reply | 21 | 21 | 21 |
| close_politely | 20 | 12 | 20 |
| redirect | 18 | 0 | 18 |
| no_promise | 17 | 17 | 17 |
| opt_out | 15 | 13 | 15 |

| Language | Size | First | Final |
|---|---|---|---|
| en | 94 | 78 | 94 |
| hinglish | 88 | 82 | 88 |
| hi | 69 | 59 | 69 |
| ta | 49 | 43 | 49 |

## What was wrong the first time

- **redirect (18):** no wrong write, but the answer was "I did not understand" or a question about "today", because "who won today?" names a day.
- **address_update (10):** "House no is missing" was saved as part of the street. The customer would have seen it in the summary.
- **close_politely (8):** Hindi and Tamil insults with "do not bother me". **Five of them were taken as an opt-out: an unwanted write.** Such
  phrases now end the chat politely and call a person.
- **opt_out (2):** the check was wrong, not the agent. "STOP" alone shows no language, so the language is no longer compared there.

In the second and third set, no failure caused a wrong booking or return. Three were questions asked once too often, five put stray words
into the address (our test customer said yes to the summary, so they were saved), and one took "the house number is wrong" for a wrong phone number.

## No double booking

The 75 conversations with a write are repeated with a lost answer, a lost answer plus a forgotten key, a 500 before and after the write,
and a 500 followed by a lost answer. In every case the TMS timeline has each write exactly once.
