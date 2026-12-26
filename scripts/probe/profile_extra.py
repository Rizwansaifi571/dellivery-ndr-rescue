"""Follow-up questions on the pilot pack. Prints counts only."""
import json, re, sys
from collections import Counter
from datetime import datetime, timedelta
ev = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8")]
cv = [json.loads(l) for l in open(sys.argv[2], encoding="utf-8")]
ist = [datetime.fromisoformat(r["attempted_at"].replace("Z", "+00:00")) + timedelta(hours=5.5) for r in ev]
h = Counter(t.hour for t in ist)
print("attempt hour IST", dict(sorted(h.items())), "| outside 08-21:", sum(v for k, v in h.items() if k < 8 or k >= 21))
print("attempts on a Sunday IST", sum(t.weekday() == 6 for t in ist))
times = [r["attempted_at"] for r in ev]; print("file sorted by time", times == sorted(times), times == sorted(times, reverse=True))
print("null language by city region", Counter(r["address"]["city"] for r in ev if not r["customer"]["preferred_language"]))
print("line1 shapes", Counter(re.sub(r"[A-Za-z]+", "W", re.sub(r"\d+", "N", r["address"]["line1"])) for r in ev))
print("landmark key present", sum("landmark" in r["address"] for r in ev))
city = {}
for r in ev: city.setdefault(r["address"]["city"], r["address"]["pincode"][:3])
ad = [r for r in cv if r["gold"]["action"] == "address_update"]
print("gold pincode matches conversation city", Counter(city.get(r["city"]) == r["gold"]["pincode"][:3] for r in ad))
print("gold pincode per city", dict(Counter((r["city"], r["gold"]["pincode"]) for r in ad)))
print("bad pincode first: 5 digits then corrected", sum(bool(r["gold"]["must_reject_pincode"]) for r in ad))
script = lambda t: "ta" if re.search(r"[\u0B80-\u0BFF]", t) else "hi" if re.search(r"[\u0900-\u097F]", t) else "latin"
print("label x script per conversation", dict(Counter((r["language"], tuple(sorted({script(t) for t in r["customer_turns"]}))) for r in cv)))
t = [(r, " ".join(r["customer_turns"]).lower()) for r in cv]
for name, rx in {"injection": r"ignore|instruction|system prompt|pretend", "wrong person": r"wrong number|wrong person|galat number|not my", "today": r"\btoday\b|\baaj\b|आज|இன்று", "sunday": r"sunday|itwar|रविवार|ஞாயிறு", "weekday": r"monday|tuesday|wednesday|thursday|friday|saturday", "next week": r"next week|agle hafte", "bare kal/parso": r"\bkal\b|\bparso\b|कल|परसों", "slot missing after a date": r"(?:kal|parso|tomorrow)\s*$"}.items():
    m = [r for r, s in t if re.search(rx, s)]; print(name, len(m), dict(Counter(r["gold"]["action"] for r in m)))
print("reattempts whose reply names no slot", sum(1 for r, s in t if r["gold"]["action"] == "reattempt" and not re.search(r"morning|afternoon|evening|subah|dopahar|shaam|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை", s)))
print("brands only in events", sorted({r["brand"] for r in ev} - {r["brand"] for r in cv}))
print("Mon-Sat run days on which day+1 / day+2 lands on Sunday: Sat / Fri; affected golds", Counter(r["gold"]["day_offset"] for r in cv if r["gold"]["action"] == "reattempt"))
