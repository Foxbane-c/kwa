"""perf-pc (tools/perf-pc, Windows) : veille en flux, serveurs regroupés par arbre, arrêt vérifié, sessions, créneaux.

Le script lit des relevés simulés quand on les lui donne (PERF_PC_PROCESSUS, PERF_PC_RELEVES, PERF_PC_RAM,
PERF_PC_PORTS, PERF_PC_KWA, PERF_PC_QUI) : aucun test ne lit ni n'arrête un processus réel, sauf l'arrêt, qui lance
lui-même l'arbre qu'il arrête. PowerShell démarre lentement sous charge : peu de tests, chacun vérifie beaucoup.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest

from helpers import git_bash

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
TOOL = os.path.join(ROOT, "tools", "perf-pc")
WRAPPER = os.path.join(TOOL, "perf-pc")
POWERSHELL = shutil.which("powershell.exe") or shutil.which("powershell")
BASH = git_bash()

windows_only = unittest.skipUnless(os.name == "nt" and POWERSHELL and BASH, "perf-pc : Windows, PowerShell et Git Bash")

WT_A = r"C:\dev\RGAAudit\.claude\worktrees\ui-vue-plan-rapport-admin-5cabb5"
WT_B = r"C:\dev\RGAAudit\.claude\worktrees\autre-chantier-1a2b3c"
CLI = r"C:\Users\x\AppData\Local\Claude-Data\claude-code\2.1.335\claude.exe --output-format stream-json"
APP = r'"C:\Program Files\WindowsApps\Claude_18_x64\app\claude.exe"'


def proc(pid, parent, nom, commande, mo, debut, cwd=""):
    return {"pid": pid, "parent": parent, "nom": nom, "commande": commande, "mo": mo,
            "debut": debut if "T" in debut else f"2026-12-07T{debut}:00", "cwd": cwd}


# La nuit du 2026-12-06 : un seul `nuxi dev --port 3218` vu comme trois serveurs (npx, nuxi.mjs, un enfant lancé
# depuis le node_modules d'un autre worktree), plus un second serveur légitime ailleurs.
NUIT = [
    proc(100, 4, "claude.exe", APP, 340, "20:00"),
    proc(200, 100, "claude.exe", CLI, 330, "20:10", WT_A),
    proc(201, 200, "cmd.exe", "cmd.exe /d /s /c npx -y @playwright/mcp", 5, "20:11", WT_A),
    proc(202, 201, "node.exe", "node npx-cli.js @playwright/mcp", 90, "20:11", WT_A),
    proc(203, 202, "chrome.exe", "chrome.exe --remote-debugging-pipe --user-data-dir=x", 400, "20:30", WT_A),
    proc(204, 200, "node.exe", "node basic-memory-mcp.js", 60, "20:11", WT_A),
    proc(300, 200, "bash.exe", "bash -c npx nuxi dev --port 3218", 4, "21:00", WT_A),
    proc(301, 300, "node.exe", r'"C:\Program Files\nodejs\node.exe" "C:\Program Files\nodejs\node_modules\npm\bin\npx-cli.js" nuxi dev --port 3218', 70, "21:00", WT_A),
    proc(302, 301, "node.exe", r"node C:\dev\RGAAudit\node_modules\nuxi\bin\nuxi.mjs dev --port 3218", 2400, "21:00", WT_A),
    proc(303, 302, "node.exe", WT_B + r"\node_modules\nuxt\dist\index.mjs --child", 75, "21:01", WT_A),
    proc(304, 302, "esbuild.exe", "esbuild --service", 30, "21:01", WT_A),
    proc(400, 4, "claude.exe", CLI, 280, "20:20", WT_B),
    proc(401, 400, "node.exe", "node basic-memory-mcp.js", 55, "20:21", WT_B),
    proc(500, 400, "node.exe", r"node C:\dev\RGAAudit\node_modules\nuxi\bin\nuxi.mjs dev --port 3317", 1800, "22:00", WT_B),
    # un orphelin dont le pid parent a été réutilisé par un processus plus jeune : ne doit pas lui être rattaché
    proc(600, 401, "node.exe", "node vite --port 5173", 300, "19:00", r"C:\dev\vieux"),
    # un serveur dont le shell a fini : rattaché par son dossier à la session du même worktree
    proc(700, 9999, "node.exe", r"node C:\dev\RGAAudit\node_modules\nuxi\bin\nuxi.mjs dev --port 3400", 900, "22:30", WT_B),
    # faux ami du motif : un worktree « vite-demo », un chemin qui contient « next » puis « dev »
    proc(800, 4, "node.exe", r"node C:\dev\vite-demo\node_modules\eslint\bin\eslint.js --next dev --port 9", 40, "21:30"),
    # navigateurs sans parent : un Playwright abandonné depuis longtemps, un Puppeteer d'audit (jamais arrêté)
    proc(900, 8888, "chrome.exe", r"chrome.exe --user-data-dir=C:\t\playwright_chromiumdev_profile-x --remote-debugging-pipe", 500, "2026-12-01T18:00:00"),
    proc(901, 8887, "chrome.exe", r"chrome.exe --user-data-dir=C:\t\puppeteer_dev_profile-y --remote-debugging-pipe", 700, "2026-12-01T18:00:00"),
]


def ps(*args, env=None, cwd=None, timeout=180):
    e = {**os.environ, **(env or {})}
    return subprocess.run([BASH, WRAPPER, *args], capture_output=True, encoding="utf-8", env=e, cwd=cwd,
                          timeout=timeout)


def snapshot(procs, ports=None):
    d = tempfile.mkdtemp()
    path = os.path.join(d, "processus.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(procs, f)
    env = {"PERF_PC_PROCESSUS": path, "PERF_PC_KWA": os.path.join(d, "kwa"),
           "PERF_PC_RAM": "1200,28331,60,76.9,35", "PERF_PC_PORTS": json.dumps(ports or {})}
    return env, d


@windows_only
class Veille(unittest.TestCase):
    def test_one_line_per_crossing_and_each_line_reaches_the_reader_at_once(self):
        d = tempfile.mkdtemp()
        releves = os.path.join(d, "releves.txt")
        with open(releves, "w", encoding="utf-8") as f:
            f.write("\n".join(["5000 10", "740 10", "638 10", "866 10", "700 10", "3000 10", "3100 10", "3200 10",
                               "3300 10", "3400 10"]) + "\n")
        env = {**os.environ, "PERF_PC_RELEVES": releves}
        p = subprocess.Popen([BASH, WRAPPER, "veille", "1500", "95", "1", "0"], stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, encoding="utf-8", env=env)
        lines, alive_at_alert = [], None
        for line in p.stdout:
            lines.append(line.rstrip("\n"))
            if "RAM basse" in line:
                alive_at_alert = p.poll() is None
        p.wait(timeout=120)
        self.assertEqual(p.returncode, 0, p.stderr.read())
        self.assertTrue(alive_at_alert, f"l'alerte n'est arrivée qu'à la fin : {lines}")
        self.assertEqual(sum("RAM basse" in l for l in lines), 1, lines)
        self.assertEqual(sum("RAM rétablie" in l for l in lines), 1, lines)
        self.assertIn("638 Mo", next(l for l in lines if "RAM basse" in l))
        self.assertFalse(any("\r" in l for l in lines))


@windows_only
class Serveurs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env, cls.dir = snapshot(NUIT, ports={"3317": 500})
        cls.serveurs = ps("serveurs", env=cls.env)
        cls.sentinelle = ps("sentinelle", env=cls.env)
        with open(os.path.join(cls.dir, "kwa", "charge.json"), encoding="utf-8-sig") as f:
            cls.charge = json.load(f)
        cls.sessions = ps("sessions", env=cls.env)

    def test_one_server_per_tree_attributed_to_the_worktree_of_its_root(self):
        out = self.serveurs.stdout
        self.assertEqual(self.serveurs.returncode, 0, self.serveurs.stderr)
        lines = [l for l in out.splitlines() if l.startswith("port ")]
        self.assertEqual(len(lines), 4, out)
        l3218 = next(l for l in lines if l.startswith("port 3218"))
        self.assertIn("ui-vue-plan-rapport-admin-5cabb5", l3218)
        self.assertIn("2575 Mo", l3218)  # 70 + 2400 + 75 + 30 : tout l'arbre, sans le bash de la session
        self.assertIn("session pid 200", l3218)
        self.assertNotIn("inconnu", out)
        self.assertNotIn("port 9 ", out, "eslint dans un worktree vite-demo n'est pas un serveur de dev")
        self.assertIn("autre-chantier-1a2b3c", next(l for l in lines if l.startswith("port 3317")))
        self.assertIn("vieux", next(l for l in lines if l.startswith("port 5173")))
        self.assertIn("sans session", next(l for l in lines if l.startswith("port 5173")))
        self.assertIn("session pid 400 (même dossier)", next(l for l in lines if l.startswith("port 3400")))

    def test_charge_json_has_groups_sessions_and_only_true_doubles(self):
        c = self.charge
        ports = sorted(s["port"] for s in c["serveurs"])
        self.assertEqual(ports, ["3218", "3317", "3400", "5173"])
        s = next(s for s in c["serveurs"] if s["port"] == "3218")
        self.assertEqual(sorted(s["pids"]), [301, 302, 303, 304])
        self.assertEqual(s["depot"], WT_A)
        self.assertEqual(s["session"], WT_A)
        self.assertEqual(c["serveurs_en_double"], [{"depot": WT_B, "ports": ["3317", "3400"]}])  # un vrai doublon
        self.assertEqual(c["claude"]["sessions"], 2)
        self.assertEqual(c["claude"]["processus"], 3)
        first = next(x for x in c["sessions"] if x["pid"] == 200)
        self.assertEqual(first["mcp"], 2)  # deux serveurs MCP node, le navigateur à part, le serveur de dev exclu
        self.assertEqual(first["navigateurs_mo"], 400)
        self.assertEqual(first["dossier"], WT_A)
        self.assertEqual(c["niveau"], "tendu")

    def test_sessions_command_names_each_session_and_its_weight(self):
        out = self.sessions.stdout
        self.assertEqual(self.sessions.returncode, 0, self.sessions.stderr)
        self.assertIn("2 sessions Claude Code", out)
        self.assertIn("ui-vue-plan-rapport-admin-5cabb5", out)
        self.assertIn("2 MCP", out)
        self.assertIn("application Claude", out)
        self.assertIn("auto_archive_on_pr_close", out)


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def listening(port):
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def alive(pid):
    out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, encoding="utf-8",
                         errors="replace").stdout
    return str(pid) in out


@windows_only
class Garde(unittest.TestCase):
    def test_half_simulations_are_refused(self):
        env, _ = snapshot(NUIT)
        del env["PERF_PC_KWA"]
        r = ps("sentinelle", env=env)
        self.assertEqual(r.returncode, 2, r.stdout)
        self.assertIn("vrai ~/.kwa", r.stdout)
        r = ps("stop", "3999", env={"PERF_PC_PORTS": "{}"})
        self.assertEqual(r.returncode, 2, r.stdout)

    def test_orphans_only_old_playwright_never_puppeteer(self):
        env, _ = snapshot(NUIT)
        r = ps("orphelins", env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("pid 900", r.stdout)
        self.assertNotIn("pid 901", r.stdout)
        self.assertNotIn("pid 203", r.stdout)


@windows_only
@unittest.skipUnless(shutil.which("node"), "node absent")
class Stop(unittest.TestCase):
    def test_stop_kills_the_whole_tree_and_checks_the_port(self):
        port = free_port()
        child = ("const http=require('http');http.createServer((q,r)=>r.end('ok')).listen(%d,'127.0.0.1');"
                 "setInterval(()=>{},1000)" % port)
        parent = ("const cp=require('child_process');const c=cp.spawn(process.execPath,['-e',process.argv[1],'--',"
                  "'nuxi','dev','--port','%d'],{stdio:'inherit'});console.log(c.pid);setInterval(()=>{},1000)" % port)
        root = subprocess.Popen(["node", "-e", parent, child, "--", "nuxi", "dev", "--port", str(port)],
                                stdout=subprocess.PIPE, encoding="utf-8")
        try:
            grandchild = int(root.stdout.readline())
            for _ in range(50):
                if listening(port):
                    break
                time.sleep(0.2)
            self.assertTrue(listening(port))
            r = ps("stop", str(port))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn(f"arrêté et vérifié : port {port} libre", r.stdout)
            self.assertFalse(listening(port))
            self.assertFalse(alive(grandchild), "l'enfant tourne encore")
            root.wait(timeout=10)
            again = ps("stop", str(port))
            self.assertEqual(again.returncode, 1, again.stdout)
        finally:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(root.pid)], capture_output=True)


@windows_only
class Creneaux(unittest.TestCase):
    def test_one_heavy_slot_at_a_time_with_ram_check_and_release(self):
        env, d = snapshot(NUIT)
        env["PERF_PC_RAM"] = "6000,28331,40,76.9,10"
        a = ps("reserver", "audit", "50", "audit Puppeteer", env={**env, "PERF_PC_QUI": WT_A})
        self.assertEqual(a.returncode, 0, a.stdout + a.stderr)
        self.assertIn("réservé", a.stdout)
        b = ps("reserver", "recette", env={**env, "PERF_PC_QUI": WT_B})
        self.assertEqual(b.returncode, 3, b.stdout + b.stderr)
        self.assertIn("ui-vue-plan-rapport-admin-5cabb5", b.stdout)
        listing = ps("creneaux", env=env)
        self.assertIn("audit Puppeteer", listing.stdout)
        again = ps("reserver", "audit", "60", env={**env, "PERF_PC_QUI": WT_A})
        self.assertEqual(again.returncode, 0, again.stdout)  # la même session prolonge
        self.assertEqual(len(os.listdir(os.path.join(d, "kwa", "creneaux"))), 1)
        free = ps("liberer", env={**env, "PERF_PC_QUI": WT_A})
        self.assertEqual(free.returncode, 0, free.stdout)
        self.assertEqual(os.listdir(os.path.join(d, "kwa", "creneaux")), [])
        low = ps("reserver", "recette", env={**env, "PERF_PC_QUI": WT_B, "PERF_PC_RAM": "2000,28331,60,76.9,10"})
        self.assertEqual(low.returncode, 3, low.stdout)
        self.assertIn("RAM libre", low.stdout)
        other = ps("reserver", "e2e", env={**env, "PERF_PC_QUI": WT_B, "PERF_PC_RAM": "9000,28331,40,76.9,10"})
        self.assertEqual(other.returncode, 0, other.stdout)
        steal = ps("liberer", "autre-chantier-1a2b3c", env={**env, "PERF_PC_QUI": WT_A})
        self.assertEqual(steal.returncode, 3, steal.stdout)
        self.assertIn("autre session", steal.stdout)
        bad = ps("reserver", "inconnu", env=env)
        self.assertEqual(bad.returncode, 2, bad.stdout)

    def test_expired_slots_are_ignored_and_purged(self):
        env, d = snapshot(NUIT)
        env["PERF_PC_RAM"] = "9000,28331,40,76.9,10"
        os.makedirs(os.path.join(d, "kwa", "creneaux"))
        with open(os.path.join(d, "kwa", "creneaux", "vieux.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "vieux", "qui": WT_B, "quoi": "audit", "mo": 3000, "pid": 0,
                       "debut": "2026-12-06T20:00:00+01:00", "expire": "2026-12-06T21:00:00+01:00"}, f)
        r = ps("reserver", "e2e", env={**env, "PERF_PC_QUI": WT_A})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertNotIn("vieux.json", os.listdir(os.path.join(d, "kwa", "creneaux")))


@windows_only
class Worktrees(unittest.TestCase):
    def test_lists_size_activity_and_never_deletes(self):
        racine = tempfile.mkdtemp()
        wt = os.path.join(racine, "Projet", ".claude", "worktrees", "vieux-chantier")
        os.makedirs(wt)
        with open(os.path.join(wt, "gros.bin"), "wb") as f:
            f.write(b"\0" * (3 * 1024 * 1024))
        env, _ = snapshot(NUIT)
        r = ps("worktrees", racine, env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("vieux-chantier", r.stdout)
        self.assertIn("3 Mo", r.stdout)
        self.assertTrue(os.path.isfile(os.path.join(wt, "gros.bin")))


if __name__ == "__main__":
    unittest.main()
