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


class RealFiles(unittest.TestCase):
    def test_repo_readme_matches_workflow(self):
        """The checked-in README must list exactly the workflow's FEATURE_BRANCHES."""
        with open(os.path.join(REPO, ".github/workflows/fork-nightly.yml"), encoding="utf-8") as f:
            line = next(l for l in f if l.strip().startswith("FEATURE_BRANCHES:"))
        branches = line.split(":", 1)[1].split()
        with open(os.path.join(REPO, "README.md"), encoding="utf-8") as f:
            self.assertEqual(cfr.problems(f.read(), branches), [])


if __name__ == "__main__":
    unittest.main()
