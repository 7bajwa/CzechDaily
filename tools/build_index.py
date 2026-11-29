"""Validate every lessons/NN.json and rewrite lessons/index.json. Exits non-zero on any problem.

Usage: python tools/build_index.py
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TYPES = {"choice", "listen", "type", "match"}


def check(path):
    errs = []
    L = json.loads(path.read_text("utf-8"))
    for k in ("title", "sections", "exercises"):
        if k not in L:
            errs.append(f"missing {k}")
    texts = [L.get("intro", ""), L.get("summary", "")] + L.get("goals", []) + \
            [s.get("h", "") + s.get("html", "") for s in L.get("sections", [])] + [v[2] if len(v) > 2 else "" for v in L.get("vocab", [])]
    for e in L.get("exercises", []):
        texts += [e.get("q", ""), e.get("explain", "")] + e.get("options", [])
    for t in texts:
        depth = 0
        for ch in t:
            depth += (ch == "{") - (ch == "}")
            if depth not in (0, 1):
                errs.append(f"unbalanced/nested braces: {t[:60]}")
                break
        if depth:
            errs.append(f"unclosed brace: {t[:60]}")
    for i, e in enumerate(L.get("exercises", []), 1):
        if e.get("type") not in TYPES:
            errs.append(f"ex{i}: bad type {e.get('type')}")
        if e.get("type") in ("choice", "listen") and not (0 <= e.get("answer", -1) < len(e.get("options", []))):
            errs.append(f"ex{i}: answer index out of range")
        if e.get("type") == "listen" and not e.get("say"):
            errs.append(f"ex{i}: listen without say")
        if e.get("type") == "type" and not e.get("answer"):
            errs.append(f"ex{i}: type without answer")
        if e.get("type") == "match" and len(e.get("pairs", [])) < 2:
            errs.append(f"ex{i}: match needs pairs")
    return errs


def main():
    days, bad = [], 0
    for p in sorted((ROOT / "lessons").glob("[0-9][0-9].json")):
        try:
            errs = check(p)
        except json.JSONDecodeError as e:
            errs = [f"invalid JSON: {e}"]
        for e in errs:
            print(f"{p.name}: {e}")
        bad += bool(errs)
        days.append(p.stem)
    (ROOT / "lessons/index.json").write_text(json.dumps(days) + "\n", "utf-8")
    print(f"{len(days)} lessons indexed, {bad} with problems")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
