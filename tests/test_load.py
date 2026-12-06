"""Sentinelle de charge : lecture de ~/.kwa/charge.json et hook load-context (UserPromptSubmit)."""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from helpers import HOOKS
from test_tools import sh

sys.path.insert(0, HOOKS)
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("load_context", os.path.join(HOOKS, "load-context.py"))
load_context = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(load_context)

NOW = datetime(2026, 12, 6, 21, 0, 0, tzinfo=timezone.utc)


def charge(level="ok", age=10, **extra):
    base = {
        "horodatage": (NOW - timedelta(seconds=age)).isoformat(),
        "niveau": level,
        "ram": {"libre_mo": 900, "total_mo": 28331, "engage_go": 66.2, "limite_go": 76.9, "engagement_pct": 86},
        "cpu_pct": 40,
        "claude": {"processus": 7},
        "serveurs": [
            {"port": "3000", "pid": 1, "mo": 1800, "depot": "C:\\dev\\RGAAudit", "depuis": "20:01"},
            {"port": "3001", "pid": 2, "mo": 1500, "depot": "C:\\dev\\RGAAudit", "depuis": "20:40"},
        ],
        "serveurs_en_double": [{"depot": "C:\\dev\\RGAAudit", "ports": ["3000", "3001"]}],
        "navigateurs": [{"pid": 9, "etat": "vivant", "mo": 600, "depuis": "20:50"}],
        "seuils": {"tendu": {"ram_libre_mo": 2500, "engagement_pct": 75}, "sature": {"ram_libre_mo": 1000, "engagement_pct": 88}},
    }
    base.update(extra)
    return base


def write(data, text=None):
    d = tempfile.mkdtemp()
    path = os.path.join(d, "charge.json")
    with open(path, "w", encoding="utf-8") as f:
        f.write(text if text is not None else json.dumps(data))
    return path


def hook(path, cwd=None):
    cwd = cwd or tempfile.mkdtemp()
    r = sh(sys.executable, os.path.join(HOOKS, "load-context.py"), input=json.dumps({"cwd": cwd, "prompt": "x"}),
           env={"KWA_CHARGE": path, "CLAUDE_PROJECT_DIR": cwd})
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)["hookSpecificOutput"]["additionalContext"] if r.stdout.strip() else ""


class Parser(unittest.TestCase):
    def test_missing_file_is_none(self):
        self.assertIsNone(load_context.read_charge(os.path.join(tempfile.mkdtemp(), "absent.json"), NOW))

    def test_garbage_is_none(self):
        for text in ("", "{", "[]", json.dumps({"niveau": "sature"}), json.dumps({"horodatage": "hier", "niveau": "sature"})):
            self.assertIsNone(load_context.read_charge(write(None, text), NOW), text)

    def test_stale_or_future_file_is_none(self):
        self.assertIsNone(load_context.read_charge(write(charge("sature", age=121)), NOW))
        self.assertIsNone(load_context.read_charge(write(charge("sature", age=-30)), NOW))
        self.assertIsNotNone(load_context.read_charge(write(charge("sature", age=119)), NOW))

    def test_powershell_timestamp_with_seven_decimals_and_offset(self):
        data = charge("tendu", horodatage="2026-12-06T21:59:50.8074986+01:00")
        self.assertEqual(load_context.read_charge(write(data), NOW)["niveau"], "tendu")
        bom = "\ufeff" + json.dumps(data)
        self.assertIsNotNone(load_context.read_charge(write(None, bom), NOW))

    def test_render_has_figures_doubles_and_the_instruction(self):
        text = load_context.render(charge("sature"))
        for needle in ("machine saturée", "RAM libre 900 Mo sur 28331", "engagement 86 %", "7 processus claude",
                       "2 serveur(s) de dev", "1 navigateur(s) Playwright", "port 3000 (RGAAudit, 1800 Mo)",
                       "En double pour un même dépôt : RGAAudit (ports 3000, 3001)", "proposer à l'utilisateur une décision",
                       "ne rien arrêter soi-même"):
            self.assertIn(needle, text)
        self.assertLess(len(text), 900)

    def test_render_survives_a_sparse_file(self):
        text = load_context.render({"niveau": "tendu"})
        self.assertIn("machine tendue", text)
        self.assertIn("0 serveur(s) de dev", text)
        self.assertNotIn("En double", text)


class Hook(unittest.TestCase):
    def test_silent_without_a_file(self):
        self.assertEqual(hook(os.path.join(tempfile.mkdtemp(), "absent.json")), "")

    def test_silent_when_the_file_is_stale(self):
        self.assertEqual(hook(write(charge("sature", age=3600))), "")

    def test_silent_when_the_machine_is_fine(self):
        self.assertEqual(hook(write(charge("ok", age=5))), "")

    def test_speaks_when_saturated_and_never_blocks(self):
        data = charge("sature", horodatage=datetime.now(timezone.utc).isoformat())
        text = hook(write(data))
        self.assertIn("machine saturée", text)
        self.assertIn("perf-pc stop <port>", text)
        for forbidden in ("permissionDecision", "decision", "block"):
            self.assertNotIn(forbidden, text)

    def test_speaks_when_tense(self):
        data = charge("tendu", horodatage=datetime.now(timezone.utc).isoformat(), serveurs_en_double=[])
        text = hook(write(data))
        self.assertIn("machine tendue", text)
        self.assertNotIn("En double", text)

    def test_garbage_input_never_fails(self):
        r = sh(sys.executable, os.path.join(HOOKS, "load-context.py"), input="pas du json",
               env={"KWA_CHARGE": write(charge("sature", horodatage=datetime.now(timezone.utc).isoformat()))})
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
