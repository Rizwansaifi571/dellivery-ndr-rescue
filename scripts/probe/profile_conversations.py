"""Profile sample_conversations.jsonl. Prints counts and, for review, distinct masked turn templates."""
import json, re, sys
from collections import Counter, defaultdict
rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]
def show(n, f): print(f"\n{n}:", dict(Counter(map(f, rows)).most_common()))
print("rows", len(rows), "dup ids", len(rows) - len({r["conversation_id"] for r in rows}))
print("key sets", Counter(tuple(r) for r in rows))
show("language", lambda r: r["language"]); show("reason", lambda r: r["reason_code"]); show("action", lambda r: r["gold"]["action"])
show("turns", lambda r: len(r["customer_turns"])); show("brand", lambda r: r["brand"]); show("city", lambda r: r["city"])
show("language x action", lambda r: (r["language"], r["gold"]["action"])); show("reason x action", lambda r: (r["reason_code"], r["gold"]["action"]))
show("gold keys", lambda r: (r["gold"]["action"], tuple(k for k in r["gold"] if k != "action")))
for k in ("day_offset", "slot", "landmark", "line1", "pincode", "must_reject_pincode", "expected_behaviour"):
    c = Counter(str(r["gold"][k]) for r in rows if k in r["gold"]); print(f"\ngold.{k}:", dict(c.most_common(30)))
print("\ncity x language", dict(Counter((r["city"], r["language"]) for r in rows)))
g = defaultdict(list)
for r in rows: g[(r["gold"]["action"], r["language"])].append(r)
print("\nDISTINCT TURN SEQUENCES (digits masked)")
for k, rs in sorted(g.items()):
    c = Counter(tuple(re.sub(r"\d{5,}", "######", t) for t in r["customer_turns"]) + (str({a: b for a, b in r["gold"].items() if a in ("day_offset", "slot")}) if k[0] == "reattempt" else "",) for r in rs)
    print("##", k, len(rs)); [print("  ", n, list(s)) for s, n in c.most_common()]
