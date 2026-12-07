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


def hook(path, cwd=None, session=None):
    cwd = cwd or tempfile.mkdtemp()
    r = sh(sys.executable, os.path.join(HOOKS, "load-context.py"),
           input=json.dumps({"cwd": cwd, "prompt": "x", "session_id": session or os.path.basename(cwd)}),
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

    def test_render_has_figures_owners_and_least_destructive_first(self):
        data = charge("sature", sessions=[
            {"pid": 1, "dossier": "C:\dev\RGAAudit\.claude\worktrees\wt-a", "total_mo": 4200, "mcp": 7},
            {"pid": 2, "dossier": "C:\dev\RGAAudit\.claude\worktrees\wt-b", "total_mo": 900, "mcp": 5}],
            serveurs=[{"port": "3218", "mo": 2579, "depot": "C:\dev\RGAAudit\.claude\worktrees\wt-a",
                       "session": "C:\dev\RGAAudit\.claude\worktrees\wt-a"},
                      {"port": "3317", "mo": 1800, "depot": "C:\dev\RGAAudit\.claude\worktrees\wt-b",
                       "session": "C:\dev\RGAAudit\.claude\worktrees\wt-b"}],
            serveurs_en_double=[], claude={"processus": 21, "sessions": 2})
        text = load_context.render(data, here=["C:\dev\RGAAudit\.claude\worktrees\wt-b\sous-dossier"],
                                   before="tendu")
        for needle in ("machine saturée (avant : tendue)", "RAM libre 900 Mo sur 28331", "engagement 86 %",
                       "2 session(s) Claude Code", "wt-a 4,1 Go, 7 MCP", "wt-b 900 Mo, 5 MCP (cette session)",
                       "port 3218 (wt-a, 2,5 Go, session wt-a)", "port 3317 (wt-b, 1,8 Go, cette session)",
                       "proposer à l'utilisateur une décision", "ne rien arrêter soi-même", "perf-pc stop <port>",
                       "perf-pc serveurs"):
            self.assertIn(needle, text)
        order = [text.index(k) for k in ("archiver une session", "fermer un navigateur", "différer le travail",
                                         "arrêter un serveur")]
        self.assertEqual(order, sorted(order))
        self.assertLess(len(text), 1400)

    def test_render_keeps_reading_the_old_format(self):
        text = load_context.render(charge("sature"))
        for needle in ("7 processus claude", "port 3000 (RGAAudit, 1,8 Go, sans session)",
                       "Deux serveurs pour un même worktree : RGAAudit (ports 3000, 3001)"):
            self.assertIn(needle, text)

    def test_render_survives_a_sparse_file(self):
        text = load_context.render({"niveau": "tendu"})
        self.assertIn("machine tendue", text)
        self.assertIn("0 serveur(s) de dev", text)
        self.assertNotIn("Deux serveurs", text)


def fresh(level, **extra):
    return charge(level, horodatage=datetime.now(timezone.utc).isoformat(), **extra)


class Hook(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.path = os.path.join(self.dir, "charge.json")

    def put(self, data):
        with open(self.path, "w", encoding="utf-8") as f:
            json.dump(data, f)
        return self.path

    def test_silent_without_a_file(self):
        self.assertEqual(hook(os.path.join(tempfile.mkdtemp(), "absent.json")), "")

    def test_silent_when_the_file_is_stale(self):
        self.assertEqual(hook(self.put(charge("sature", age=3600))), "")

    def test_silent_when_the_machine_is_fine(self):
        self.assertEqual(hook(self.put(fresh("ok"))), "")

    def test_speaks_when_saturated_and_never_blocks(self):
        text = hook(self.put(fresh("sature")))
        self.assertIn("machine saturée", text)
        self.assertIn("perf-pc stop <port>", text)
        for forbidden in ("permissionDecision", "decision\"", "block"):
            self.assertNotIn(forbidden, text)

    def test_says_it_once_per_session_then_only_on_change(self):
        self.assertIn("machine tendue", hook(self.put(fresh("tendu", serveurs_en_double=[])), session="A"))
        self.assertEqual(hook(self.put(fresh("tendu", serveurs_en_double=[])), session="A"), "")
        self.assertIn("machine tendue", hook(self.path, session="B"), "chaque session a son premier message")
        self.assertIn("(avant : tendue)", hook(self.put(fresh("sature", serveurs_en_double=[])), session="A"))
        more = fresh("sature", serveurs_en_double=[])
        more["serveurs"] = more["serveurs"] + [{"port": "3400", "mo": 2000, "depot": "C:\dev\Autre"}]
        self.assertIn("port 3400", hook(self.put(more), session="A"), "un serveur de plus mérite un message")
        self.assertEqual(hook(self.put(more), session="A"), "")
        self.assertIn("revenue à la normale", hook(self.put(fresh("ok")), session="A"))
        self.assertEqual(hook(self.put(fresh("ok")), session="A"), "")

    def test_a_new_heavy_slot_is_news_and_is_shown(self):
        hook(self.put(fresh("tendu")), session="A")
        os.makedirs(os.path.join(self.dir, "creneaux"))
        end = (datetime.now(timezone.utc) + timedelta(minutes=40)).isoformat()
        with open(os.path.join(self.dir, "creneaux", "wt-b.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "wt-b", "qui": "C:\dev\wt-b", "quoi": "audit Puppeteer", "mo": 3000, "expire": end}, f)
        with open(os.path.join(self.dir, "creneaux", "vieux.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "vieux", "qui": "C:\dev\wt-c", "quoi": "e2e", "expire": "2026-01-01T00:00:00+00:00"}, f)
        text = hook(self.path, session="A")
        self.assertIn("Créneau lourd réservé : audit Puppeteer par wt-b", text)
        self.assertNotIn("e2e", text)

    def test_garbage_input_never_fails(self):
        r = sh(sys.executable, os.path.join(HOOKS, "load-context.py"), input="pas du json",
               env={"KWA_CHARGE": self.put(fresh("sature"))})
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
