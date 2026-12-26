#!/usr/bin/env python3
"""Prepare excerpts for annotation and check the annotations that come back.

    python annotations/tools.py batches DIR [--pilot]
    python annotations/tools.py merge DIR --model NAME
    python annotations/tools.py report IDS_FILE
    python annotations/tools.py review-batches DIR
    python annotations/tools.py apply-review DIR
"""
import argparse
import datetime
import json
import sys
import unicodedata
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "site"))
import build  # noqa: E402

MACHINE = ROOT / "annotations" / "machine.jsonl"
SIZE = 100

PARTICIPANT = {
    "kind": {"person", "animal", "deity", "unknown"},
    "sex": {"male", "female", "unknown"},
    "age": {"puer", "iuvenis", "adultus", "senex", "unknown"},
    "role": {"agent", "recipient", "both", "unclear", "none"},
    "status": {"free", "slave", "sex_worker", "spouse", "unknown"},
}
SINGLE = {
    "setting": {"marriage", "adultery", "prostitution", "medicine", "religion", "other", "unknown"},
    "tone": {"invective", "humour", "erotic", "medical", "technical", "moralising", "narrative"},
    "consent": {"mutual", "coerced", "violent", "undeterminable", "not_applicable"},
    "confidence": {"high", "low"},
}
ACTS = {"oral", "vaginal", "anal", "manual", "excitement", "unspecified", "other", "no_act",
        "castration", "cross_dressing"}


def marked_text(excerpt):
    return "".join(
        w["space"] + (f"*{w['form']}*" if w["analysed"] else w["form"])
        for w in build.display_tokens(excerpt["tokens"]))


def block(e):
    cited = f"Adams p.{e['adamsPage']}" if e["adamsPage"] else \
        f"cited for: {', '.join(e['term'])}"  # only Montero Cartelle cites it
    return (f"### {e['id']} | {e['author']} | {e['title']} {e['ref']} | {cited}"
            f" | tags: {' '.join(e['tags'])}\n{marked_text(e)}\n")


def pilot_ids(excerpts, size=SIZE):
    """Spread evenly over the order of Adams' pages, hence over his chapters."""
    return [excerpts[i * len(excerpts) // size]["id"] for i in range(min(size, len(excerpts)))]


def write_batches(out, excerpts, pilot):
    out.mkdir(parents=True, exist_ok=True)
    first = set(pilot_ids(excerpts))
    chosen = [e for e in excerpts if (e["id"] in first) == pilot]
    count = max(1, round(len(chosen) / SIZE))
    for n in range(count):
        chunk = chosen[n * len(chosen) // count:(n + 1) * len(chosen) // count]
        name = "pilot" if pilot else f"{n + 1:02d}"
        (out / f"in-{name}.txt").write_text("\n".join(map(block, chunk)), encoding="utf-8")
    print(f"{len(chosen)} excerpts in {count} batch(es) -> {out}")


def fold(text):
    text = unicodedata.normalize("NFD", text).lower().replace("v", "u").replace("j", "i")
    return re.findall(r"[^\W_]+", "".join(c for c in text if not unicodedata.combining(c)))


def problems(record, excerpt):
    """Why a record is unusable; empty when it is fine."""
    found = []
    expected = {"id", "participants", "acts", "evidence", *SINGLE}
    if set(record) != expected:
        return [f"fields {sorted(set(record) ^ expected)}"]
    for field, allowed in SINGLE.items():
        if record[field] not in allowed:
            found.append(f"{field}={record[field]!r}")
    acts = record["acts"]
    if not acts or not set(acts) <= ACTS or ("no_act" in acts and len(acts) > 1):
        found.append(f"acts={acts!r}")
    for p in record["participants"]:
        if set(p) != set(PARTICIPANT):
            found.append(f"participant fields {sorted(p)}")
            continue
        found += [f"{k}={p[k]!r}" for k, allowed in PARTICIPANT.items() if p[k] not in allowed]
        if p["kind"] != "person" and p["age"] != "unknown":
            found.append(f"age given for {p['kind']}")
    text = set(fold(" ".join(t["form"] for t in excerpt["tokens"])))
    evidence = fold(str(record["evidence"]))
    if not evidence or not set(evidence) <= text:
        found.append(f"evidence not in the text: {record['evidence']!r}")
    return found


def read_outputs(directory, excerpts):
    by_id = {e["id"]: e for e in excerpts}
    records, errors = {}, []
    for path in sorted(Path(directory).glob("out-*.jsonl")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
                excerpt = by_id[record["id"]]
                bad = problems(record, excerpt)
            except (ValueError, KeyError, TypeError) as error:
                errors.append(f"{path.name}:{number}: {error!r}")
                continue
            if record["id"] in records:
                bad.append("duplicate id")
            if bad:
                errors.append(f"{path.name}:{number} id {record['id']}: {'; '.join(bad)}")
            else:
                records[record["id"]] = record
    return records, errors


def merge(directory, model, excerpts):
    records, errors = read_outputs(directory, excerpts)
    previous = build.load_annotations(MACHINE)
    stamp = {"model": model, "date": datetime.date.today().isoformat()}
    previous.update({i: {**r, **stamp} for i, r in records.items()})
    MACHINE.write_text(
        "".join(json.dumps(previous[i], ensure_ascii=False) + "\n" for i in sorted(previous)),
        encoding="utf-8")
    missing = [e["id"] for e in excerpts if e["id"] not in previous]
    print("\n".join(errors[:40]))
    print(f"{len(records)} accepted, {len(errors)} rejected, {len(missing)} excerpts still without annotation")


CHANGEABLE = {"participants", "acts", "setting", "tone", "consent", "confidence", "evidence"}


def write_review_batches(out, excerpts, size=250):
    """The excerpts again, each followed by its annotation, for an adversarial reviewer."""
    out.mkdir(parents=True, exist_ok=True)
    annotations = build.load_annotations(MACHINE)
    done = [e for e in excerpts if e["id"] in annotations]
    count = max(1, round(len(done) / size))
    for n in range(count):
        chunk = done[n * len(done) // count:(n + 1) * len(done) // count]
        text = "\n".join(
            block(e) + json.dumps({k: v for k, v in annotations[e["id"]].items() if k not in ("model", "date")},
                                  ensure_ascii=False) + "\n"
            for e in chunk)
        (out / f"review-in-{n + 1:02d}.txt").write_text(text, encoding="utf-8")
    print(f"{len(done)} annotations in {count} review batch(es) -> {out}")


def apply_review(directory, excerpts, summary="review.md"):
    """Errors are corrected; debatable points only lower the confidence. Both are listed."""
    by_id = {e["id"]: e for e in excerpts}
    annotations = build.load_annotations(MACHINE)
    listed, rejected = [], []
    for path in sorted(Path(directory).glob("review-out-*.jsonl")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            try:
                point = json.loads(line)
                i, severity, changes, reason = (point[k] for k in ("id", "severity", "changes", "reason"))
                old = annotations[i]
                if severity not in ("error", "debatable") or not changes or not set(changes) <= CHANGEABLE:
                    raise ValueError(f"severity {severity!r}, changes {sorted(changes)}")
                new = {**old, **changes}
                bad = problems({k: v for k, v in new.items() if k in {"id", "participants", "acts", "evidence", *SINGLE}},
                               by_id[i])
                if bad:
                    raise ValueError("; ".join(bad))
            except (ValueError, KeyError, TypeError) as error:
                rejected.append(f"{path.name}:{number}: {error}")
                continue
            before = {k: old[k] for k in changes}
            if severity == "error":
                annotations[i] = {**new, "review": "corrected"}
            else:
                annotations[i] = {**old, "confidence": "low", "review": "disputed"}
            listed.append((severity, i, before, changes, reason))
    MACHINE.write_text(
        "".join(json.dumps(annotations[i], ensure_ascii=False) + "\n" for i in sorted(annotations)),
        encoding="utf-8")
    lines = ["# Adversarial review", "",
             "`error`: corrected in machine.jsonl. `debatable`: left as it was, confidence lowered.", ""]
    for severity, i, before, changes, reason in sorted(listed, key=lambda x: (x[0] != "debatable", x[1])):
        e = by_id[i]
        lines += [f"## {i} — {e['author']}, {e['title']} {e['ref']} — {severity}", "", f"> {marked_text(e)}", "",
                  reason, "", f"- was: `{json.dumps(before, ensure_ascii=False)}`",
                  f"- reviewer: `{json.dumps(changes, ensure_ascii=False)}`", ""]
    (ROOT / "annotations" / summary).write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(rejected[:30]))
    errors = sum(1 for x in listed if x[0] == "error")
    print(f"{errors} corrected, {len(listed) - errors} disputed, {len(rejected)} review lines rejected")


def report(ids, excerpts):
    by_id = {e["id"]: e for e in excerpts}
    annotations = build.load_annotations(MACHINE)
    print("# Annotations for review\n")
    for i in ids:
        e, a = by_id[i], annotations[i]
        who = "; ".join(
            " ".join(p[k] for k in ("sex", "kind", "age", "role", "status") if p[k] != "unknown")
            for p in a["participants"]) or "none"
        print(f"## {i} — {e['author']}, {e['title']} {e['ref']} (Adams p. {e['adamsPage']})\n")
        print(f"> {marked_text(e)}\n")
        print(f"- tags: {', '.join(e['tags'])}\n- participants: {who}\n- acts: {', '.join(a['acts'])}")
        print(f"- setting: {a['setting']} · tone: {a['tone']} · consent: {a['consent']}"
              f" · confidence: {a['confidence']}\n- evidence: {a['evidence']}\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["batches", "merge", "report", "review-batches", "apply-review"])
    parser.add_argument("path", type=Path)
    parser.add_argument("--pilot", action="store_true")
    parser.add_argument("--model")
    parser.add_argument("--from-id", type=int, default=0, help="batch or review only excerpts from this id")
    args = parser.parse_args()
    corpus = build.load_corpus(ROOT / "data")
    if args.command == "batches":
        write_batches(args.path, [e for e in corpus if e["id"] >= args.from_id], args.pilot)
    elif args.command == "merge":
        if not args.model:
            parser.error("merge needs --model")
        merge(args.path, args.model, corpus)
    elif args.command == "review-batches":
        write_review_batches(args.path, [e for e in corpus if e["id"] >= args.from_id])
    elif args.command == "apply-review":
        apply_review(args.path, corpus, f"review-from-{args.from_id}.md" if args.from_id else "review.md")
    else:
        report(json.loads(args.path.read_text()), corpus)
