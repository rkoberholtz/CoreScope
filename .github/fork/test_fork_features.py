#!/usr/bin/env python3
"""Tests for fork_features.py. Run: python3 .github/fork/test_fork_features.py

Each case builds throwaway repos: an upstream (master, refs/pull/7/head), the
fork (deploy, feat/other, the feat/pic mirror) and a clone of the fork on
deploy, then runs the plan and the workflow's merge order (upstream/master,
then the planned refs) and checks deploy's files. The GitHub API is a stub.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import fork_features as ff  # noqa: E402

SHARED = "one\ntwo\nthree\nfour\nfive\nsix\nseven\n"
README = ("# T\n" + ff.START + "\nWhat the fork adds:\n\n"
          "- **Other** (branch: `feat/other`): changes line one.\n"
          "- **Pictures**, by someone (branch:\n  `feat/pic`): draws pictures,\n  over two lines.\n"
          "- **CI** (fork-only): the workflow.\n\nTrailing text.\n" + ff.END + "\nUpstream README.\n")
FEATURES = "# features\nfeat/other\nfeat/pic pr=7\n"


def sh(cwd, *args):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr}")
    return r.stdout.strip()


def write(cwd, path, text):
    full = os.path.join(cwd, path)
    os.makedirs(os.path.dirname(full) or cwd, exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)


def read(cwd, path):
    with open(os.path.join(cwd, path), encoding="utf-8") as f:
        return f.read()


def commit(cwd, msg, files):
    for p, t in files.items():
        if t is None:
            sh(cwd, "rm", "-q", p)
        else:
            write(cwd, p, t)
            sh(cwd, "add", p)
    sh(cwd, "commit", "-q", "-m", msg)
    return sh(cwd, "rev-parse", "HEAD")


def line(text, n, new):
    lines = text.splitlines(keepends=True)
    lines[n] = new + "\n"
    return "".join(lines)


class Scenario(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._env = {k: os.environ.get(k) for k in
                    ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL",
                     "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL")}
        cls._tmp = tempfile.mkdtemp()
        cfg = os.path.join(cls._tmp, "gitconfig")
        write(cls._tmp, "gitconfig", "")
        os.environ.update(GIT_CONFIG_GLOBAL=cfg, GIT_CONFIG_NOSYSTEM="1", GIT_AUTHOR_NAME="t",
                          GIT_AUTHOR_EMAIL="t@example.invalid", GIT_COMMITTER_NAME="t",
                          GIT_COMMITTER_EMAIL="t@example.invalid")

    @classmethod
    def tearDownClass(cls):
        for k, v in cls._env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(cls._tmp, ignore_errors=True)

    def setUp(self):
        self.cwd0 = os.getcwd()
        self.root = tempfile.mkdtemp(dir=self._tmp)
        self.up = os.path.join(self.root, "upstream")
        self.fork = os.path.join(self.root, "fork")
        self.work = os.path.join(self.root, "work")
        os.makedirs(self.up)
        sh(self.up, "init", "-q", "-b", "master")
        self.base = commit(self.up, "base", {"shared.txt": SHARED, "app.txt": "app\n",
                                             ".github/workflows/deploy.yml": "on:\n  push:\n    branches: [master]\njobs: {}\n"})
        sh(self.root, "clone", "-q", self.up, self.fork)
        sh(self.fork, "checkout", "-q", "-b", "feat/other")
        commit(self.fork, "other", {"shared.txt": line(SHARED, 0, "ONE (other)")})
        sh(self.fork, "checkout", "-q", "-b", "deploy", "master")
        commit(self.fork, "fork files", {"README.md": README, ".github/fork/features.txt": FEATURES})
        sh(self.fork, "merge", "-q", "--no-edit", "feat/other")
        sh(self.fork, "checkout", "-q", "--detach")  # so pushes to deploy land
        self.pr = {"state": "open", "merged": False, "merge_commit_sha": None, "author": "someone"}
        self.addCleanup(os.chdir, self.cwd0)

    # ── helpers ──
    def pr_head(self, files, parent=None, msg="pr"):
        """A PR commit on upstream at refs/pull/7/head (on parent, default base)."""
        sh(self.up, "checkout", "-q", "--detach", parent or self.base)
        sha = commit(self.up, msg, files)
        sh(self.up, "update-ref", "refs/pull/7/head", sha)
        sh(self.up, "checkout", "-q", "master")
        return sha

    def carry(self, sha):
        """The fork already carries sha: mirror branch at it, merged into deploy."""
        sh(self.fork, "fetch", "-q", self.up, sha)
        sh(self.fork, "branch", "-f", "feat/pic", sha)
        sh(self.fork, "checkout", "-q", "deploy")
        sh(self.fork, "merge", "-q", "--no-edit", sha)
        sh(self.fork, "checkout", "-q", "--detach")

    def clone(self):
        sh(self.root, "clone", "-q", "-b", "deploy", self.fork, self.work)
        sh(self.work, "remote", "add", "upstream", self.up)
        sh(self.work, "fetch", "-q", "--no-tags", "upstream", "master")
        os.chdir(self.work)

    def run_plan(self):
        self.clone()
        return ff.plan(lambda n: dict(self.pr), ".github/fork/features.txt", "README.md")

    def run_plan_at(self, tag):
        """The plan with deploy held at upstream release tag."""
        self.clone()
        sh(self.work, "fetch", "-q", "upstream", "+refs/tags/v*:refs/tags/v*")
        return ff.plan(lambda n: dict(self.pr), ".github/fork/features.txt", "README.md", upstream=tag)

    def merge_all(self, result, upstream="upstream/master"):
        for ref in [upstream, *result["refs"]]:
            sh(self.work, "merge", "-q", "--no-edit", ref)

    # ── cases ──
    def test_open_pr_first_time_is_merged_and_mirrored(self):
        head = self.pr_head({"pic.js": "v1\n", "shared.txt": line(SHARED, 6, "SEVEN (pic)")})
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other", "refs/fork/pr-7"])
        self.assertEqual(r["mirrors"], {"feat/pic": head})
        self.merge_all(r)
        self.assertEqual(read(self.work, "pic.js"), "v1\n")
        s = read(self.work, "shared.txt")
        self.assertIn("ONE (other)", s)
        self.assertIn("SEVEN (pic)", s)

    def test_pr_moved_forward_merges_without_a_replace_commit(self):
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        v2 = self.pr_head({"pic.js": "v2\n"}, parent=v1)
        r = self.run_plan()
        self.assertEqual(r["mirrors"], {"feat/pic": v2})
        self.assertEqual(sh(self.work, "log", "-1", "--format=%s"), sh(self.fork, "log", "-1", "--format=%s", "deploy"))
        self.assertTrue(any("moved" in n for _, n in r["notes"]))
        self.merge_all(r)
        self.assertEqual(read(self.work, "pic.js"), "v2\n")

    def test_unchanged_pr_head_is_not_mirrored_again(self):
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        r = self.run_plan()
        self.assertEqual(r["mirrors"], {})
        before = sh(self.work, "rev-parse", "HEAD")
        self.merge_all(r)
        self.assertEqual(sh(self.work, "rev-parse", "HEAD"), before, "nothing new was merged")

    def test_rewritten_pr_replaces_the_old_version(self):
        v1 = self.pr_head({"pic.js": "v1\n", "old.js": "gone later\n", "shared.txt": line(SHARED, 6, "SEVEN (v1)")})
        self.carry(v1)
        v2 = self.pr_head({"pic.js": "v2\n", "shared.txt": line(SHARED, 6, "SEVEN (v2)")}, msg="pr rewritten")
        r = self.run_plan()
        self.assertIn("fork: replace feat/pic", sh(self.work, "log", "-1", "--format=%s"))
        self.assertEqual(r["mirrors"], {"feat/pic": v2})
        self.merge_all(r)
        self.assertEqual(read(self.work, "pic.js"), "v2\n")
        self.assertFalse(os.path.exists(os.path.join(self.work, "old.js")), "the old version's file stayed")
        s = read(self.work, "shared.txt")
        self.assertIn("ONE (other)", s)
        self.assertIn("SEVEN (v2)", s)
        self.assertNotIn("v1", s)

    def test_merged_upstream_retires_the_feature(self):
        v1 = self.pr_head({"pic.js": "v1\n", "draft.js": "draft only\n", "shared.txt": line(SHARED, 6, "SEVEN (draft)")})
        self.carry(v1)
        # Upstream squash-merges a version changed in review.
        squash = commit(self.up, "feat: pictures (#7)", {"pic.js": "final\n", "shared.txt": line(SHARED, 6, "SEVEN (final)")})
        self.pr.update(state="closed", merged=True, merge_commit_sha=squash)
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other"])
        self.assertEqual(r["retired"], ["feat/pic"])
        self.assertEqual(sh(self.work, "log", "-1", "--format=%s"), "fork: retire feat/pic: upstream merged #7 by someone")
        self.assertEqual(ff.parse_features(read(self.work, ".github/fork/features.txt")),
                         [{"branch": "feat/other", "pr": None}])
        readme = read(self.work, "README.md")
        self.assertNotIn("feat/pic", readme)
        self.assertIn("(branch: `feat/other`)", readme)
        self.assertIn("- **CI** (fork-only)", readme)
        self.assertEqual(sh(self.work, "status", "--porcelain"), "")
        self.merge_all(r)
        self.assertEqual(read(self.work, "pic.js"), "final\n")
        self.assertFalse(os.path.exists(os.path.join(self.work, "draft.js")), "a draft-only file stayed")
        s = read(self.work, "shared.txt")
        self.assertEqual(s, line(line(SHARED, 0, "ONE (other)"), 6, "SEVEN (final)"))

    def test_merged_but_not_in_upstream_master_yet_keeps_the_mirror(self):
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        self.pr.update(state="closed", merged=True, merge_commit_sha="0" * 40)
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other", "origin/feat/pic"])
        self.assertEqual(r["retired"], [])
        self.assertTrue(any(lvl == "warning" and "not in a release yet" in n for lvl, n in r["notes"]))

    # ── held at a release tag ──
    def test_head_on_unreleased_upstream_is_held_at_the_mirror(self):
        sh(self.up, "tag", "v1.0.0", self.base)
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        unreleased = commit(self.up, "unreleased", {"app.txt": "app 2\n"})
        self.pr_head({"pic.js": "v2\n"}, parent=unreleased, msg="pr rebased")
        r = self.run_plan_at("v1.0.0")
        self.assertEqual(r["refs"], ["origin/feat/other", "origin/feat/pic"])
        self.assertEqual(r["mirrors"], {})
        self.assertTrue(any(lvl == "warning" and "not in a release yet" in n for lvl, n in r["notes"]))
        self.assertEqual(sh(self.work, "log", "-1", "--format=%s"), sh(self.fork, "log", "-1", "--format=%s", "deploy"),
                         "no replace commit for a held head")
        self.merge_all(r, "v1.0.0")
        self.assertEqual(read(self.work, "pic.js"), "v1\n")
        self.assertEqual(read(self.work, "app.txt"), "app\n", "unreleased upstream came in")

    def test_head_on_the_release_merges_while_master_moved_on(self):
        sh(self.up, "tag", "v1.0.0", self.base)
        commit(self.up, "unreleased", {"app.txt": "app 2\n"})
        head = self.pr_head({"pic.js": "v1\n"})
        r = self.run_plan_at("v1.0.0")
        self.assertEqual(r["refs"], ["origin/feat/other", "refs/fork/pr-7"])
        self.assertEqual(r["mirrors"], {"feat/pic": head})
        self.merge_all(r, "v1.0.0")
        self.assertEqual(read(self.work, "pic.js"), "v1\n")
        self.assertEqual(read(self.work, "app.txt"), "app\n")

    def test_merged_upstream_retires_only_once_released(self):
        sh(self.up, "tag", "v1.0.0", self.base)
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        squash = commit(self.up, "feat: pictures (#7)", {"pic.js": "final\n"})
        self.pr.update(state="closed", merged=True, merge_commit_sha=squash)
        r = self.run_plan_at("v1.0.0")
        self.assertEqual(r["retired"], [])
        self.assertEqual(r["refs"], ["origin/feat/other", "origin/feat/pic"])
        self.assertTrue(any(lvl == "warning" and "not in a release yet" in n for lvl, n in r["notes"]))
        sh(self.up, "tag", "v1.1.0", squash)
        shutil.rmtree(self.work)
        r = self.run_plan_at("v1.1.0")
        self.assertEqual(r["retired"], ["feat/pic"])
        self.merge_all(r, "v1.1.0")
        self.assertEqual(read(self.work, "pic.js"), "final\n")

    def test_closed_without_merging_keeps_the_mirror(self):
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        self.pr.update(state="closed")
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other", "origin/feat/pic"])
        self.assertTrue(any("closed without merging" in n for _, n in r["notes"]))

    def test_a_new_workflow_file_is_never_merged(self):
        v1 = self.pr_head({"pic.js": "v1\n"})
        self.carry(v1)
        self.pr_head({"pic.js": "v2\n", ".github/workflows/x.yml": "on: push\n"}, parent=v1)
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other", "origin/feat/pic"])
        self.assertEqual(r["mirrors"], {})
        self.assertTrue(any(lvl == "warning" and ".github/workflows/x.yml" in n for lvl, n in r["notes"]))

    def test_dockerfile_and_fork_tooling_are_blocked_too(self):
        self.pr_head({"Dockerfile": "FROM x\n", ".github/fork/fork_features.py": "evil\n", ".dockerignore": ""})
        r = self.run_plan()
        self.assertEqual(r["refs"], ["origin/feat/other"], "first time and blocked: nothing to merge")
        note = " ".join(n for _, n in r["notes"])
        for p in ("Dockerfile", ".github/fork/fork_features.py", ".dockerignore"):
            self.assertIn(p, note)

    def test_deploy_yml_steps_may_change_but_not_its_triggers(self):
        yml = ".github/workflows/deploy.yml"
        self.pr_head({yml: "on:\n  push:\n    branches: [master]\njobs: {a: {runs-on: x}}\n"})
        r = self.run_plan()
        self.assertIn("refs/fork/pr-7", r["refs"])
        os.chdir(self.cwd0)
        shutil.rmtree(self.work)
        self.pr_head({yml: "on:\n  push:\n    branches: ['**']\njobs: {}\n"})
        r = self.run_plan()
        self.assertNotIn("refs/fork/pr-7", r["refs"])
        self.assertTrue(any("deploy.yml (its triggers)" in n for _, n in r["notes"]))


class Text(unittest.TestCase):
    def test_parse_features(self):
        self.assertEqual(ff.parse_features("# c\n\nfeat/a\nfeat/b pr=12  # carried\n"),
                         [{"branch": "feat/a", "pr": None}, {"branch": "feat/b", "pr": 12}])
        for bad in ("feat/a pr=x\n", "feat/a pr=0\n", "feat/a extra\n", "feat/a\nfeat/a\n"):
            with self.assertRaises(ValueError, msg=bad):
                ff.parse_features(bad)

    def test_drop_feature_keeps_the_rest(self):
        self.assertEqual(ff.drop_feature("# keep\nfeat/a\nfeat/b pr=3\n", "feat/b"), "# keep\nfeat/a\n")

    def test_drop_readme_entry_wrapped_tag_and_errors(self):
        out = ff.drop_readme_entry(README, "feat/pic")
        self.assertNotIn("Pictures", out)
        self.assertIn("- **Other**", out)
        self.assertIn("- **CI**", out)
        self.assertIn("Trailing text.", out)
        self.assertTrue(out.endswith(ff.END + "\nUpstream README.\n"))
        with self.assertRaises(ValueError):
            ff.drop_readme_entry(README, "feat/none")
        with self.assertRaises(ValueError):
            ff.drop_readme_entry("no section\n", "feat/pic")


class RealFiles(unittest.TestCase):
    def test_features_file_parses(self):
        with open(os.path.join(REPO, ".github/fork/features.txt"), encoding="utf-8") as f:
            feats = ff.parse_features(f.read())
        self.assertTrue(feats)


if __name__ == "__main__":
    unittest.main()
