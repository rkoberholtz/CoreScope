#!/usr/bin/env python3
"""Write the changelog for a fork image: what changed since the last published build.

Usage, in the merge job on deploy, after the merges (upstream/master, the
feature refs and the build-* tags fetched):
  python3 .github/fork/release_notes.py --new HEAD --fallback "$before" \
      --version "$app_version" --out "$RUNNER_TEMP/release-notes.md"

Each published image gets a GitHub Release tagged build-<sha8> (the image's
:<sha8> tag). The baseline is the newest build-* tag in deploy's history, so a
failed or skipped run's changes land in the next release; with no tag yet it
is --fallback (deploy before this run).

Sections, each left out when empty:
  Upstream       upstream/master's first-parent commits since the baseline's
                 upstream base: one per merged PR.
  Fork features  per features.txt entry, its new commits (merges and upstream
                 commits left out); features added or retired since the baseline.
  Fork CI and docs  the remaining new fork commits: made on deploy itself.
The publish job appends the image's tags and digest.

Commit subjects are written so the release notifies nobody: an @name is put in
backticks, and #N (upstream's numbering, also in fork commits) becomes a link
to the upstream PR rather than a bare #N, which would point at this fork.
"""
import argparse
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from fork_features import UPSTREAM_REPO, parse_features  # noqa: E402

FEATURES = ".github/fork/features.txt"
TAG_PREFIX = "build-"
MAX_LINES = 200  # per section; the compare link covers the rest
MENTION = re.compile(r"(?<![\w`])@([A-Za-z0-9][A-Za-z0-9-]*(?:/[A-Za-z0-9._-]+)?)")
ISSUE = re.compile(r"(?<![\w/&\[])#([1-9][0-9]*)\b")


def git(*args, cwd=None, check=True):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {r.stderr.strip()}")
    return r


def rev(ref, cwd=None):
    r = git("rev-parse", "--verify", "--quiet", ref + "^{commit}", cwd=cwd, check=False)
    return r.stdout.strip() if r.returncode == 0 else None


def safe_subject(subject, upstream_repo=UPSTREAM_REPO):
    """A commit subject that mentions no one and links #N to upstream."""
    s = MENTION.sub(lambda m: f"`@{m.group(1)}`", subject)
    return ISSUE.sub(lambda m: f"[#{m.group(1)}](https://github.com/{upstream_repo}/pull/{m.group(1)})", s)


def previous_build(new, cwd=None):
    """The newest build-* tag that is an ancestor of new, other than new's own."""
    r = git("describe", "--tags", "--abbrev=0", "--match", TAG_PREFIX + "*", new, cwd=cwd, check=False)
    tag = r.stdout.strip() if r.returncode == 0 else None
    if tag and rev(tag, cwd) == rev(new, cwd):
        parent = rev(new + "^1", cwd)
        if not parent:
            return None
        r = git("describe", "--tags", "--abbrev=0", "--match", TAG_PREFIX + "*", parent, cwd=cwd, check=False)
        tag = r.stdout.strip() if r.returncode == 0 else None
    return tag


def features_at(commit, cwd=None):
    r = git("show", f"{commit}:{FEATURES}", cwd=cwd, check=False)
    return parse_features(r.stdout) if r.returncode == 0 else []


def feature_ref(feat, origin="origin", cwd=None):
    """The ref this run merged for a feature: a carried PR's fetched head, else the branch."""
    if feat["pr"] is not None and rev(f"refs/fork/pr-{feat['pr']}", cwd):
        return f"refs/fork/pr-{feat['pr']}"
    ref = f"{origin}/{feat['branch']}"
    return ref if rev(ref, cwd) else None


def commits(rng, *exclude, first_parent=False, cwd=None):
    """[(sha, subject)] newest first. first_parent: the mainline, merge commits
    included (one per PR when upstream merges rather than squashes); otherwise
    merges are left out."""
    args = ["log", "--format=%H%x09%s", "--first-parent" if first_parent else "--no-merges"]
    r = git(*args, *rng, *[f"^{x}" for x in exclude], cwd=cwd)
    return [tuple(line.split("\t", 1)) for line in r.stdout.splitlines() if line]


def describe(commit, cwd=None):
    r = git("describe", "--tags", "--abbrev=8", "--match", "v*", commit, cwd=cwd, check=False)
    return r.stdout.strip() if r.returncode == 0 else commit[:8]


def capped(lines, more_link=None):
    if len(lines) <= MAX_LINES:
        return lines
    rest = len(lines) - MAX_LINES
    tail = f"- … and {rest} more" + (f" ([compare]({more_link}))" if more_link else "")
    return lines[:MAX_LINES] + [tail]


def build_notes(new, fallback, version, repo, upstream_ref="upstream/master",
                upstream_repo=UPSTREAM_REPO, origin="origin", cwd=None):
    new = rev(new, cwd)
    prev_tag = previous_build(new, cwd)
    prev = rev(prev_tag, cwd) if prev_tag else rev(fallback, cwd)
    fork = f"https://github.com/{repo}"
    up = f"https://github.com/{upstream_repo}"
    out = [f"## {version}", ""]
    if prev_tag:
        out.append(f"Changes since [{prev_tag}]({fork}/releases/tag/{prev_tag}).")
    else:
        out.append(f"Changes since deploy at [{prev[:8]}]({fork}/commit/{prev}) "
                   f"(the first build with a changelog).")
    out.append("")
    if prev == new:
        out += ["No changes: a rebuild of the same commit.", ""]
        return "\n".join(out)

    # Upstream: first-parent, so one line per merged PR.
    old_base = git("merge-base", prev, upstream_ref, cwd=cwd).stdout.strip()
    new_base = git("merge-base", new, upstream_ref, cwd=cwd).stdout.strip()
    if old_base != new_base:
        compare = f"{up}/compare/{old_base[:12]}...{new_base[:12]}"
        ups = commits([f"{old_base}..{new_base}"], first_parent=True, cwd=cwd)
        out += ["### Upstream", "",
                f"{describe(old_base, cwd)} → {describe(new_base, cwd)} ([compare]({compare}))", ""]
        out += capped([f"- {safe_subject(s, upstream_repo)}" for _, s in ups], compare)
        out.append("")

    # Fork commits: new since the baseline and not upstream's.
    fork_new = commits([f"{prev}..{new}"], upstream_ref, cwd=cwd)
    left = {sha for sha, _ in fork_new}
    order = [sha for sha, _ in fork_new]
    subject = dict(fork_new)

    now, before = features_at(new, cwd), features_at(prev, cwd)
    before_by = {f["branch"]: f for f in before}
    now_names = {f["branch"] for f in now}

    def pr_link(n):
        return f"[#{n}]({up}/pull/{n})"

    feature_lines = []
    for feat in now:
        ref = feature_ref(feat, origin, cwd)
        mine = []
        if ref:
            in_ref = {sha for sha, _ in commits([f"{prev}..{ref}"], upstream_ref, cwd=cwd)}
            mine = [sha for sha in order if sha in left and sha in in_ref]
            left -= set(mine)
        name = f"**{feat['branch']}**"
        if feat["pr"] is not None:
            name += f" (carried upstream PR {pr_link(feat['pr'])})"
        if feat["branch"] not in before_by:
            name += ": added"
        if mine or feat["branch"] not in before_by:
            feature_lines.append(f"- {name}")
            feature_lines += capped([f"  - {safe_subject(subject[s], upstream_repo)} ([{s[:8]}]({fork}/commit/{s}))"
                                     for s in mine])
    for feat in before:
        if feat["branch"] in now_names:
            continue
        why = f": merged upstream as {pr_link(feat['pr'])}" if feat["pr"] is not None else ""
        feature_lines.append(f"- **{feat['branch']}**: retired{why}")
    if feature_lines:
        out += ["### Fork features", ""] + feature_lines + [""]

    rest = [s for s in order if s in left]
    if rest:
        out += ["### Fork CI and docs", ""]
        out += capped([f"- {safe_subject(subject[s], upstream_repo)} ([{s[:8]}]({fork}/commit/{s}))" for s in rest])
        out.append("")
    if len(out) == 4:
        out += ["No changes.", ""]
    return "\n".join(out)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--new", default="HEAD")
    ap.add_argument("--fallback", required=True, help="baseline when no build-* tag exists yet")
    ap.add_argument("--version", required=True)
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "rkoberholtz/CoreScope"))
    ap.add_argument("--out", help="file to write the notes to (default: stdout)")
    args = ap.parse_args(argv)
    text = build_notes(args.new, args.fallback, args.version, args.repo)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text)
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
