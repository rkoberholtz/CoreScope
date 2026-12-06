#!/usr/bin/env python3
"""Tests for release_notes.py. Run: python3 .github/fork/test_release_notes.py

Each case builds a throwaway repo shaped like the merge job's checkout: deploy
checked out, upstream/master and origin/<feature> as remote-tracking refs, a
carried PR's head at refs/fork/pr-7, and build-* tags on published deploys.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import release_notes as rn  # noqa: E402

UP = "https://github.com/Kpa-clawbot/CoreScope/pull/"
FEATURES = "feat/a\nfeat/pic pr=7\n"


class Repo:
    def __init__(self):
        self.dir = tempfile.mkdtemp(prefix="release-notes-")
        self.sh("init", "-q", "-b", "master")
        self.sh("config", "user.name", "t")
        self.sh("config", "user.email", "t@example.com")
        self.sh("config", "commit.gpgsign", "false")
        self.n = 0

    def sh(self, *args):
        r = subprocess.run(["git", *args], cwd=self.dir, capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"git {' '.join(args)}: {r.stderr}")
        return r.stdout.strip()

    def commit(self, msg, files=None):
        self.n += 1
        for path, text in (files or {f"f{self.n}.txt": msg}).items():
            full = os.path.join(self.dir, path)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "w", encoding="utf-8") as f:
                f.write(text)
            self.sh("add", path)
        self.sh("commit", "-q", "-m", msg)
        return self.sh("rev-parse", "HEAD")

    def on(self, branch, start=None):
        if start:
            self.sh("checkout", "-q", "-B", branch, start)
        else:
            self.sh("checkout", "-q", branch)

    def merge(self, ref):
        self.sh("merge", "-q", "--no-edit", "--no-ff", ref)
        return self.sh("rev-parse", "HEAD")

    def ref(self, name, sha):
        self.sh("update-ref", name, sha)

    def notes(self, fallback, new="HEAD"):
        return rn.build_notes(new, fallback, "v1.0.0-2-gabc+me", "me/CoreScope", cwd=self.dir)

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)


def published_fork():
    """upstream U0; feat/a (A1), feat/pic PR head (P1) and deploy D1 = U0 +
    features, tagged build-d1."""
    r = Repo()
    u0 = r.commit("upstream start")
    r.ref("refs/remotes/upstream/master", u0)
    r.on("feat/a", u0)
    r.ref("refs/remotes/origin/feat/a", r.commit("feat(a): first"))
    r.on("pic", u0)
    r.ref("refs/fork/pr-7", r.commit("feat(pic): first"))
    r.on("deploy", u0)
    r.commit("ci(fork): tooling", {".github/fork/features.txt": FEATURES})
    r.merge("origin/feat/a")
    d1 = r.merge("refs/fork/pr-7")
    r.sh("tag", "build-d1", d1)
    return r, u0, d1


class Subjects(unittest.TestCase):
    def test_mentions_go_in_backticks(self):
        self.assertEqual(rn.safe_subject("thanks @alice and @org/team"),
                         "thanks `@alice` and `@org/team`")

    def test_email_and_code_left_alone(self):
        self.assertEqual(rn.safe_subject("mail a@b.com about `@types/node`"),
                         "mail a@b.com about `@types/node`")

    def test_issue_numbers_link_upstream(self):
        self.assertEqual(rn.safe_subject("Fix it (#12)"), f"Fix it ([#12]({UP}12))")

    def test_not_issue_numbers(self):
        for s in ("PR#12", "&#123;", "a/b#3", "[#4](x)"):
            self.assertEqual(rn.safe_subject(s), s)


class Notes(unittest.TestCase):
    def setUp(self):
        self.r, self.u0, self.d1 = published_fork()

    def tearDown(self):
        self.r.close()

    def advance(self):
        """Upstream gains a squash (#5) and a merge commit with a side commit;
        feat/a gains A2, the PR head P2; deploy merges them and adds docs."""
        r = self.r
        r.on("master", self.u0)
        r.commit("Fix thing (#5) thanks @alice")
        r.on("side", "master")
        r.commit("side work inside a PR")
        r.on("master")
        u2 = r.merge("side")
        r.ref("refs/remotes/upstream/master", u2)
        r.on("feat/a", "origin/feat/a")
        r.ref("refs/remotes/origin/feat/a", r.commit("feat(a): second, for @bob"))
        r.on("pic", "refs/fork/pr-7")
        r.ref("refs/fork/pr-7", r.commit("feat(pic): second"))
        r.on("deploy")
        for ref in ("upstream/master", "origin/feat/a", "refs/fork/pr-7"):
            r.merge(ref)
        r.commit("docs(readme): explain")

    def test_since_last_build(self):
        self.advance()
        t = self.r.notes(fallback=self.d1)
        self.assertIn("Changes since [build-d1](https://github.com/me/CoreScope/releases/tag/build-d1)", t)
        # Upstream: the mainline, mentions and numbers made safe; not the side commit.
        self.assertIn(f"- Fix thing ([#5]({UP}5)) thanks `@alice`", t)
        self.assertIn("Merge branch 'side'", t)
        self.assertNotIn("side work", t)
        # Features: only the new commits, each under its feature.
        a = t.index("**feat/a**")
        pic = t.index("**feat/pic** (carried upstream PR")
        self.assertLess(a, t.index("feat(a): second, for `@bob`"), )
        self.assertLess(t.index("feat(a): second"), pic)
        self.assertLess(pic, t.index("feat(pic): second"))
        self.assertNotIn("first", t)
        self.assertNotIn(": added", t)
        # Fork CI and docs: deploy's own commit, no merge commits.
        ci = t[t.index("### Fork CI and docs"):]
        self.assertIn("docs(readme): explain", ci)
        self.assertNotIn("feat(", ci)  # a feature's commits are listed once, under it
        self.assertNotIn("Merge remote", t)
        self.assertNotIn("into deploy", t)

    def test_failed_build_changes_carry_over(self):
        """No tag on an unpublished deploy: the next notes still start at build-d1."""
        self.advance()
        r = self.r
        r.commit("docs(readme): later")
        t = r.notes(fallback="HEAD~1")
        self.assertIn("since [build-d1]", t)
        self.assertIn("docs(readme): explain", t)
        self.assertIn("docs(readme): later", t)

    def test_retired_and_added(self):
        r = self.r
        r.on("feat/b", self.u0)
        r.ref("refs/remotes/origin/feat/b", r.commit("feat(b): new thing"))
        r.on("deploy")
        r.commit("fork: retire feat/pic: upstream merged #7",
                 {".github/fork/features.txt": "feat/a\nfeat/b\n"})
        r.merge("origin/feat/b")
        t = r.notes(fallback=self.d1)
        self.assertIn("- **feat/b**: added\n  - feat(b): new thing", t)
        self.assertIn(f"- **feat/pic**: retired: merged upstream as [#7]({UP}7)", t)
        self.assertNotIn("### Upstream", t)

    def test_first_build_uses_fallback(self):
        self.r.sh("tag", "-d", "build-d1")
        self.advance()
        t = self.r.notes(fallback=self.d1)
        self.assertIn(f"Changes since deploy at [{self.d1[:8]}]", t)
        self.assertIn("docs(readme): explain", t)
        self.assertNotIn("first", t.split("\n", 3)[3])

    def test_rebuild_of_a_tagged_commit_looks_past_its_own_tag(self):
        self.advance()
        self.r.sh("tag", "build-d2", "HEAD")
        t = self.r.notes(fallback="HEAD")
        self.assertIn("since [build-d1]", t)
        self.assertIn("docs(readme): explain", t)

    def test_nothing_new(self):
        self.r.sh("tag", "-d", "build-d1")
        t = self.r.notes(fallback="HEAD")
        self.assertIn("No changes: a rebuild of the same commit.", t)

    def test_long_sections_are_capped(self):
        r = self.r
        old = rn.MAX_LINES
        rn.MAX_LINES = 2
        try:
            for i in range(4):
                r.commit(f"docs: change {i}")
            t = r.notes(fallback=self.d1)
        finally:
            rn.MAX_LINES = old
        self.assertIn("docs: change 3", t)
        self.assertIn("docs: change 2", t)
        self.assertNotIn("docs: change 1", t)
        self.assertIn("- … and 2 more", t)


if __name__ == "__main__":
    unittest.main(verbosity=1)
