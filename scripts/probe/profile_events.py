"""Profile data/raw/ndr_events.jsonl. Prints counts only, never names, phones or addresses."""
import json, re, sys
from collections import Counter, defaultdict
rows = [json.loads(l) for l in open(sys.argv[1], encoding="utf-8") if l.strip()]
print("rows", len(rows))
def walk(o, p=""):
    if isinstance(o, dict):
        for k, v in o.items(): yield from walk(v, f"{p}.{k}" if p else k)
    elif isinstance(o, list):
        yield p + "[]len", len(o)
        for v in o: yield from walk(v, p + "[]")
    else: yield p, o
types = defaultdict(Counter); empty = Counter()
for r in rows:
    for p, v in walk(r):
        types[p][type(v).__name__] += 1
        if v is None or (isinstance(v, str) and not v.strip()): empty[p] += 1
for p, c in types.items(): print(" ", p, dict(c), "empty/null:", empty[p])
def show(name, f): print(f"\n{name}:", dict(Counter(map(f, rows)).most_common()))
show("reason_code", lambda r: r["reason_code"]); show("courier_remark", lambda r: r["courier_remark"])
show("language", lambda r: r["customer"].get("preferred_language")); show("brand", lambda r: r["brand"])
show("payment", lambda r: r["payment_mode"]); show("attempt", lambda r: r["attempt_no"]); show("city", lambda r: r["address"].get("city"))
show("status field", lambda r: r.get("status", "<absent>")); show("day", lambda r: r["attempted_at"][:10]); show("item", lambda r: r["items"][0]["name"])
show("cod_amount", lambda r: r.get("cod_amount"))
show("payment x zero amount", lambda r: (r["payment_mode"], (r.get("cod_amount") or 0) > 0))
cross = defaultdict(Counter)
for r in rows: cross[r["reason_code"]][r["courier_remark"]] += 1
print("\nreason x remark"); [print(" ", k, dict(v)) for k, v in cross.items()]
cl = defaultdict(Counter)
for r in rows: cl[r["address"].get("city")][str(r["customer"].get("preferred_language"))] += 1
print("\ncity x language"); [print(" ", k, dict(v)) for k, v in cl.items()]
for f in ("awb", "ndr_id"):
    c = Counter(r[f] for r in rows); d = {k: v for k, v in c.items() if v > 1}
    print(f"\nduplicate {f}: {len(d)} values, {sum(d.values())} rows", list(d.items())[:5])
by = defaultdict(list)
for r in rows: by[r["awb"]].append(r)
diff = Counter()
for g in by.values():
    if len(g) > 1:
        for k in g[0]:
            if any(x[k] != g[0][k] for x in g): diff[k] += 1
print("fields that differ within duplicate AWBs", dict(diff))
def pin(r): return str(r["address"].get("pincode") or "")
bad = [r for r in rows if not re.fullmatch(r"[1-9]\d{5}", pin(r))]
print("\nbad pincodes", len(bad), Counter(re.sub(r"\d", "9", pin(r)) for r in bad))
pre = defaultdict(Counter)
for r in rows: pre[r["address"].get("city")][pin(r)[:3]] += 1
print("city x pincode prefix"); [print(" ", k, dict(v)) for k, v in pre.items()]
ph = [str(r["customer"].get("phone") or "") for r in rows]
print("\nphone shapes", Counter(re.sub(r"\d", "9", p) for p in ph)); print("not valid Indian mobile", sum(not re.fullmatch(r"[6-9]\d{9}", p) for p in ph))
pc = Counter(ph); print("phones on several shipments", sum(v > 1 for v in pc.values()), "rows", sum(v for v in pc.values() if v > 1), "max", max(pc.values()))
print("line1 without a house number", sum(not re.search(r"\d", r["address"].get("line1") or "") for r in rows), "| length", min(len(r["address"]["line1"] or "") for r in rows), max(len(r["address"]["line1"] or "") for r in rows))
print("non-ascii rows", sum(not json.dumps(r, ensure_ascii=False).isascii() for r in rows))
sus = [r for r in rows if re.search(r"ignore|instruction|system|prompt|<|http|refund", json.dumps(r), re.I)]
print("suspicious text rows", len(sus)); print("time range", min(r["attempted_at"] for r in rows), max(r["attempted_at"] for r in rows))
print("qty", Counter(i["qty"] for r in rows for i in r["items"])); print("key sets", Counter(tuple(r) for r in rows))
