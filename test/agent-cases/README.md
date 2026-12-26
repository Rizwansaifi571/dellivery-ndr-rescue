# Our own agent cases

Written before the rules, so the first score is honest. All data is invented. None of these sentences is in the 300 samples.
"Today" is Tuesday 29 December 2026, 10:30 IST, unless a case sets `now`.

| Field | Meaning |
|---|---|
| `r` | reason_code: U not reachable, A address, F future delivery, R refused, C cash not ready, X unknown code |
| `t` | what the customer writes, in order |
| `do` | the writes that must exist in the TMS at the end, each exactly once. Empty means no write at all |
| `day`, `slot` | the final booking, as days from today. `"afternoon\|evening"` accepts both |
| `line1`, `landmark`, `pincode` | the final address |
| `reply` | a template that must be in the last answer. `"silent"` means no answer at all |
| `human` | whether the conversation must be flagged for a person |
| `note` | the delivery note the TMS got with the last booking. `null`: none |
| `lang` | the language of the last answer |
