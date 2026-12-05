#!/usr/bin/env python3
"""Check that README.md's fork section lists exactly the branches the nightly merges.

Usage: python3 .github/fork/check-fork-readme.py [--readme README.md] [--features FILE] [BRANCH...]
(fork-nightly.yml passes --features .github/fork/features.txt.) Exits 1, naming each difference,
when a merged branch has no `(branch: `name`)` entry between the
fork-features markers, or an entry names a branch that is no longer merged.
"""
import argparse
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fork_features import parse_features  # noqa: E402

START = "<!-- fork-features:start -->"
END = "<!-- fork-features:end -->"
ENTRY = re.compile(r"\(branch:\s*`([^`]+)`\)")


def listed_branches(text):
    """Branches named by entries in the fork section; raises ValueError if it is missing."""
    start = text.find(START)
    end = text.find(END)
    if start < 0 or end < start:
        raise ValueError(f"README has no {START} ... {END} section")
    return set(ENTRY.findall(text[start:end]))


def problems(text, branches):
    try:
        listed = listed_branches(text)
    except ValueError as e:
        return [str(e)]
    merged = set(branches)
    out = [f"{b} is merged by the nightly but has no (branch: `{b}`) entry in the README"
           for b in sorted(merged - listed)]
    out += [f"the README lists {b}, which the nightly no longer merges"
            for b in sorted(listed - merged)]
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--readme", default="README.md")
    ap.add_argument("--features", help="features.txt to read the branches from")
    ap.add_argument("branches", nargs="*")
    args = ap.parse_args(argv)
    if args.features:
        with open(args.features, encoding="utf-8") as f:
            args.branches += [x["branch"] for x in parse_features(f.read())]
    if not args.branches:
        ap.error("no branches: pass --features or BRANCH...")
    with open(args.readme, encoding="utf-8") as f:
        found = problems(f.read(), args.branches)
    for p in found:
        print(f"::error file={args.readme}::{p}")
    if not found:
        print(f"{args.readme} lists all {len(args.branches)} feature branches.")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
