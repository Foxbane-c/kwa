"""`kwa release` : relevé des portées installées, montée de version, plan à blanc. Rien n'est lancé contre
Claude Code ici : `--dry-run` et `--status` ne touchent ni VERSION, ni plugin/, ni le cache."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

PACK = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
KWA = os.path.join(PACK, "bin", "kwa")


def kwa(*args, env=None):
    return subprocess.run([sys.executable, KWA, *args], capture_output=True, encoding="utf-8",
                          env={**os.environ, **(env or {})})


def version():
    with open(os.path.join(PACK, "VERSION"), encoding="utf-8") as f:
        return f.read().strip()


def installed(tmp, entries):
    path = os.path.join(tmp, "installed_plugins.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"version": 2, "plugins": entries}, f)
    return path


class Release(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        proj = os.path.join(self.tmp, "projet")
        os.makedirs(proj)
        gone = os.path.join(self.tmp, "disparu")
        self.env = {"KWA_INSTALLED_PLUGINS": installed(self.tmp, {
            "kwa@kwa": [
                {"scope": "user", "version": "0.1.0", "gitCommitSha": "a" * 40},
                {"scope": "project", "projectPath": proj, "version": version(), "gitCommitSha": "b" * 40},
                {"scope": "project", "projectPath": gone, "version": "0.1.0", "gitCommitSha": "c" * 40},
            ],
            "kwa-activity@kwa": [{"scope": "user", "version": "0.0.1", "gitCommitSha": "d" * 40}],
            "autre@ailleurs": [{"scope": "user", "version": "9.9.9"}],
        })}
        self.proj = proj

    def test_status_lists_each_scope_and_flags_the_late_ones(self):
        r = kwa("release", "--status", env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        lines = [l for l in r.stdout.splitlines() if l.startswith("  ")]
        kwa_lines = [l for l in lines if l.lstrip().startswith("kwa ")]
        self.assertEqual(len(kwa_lines), 3, r.stdout)
        self.assertIn("en retard", kwa_lines[0])
        self.assertIn("à jour", kwa_lines[1])
        self.assertIn("dossier absent", kwa_lines[2])
        self.assertIn("kwa-activity", r.stdout)
        self.assertNotIn("autre", r.stdout)
        self.assertIn(f"source : {version()}", r.stdout)

    def test_dry_run_shows_the_next_version_without_writing(self):
        before = version()
        major, minor, patch = (int(x) for x in before.split("."))
        r = kwa("release", "--dry-run", env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(f"{before} → {major}.{minor}.{patch + 1}", r.stdout)
        self.assertEqual(version(), before)
        r = kwa("release", "minor", "--dry-run", env=self.env)
        self.assertIn(f"{before} → {major}.{minor + 1}.0", r.stdout)
        r = kwa("release", "4.5.6", "--dry-run", env=self.env)
        self.assertIn(f"{before} → 4.5.6", r.stdout)
        self.assertEqual(version(), before)

    def test_dry_run_plans_an_update_per_existing_scope_only(self):
        r = kwa("release", "--dry-run", env=self.env)
        plan = [l for l in r.stdout.splitlines() if "claude plugin update kwa@kwa" in l]
        self.assertEqual(len(plan), 2, r.stdout)  # user + le projet qui existe, pas le dossier disparu
        self.assertTrue(any("--scope user" in l for l in plan))
        self.assertTrue(any(self.proj in l and "--scope project" in l for l in plan))
        self.assertIn("claude plugin marketplace update kwa", r.stdout)

    def test_bad_version_is_refused(self):
        r = kwa("release", "1.2", "--dry-run", env=self.env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("patch, minor, major ou X.Y.Z", r.stderr + r.stdout)
        self.assertEqual(version(), version())


if __name__ == "__main__":
    unittest.main()
