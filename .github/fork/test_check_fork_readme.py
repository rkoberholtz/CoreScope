#!/usr/bin/env python3
"""Tests for check-fork-readme.py. Run: python3 .github/fork/test_check_fork_readme.py"""
import contextlib
import importlib.util
import io
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
spec = importlib.util.spec_from_file_location("cfr", os.path.join(HERE, "check-fork-readme.py"))
cfr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cfr)


def readme(*branches, outside=()):
    entries = "\n".join(f"- **X** (branch: `{b}`): does things." for b in branches)
    after = "\n".join(f"(branch: `{b}`)" for b in outside)
    return f"# T\n{cfr.START}\n{entries}\n{cfr.END}\n{after}\n"


class Problems(unittest.TestCase):
    def test_match(self):
        self.assertEqual(cfr.problems(readme("feat/a", "feat/b"), ["feat/b", "feat/a"]), [])

    def test_missing_entry(self):
        p = cfr.problems(readme("feat/a"), ["feat/a", "feat/b"])
        self.assertEqual(len(p), 1)
        self.assertIn("feat/b is merged", p[0])

    def test_stale_entry(self):
        p = cfr.problems(readme("feat/a", "feat/gone"), ["feat/a"])
        self.assertEqual(len(p), 1)
        self.assertIn("feat/gone", p[0])
        self.assertIn("no longer merges", p[0])

    def test_entry_outside_section_does_not_count(self):
        p = cfr.problems(readme(outside=["feat/a"]), ["feat/a"])
        self.assertEqual(len(p), 1)
        self.assertIn("feat/a is merged", p[0])

    def test_no_section(self):
        p = cfr.problems("# T\n(branch: `feat/a`)\n", ["feat/a"])
        self.assertEqual(len(p), 1)
        self.assertIn("no", p[0])
        self.assertIn(cfr.START, p[0])

    def test_markers_reversed(self):
        text = f"{cfr.END}\n(branch: `feat/a`)\n{cfr.START}\n"
        self.assertEqual(len(cfr.problems(text, ["feat/a"])), 1)


class Main(unittest.TestCase):
    def run_main(self, text, branches):
        with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False) as f:
            f.write(text)
        self.addCleanup(os.unlink, f.name)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cfr.main(["--readme", f.name, *branches])
        return code, out.getvalue()

    def test_pass_exit_zero(self):
        code, out = self.run_main(readme("feat/a"), ["feat/a"])
        self.assertEqual(code, 0)
        self.assertIn("lists all 1", out)

    def test_fail_exit_one_with_annotation(self):
        code, out = self.run_main(readme(), ["feat/a"])
        self.assertEqual(code, 1)
        self.assertIn("::error file=", out)


    def test_features_file(self):
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as feats:
            feats.write("# comment\nfeat/a\nfeat/b pr=12\n")
        self.addCleanup(os.unlink, feats.name)
        code, out = self.run_main(readme("feat/a", "feat/b"), ["--features", feats.name])
        self.assertEqual(code, 0, out)
        self.assertIn("lists all 2", out)


class RealFiles(unittest.TestCase):
    def test_repo_readme_matches_features_file(self):
        """The checked-in README must list exactly the branches in features.txt."""
        with open(os.path.join(REPO, ".github/fork/features.txt"), encoding="utf-8") as f:
            branches = [x["branch"] for x in cfr.parse_features(f.read())]
        with open(os.path.join(REPO, "README.md"), encoding="utf-8") as f:
            self.assertEqual(cfr.problems(f.read(), branches), [])

    def test_workflow_reads_the_features_file(self):
        """No second list in the workflow to drift from features.txt."""
        with open(os.path.join(REPO, ".github/workflows/fork-nightly.yml"), encoding="utf-8") as f:
            wf = f.read()
        self.assertNotIn("FEATURE_BRANCHES", wf)
        self.assertIn("check-fork-readme.py --features .github/fork/features.txt", wf)


if __name__ == "__main__":
    unittest.main()
