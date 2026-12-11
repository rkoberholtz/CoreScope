#!/usr/bin/env python3
"""Plan fork-nightly's feature merges, carrying upstream pull requests until upstream merges them.

Usage, in the merge job on deploy, after fetching upstream's master and tags:
  python3 .github/fork/fork_features.py --upstream "$tag" --out "$GITHUB_OUTPUT"

--upstream is the upstream release deploy is built on (the newest vX.Y.Z tag);
the fork takes nothing from upstream/master past it.

.github/fork/features.txt lists the features, one per line: a branch of this
fork, or `<branch> pr=<number>` for an open pull request on upstream that the
fork carries. For a PR feature the branch is the fork's mirror of the PR head
last merged into deploy; the publish job moves it after each build.

Each run, for each PR feature (state from the GitHub API, head from
refs/pull/<n>/head on upstream):
  open      merge the PR's current head. If the head was rewritten (force
            pushed or rebased, so it no longer contains the mirror), first take
            the old version out of deploy: one commit applying the reverse of
            its net change. Then merging the new head cannot clash with it.
  merged    once the release holds the merge, retire the feature in one
            commit: the reverse of its net change, its line in features.txt
            and its README entry. Merging the release then brings in the
            version upstream merged, however it changed in review. The mirror
            branch is deleted after the build is published.
  closed, or merged but not in a release yet: keep the mirror version.
A head that changes CI or build files (.github/ other than workflows/deploy.yml,
deploy.yml's triggers, Dockerfile*, .dockerignore) is not merged: the mirror
version is kept and the run warns. The fork's own workflow and tooling run with
a push token, so a carried PR never gets to change them. A head based on
upstream commits that are not in the release yet is not merged either: the
mirror version is kept until a release contains its base.

Outputs (GITHUB_OUTPUT): refs (to merge after the release, in order),
mirrors (branch=sha to move after publishing), retired (branches to delete).
Notes go to stdout as ::notice:: or ::warning:: and to the step summary.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
FEATURES = os.path.join(".github", "fork", "features.txt")
UPSTREAM_REPO = "Kpa-clawbot/CoreScope"
START = "<!-- fork-features:start -->"
END = "<!-- fork-features:end -->"
LINE = re.compile(r"^(\S+)(?:\s+pr=([1-9][0-9]*))?$")
ALLOWED_CI = ".github/workflows/deploy.yml"


# ── features.txt ────────────────────────────────────────────────────────────

def parse_features(text):
    """[{'branch', 'pr'}] in file order; '#' comments and blank lines skipped."""
    out = []
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        m = LINE.match(line)
        if not m:
            raise ValueError(f"features.txt line {n}: expected '<branch>' or '<branch> pr=<number>': {raw!r}")
        out.append({"branch": m.group(1), "pr": int(m.group(2)) if m.group(2) else None})
    if len({f["branch"] for f in out}) != len(out):
        raise ValueError("features.txt lists a branch twice")
    return out


def drop_feature(text, branch):
    """features.txt without the line for branch (comments kept)."""
    keep = []
    for raw in text.splitlines(keepends=True):
        line = raw.split("#", 1)[0].strip()
        if line and line.split()[0] == branch:
            continue
        keep.append(raw)
    return "".join(keep)


def drop_readme_entry(text, branch):
    """README with the fork section's bullet for branch removed: from its '- '
    line up to the next bullet, a blank line or the end marker."""
    start, end = text.find(START), text.find(END)
    if start < 0 or end < start:
        raise ValueError(f"README has no {START} ... {END} section")
    lines = text[start:end].splitlines(keepends=True)
    tag = re.compile(r"\(branch:\s*`" + re.escape(branch) + r"`\)")
    out, i, dropped = [], 0, False
    while i < len(lines):
        if lines[i].startswith("- "):
            j = i + 1
            while j < len(lines) and lines[j].strip() and not lines[j].startswith("- "):
                j += 1
            block = "".join(lines[i:j])
            if tag.search(" ".join(block.split())):
                dropped = True
            else:
                out.append(block)
            i = j
            continue
        out.append(lines[i])
        i += 1
    if not dropped:
        raise ValueError(f"README has no entry for {branch}")
    return text[:start] + "".join(out) + text[end:]


# ── git ─────────────────────────────────────────────────────────────────────

def git(*args, check=True, stdin=None):
    r = subprocess.run(["git", *args], input=stdin, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {r.stderr.strip()}")
    return r


def rev(ref):
    r = git("rev-parse", "--verify", "--quiet", ref + "^{commit}", check=False)
    return r.stdout.strip() if r.returncode == 0 else None


def is_ancestor(a, b):
    return git("merge-base", "--is-ancestor", a, b, check=False).returncode == 0


def net_base(ref, upstream):
    return git("merge-base", upstream, ref).stdout.strip()


def blocked_paths(base, head):
    """Paths the version at head changes that a carried PR may not touch."""
    changed = git("diff", "--name-only", base, head).stdout.split()
    bad = [p for p in changed
           if (p.startswith(".github/") and p != ALLOWED_CI)
           or os.path.basename(p).startswith("Dockerfile") or p == ".dockerignore"]
    if ALLOWED_CI in changed and _triggers(base) != _triggers(head):
        bad.append(ALLOWED_CI + " (its triggers)")
    return bad


def _triggers(ref):
    import yaml  # the workflow installs pyyaml before this runs
    r = git("show", f"{ref}:{ALLOWED_CI}", check=False)
    if r.returncode != 0:
        return None
    doc = yaml.safe_load(r.stdout) or {}
    return doc.get("on", doc.get(True))  # YAML 1.1 reads a bare `on` as True


def take_out(ref, upstream):
    """Stage the reverse of ref's net change (since it left upstream) on the
    work tree. Returns False when there was nothing to take out."""
    diff = git("diff", "--binary", net_base(ref, upstream), ref).stdout
    if not diff.strip():
        return False
    r = git("apply", "-R", "--3way", "--index", stdin=diff, check=False)
    if r.returncode != 0:
        git("reset", "--hard", "HEAD")
        raise RuntimeError(f"taking {ref} back out of deploy conflicts: {r.stderr.strip()}")
    return True


def commit(message):
    git("commit", "--quiet", "--no-verify", "-m", message)


# ── GitHub ──────────────────────────────────────────────────────────────────

def github_pr(number, token=None, repo=UPSTREAM_REPO):
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}/pulls/{number}",
                                 headers={"Accept": "application/vnd.github+json",
                                          "User-Agent": "fork-nightly"})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.load(r)
    return {"state": d["state"], "merged": bool(d.get("merged")),
            "merge_commit_sha": d.get("merge_commit_sha"), "author": d["user"]["login"]}


# ── the plan ────────────────────────────────────────────────────────────────

def plan(get_pr, features_path=FEATURES, readme_path="README.md",
         upstream="upstream/master", upstream_remote="upstream", origin="origin",
         upstream_master="upstream/master"):
    """upstream: the release deploy is built on; upstream_master: upstream's master."""
    with open(features_path, encoding="utf-8") as f:
        features = parse_features(f.read())
    refs, mirrors, retired, notes = [], {}, [], []
    for feat in features:
        branch, number = feat["branch"], feat["pr"]
        if number is None:
            refs.append(f"{origin}/{branch}")
            continue
        mirror_ref = f"{origin}/{branch}"
        mirror = rev(mirror_ref)
        in_deploy = bool(mirror) and is_ancestor(mirror, "HEAD")
        pr = get_pr(number)
        label = f"#{number} by {pr['author']}"

        if pr["merged"] and pr["merge_commit_sha"] and rev(pr["merge_commit_sha"]) \
                and is_ancestor(pr["merge_commit_sha"], upstream):
            if in_deploy:
                take_out(mirror_ref, upstream)
            for path, edit in ((features_path, drop_feature), (readme_path, drop_readme_entry)):
                with open(path, encoding="utf-8") as f:
                    text = f.read()
                with open(path, "w", encoding="utf-8") as f:
                    f.write(edit(text, branch))
                git("add", path)
            commit(f"fork: retire {branch}: upstream merged {label}\n\n"
                   f"Takes the carried version back out of deploy and drops its features.txt line\n"
                   f"and README entry; merging the release brings in the version upstream merged.")
            retired.append(branch)
            notes.append(("notice", f"Retired {branch}: upstream merged {label}."))
            continue

        if pr["state"] != "open":
            why = "merged upstream, but not in a release yet" if pr["merged"] else "closed without merging"
            notes.append(("warning", f"{branch}: {label} is {why}; keeping the version last merged."))
            if mirror:
                refs.append(mirror_ref)
            continue

        local = f"refs/fork/pr-{number}"
        git("fetch", "--quiet", "--no-tags", upstream_remote, f"+refs/pull/{number}/head:{local}")
        head = rev(local)
        bad = blocked_paths(net_base(head, upstream), head)
        if bad:
            notes.append(("warning", f"{branch}: {label} at {head[:8]} changes CI or build files ({', '.join(bad)}); "
                                     f"not merged, keeping the version last merged. Review the PR by hand."))
            if mirror:
                refs.append(mirror_ref)
            continue
        if not is_ancestor(net_base(head, upstream_master), upstream):
            notes.append(("warning", f"{branch}: {label} at {head[:8]} is based on upstream commits not in a "
                                     f"release yet; not merged, keeping the version last merged."))
            if mirror:
                refs.append(mirror_ref)
            continue
        if in_deploy and not is_ancestor(mirror, head):
            if take_out(mirror_ref, upstream):
                commit(f"fork: replace {branch}: {label} was rewritten ({mirror[:8]} -> {head[:8]})\n\n"
                       f"Takes the old version back out of deploy so the new head merges cleanly.")
            notes.append(("notice", f"{branch}: {label} was rewritten; replaced {mirror[:8]} with {head[:8]}."))
        refs.append(local)
        if head != mirror:
            mirrors[branch] = head
            if mirror and is_ancestor(mirror, head):
                notes.append(("notice", f"{branch}: {label} moved {mirror[:8]} -> {head[:8]}."))
    return {"refs": refs, "mirrors": mirrors, "retired": retired, "notes": notes}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--features", default=FEATURES)
    ap.add_argument("--readme", default="README.md")
    ap.add_argument("--upstream", default="upstream/master",
                    help="the upstream release deploy is built on (a vX.Y.Z tag)")
    ap.add_argument("--out", help="file to append name=value outputs to (GITHUB_OUTPUT)")
    ap.add_argument("--branches", action="store_true", help="print the listed branches and exit")
    args = ap.parse_args(argv)
    if args.branches:
        with open(args.features, encoding="utf-8") as f:
            print(" ".join(x["branch"] for x in parse_features(f.read())))
        return 0
    token = os.environ.get("GITHUB_TOKEN")
    result = plan(lambda n: github_pr(n, token), args.features, args.readme, upstream=args.upstream)
    lines = [f"refs={' '.join(result['refs'])}",
             f"mirrors={' '.join(f'{b}={s}' for b, s in result['mirrors'].items())}",
             f"retired={' '.join(result['retired'])}"]
    print("\n".join(lines))
    if args.out:
        with open(args.out, "a", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    for level, n in result["notes"]:
        print(f"::{level}::{n}")
        if summary:
            with open(summary, "a", encoding="utf-8") as f:
                f.write(f"- {n}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
