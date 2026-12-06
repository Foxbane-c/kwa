#!/usr/bin/env python3
"""Point d'entrée des hooks livrés par le plugin Kwa (Claude Code) et par `kwa hook` (Codex) : `run.py <hook>`.

Plusieurs noms à la suite (`run.py readonly-bash guard-git guard-delete …`) s'enchaînent dans ce même processus :
le premier qui rend une décision ou refuse l'emporte, les suivants ne tournent pas. Un seul démarrage de Python par
commande au lieu d'un par garde : sous une machine chargée, c'est la différence entre un garde qui répond et un garde
sauté (« didn't answer in time »).

Un plugin est actif dans tous les projets de la machine. Ce lanceur ne passe la main au hook que si le projet a
adopté Kwa (une politique `.claude/kwa.policy.json`, dans le dossier ou dans le dépôt principal pour un worktree)
et que le module du hook y est activé (`modules` de la politique). Un projet encore installé par copie
(`.claude/kwa/state.json`) garde ses propres hooks : le plugin s'efface pour ne pas tout lancer deux fois.
"""
from __future__ import annotations

import io
import json
import os
import runpy
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import _kwa  # noqa: E402, F401  règle les flux en UTF-8 avant la lecture de la charge

HOOK_MODULE = {
    "guard-secrets": "core", "guard-git": "core", "guard-delete": "core", "guard-write": "core", "guard-policy": "core",
    "load-context": "core",
    "skills-router": "core", "readonly-bash": "craft",  # sous plugin, le routeur porte aussi les règles communes
    "memory-context": "memory", "memory-nudge": "memory", "journal-compact": "memory", "journal-end": "memory",
    "signal-prompt": "memory", "activity-log": "memory",
    "guard-github": "issue-flow",
    "format-after-edit": "verify", "verify-stop": "verify",
}
DEFAULT_MODULES = ["core", "craft", "memory", "issue-flow"]  # politique sans champ « modules »
REVIEWER = {"kwa:reviewer", "kwa-reviewer"}  # nom de l'agent sous plugin, puis en copie


def policy_path(root: str) -> str:
    """La politique du dossier, sinon celle du dépôt principal (un worktree créé avant son commit n'en a pas)."""
    own = os.path.join(root, ".claude", "kwa.policy.json")
    if os.path.isfile(own):
        return own
    if not os.path.isfile(os.path.join(root, ".git")):  # pas un worktree : rien à chercher ailleurs
        return ""
    r = subprocess.run(["git", "-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"],
                       capture_output=True, encoding="utf-8", errors="replace")
    if r.returncode == 0 and r.stdout.strip():
        main = os.path.join(os.path.dirname(r.stdout.strip()), ".claude", "kwa.policy.json")
        if os.path.isfile(main):
            return main
    return ""


def wanted(name: str, payload: dict, policy: dict) -> bool:
    """Ce garde a-t-il quelque chose à dire ici : module activé dans la politique, agent concerné."""
    modules = policy.get("modules") if isinstance(policy, dict) else None
    if HOOK_MODULE[name] not in (modules or DEFAULT_MODULES):
        return False
    if name == "readonly-bash" and payload.get("agent_type") not in REVIEWER:
        return False
    return True


def run_one(name: str, raw: str) -> tuple[str, int]:
    """Lance un garde dans ce processus ; rend ce qu'il a imprimé et son code de sortie."""
    out = io.StringIO()
    real_stdout, real_stdin, real_argv = sys.stdout, sys.stdin, sys.argv
    sys.stdout, sys.stdin = out, io.StringIO(raw)
    sys.argv = [os.path.join(HERE, f"{name}.py")]
    code = 0
    try:
        runpy.run_path(sys.argv[0], run_name="__main__")
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    finally:
        sys.stdout, sys.stdin, sys.argv = real_stdout, real_stdin, real_argv
    return out.getvalue(), code


def main() -> int:
    names = [n for n in sys.argv[1:] if n in HOOK_MODULE]
    unknown = [n for n in sys.argv[1:] if n not in HOOK_MODULE]
    if unknown:
        print(f"kwa : hook inconnu {unknown}", file=sys.stderr)
    if not names:
        return 0
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except ValueError:
        payload = {}
    root = os.path.realpath(os.environ.get("CLAUDE_PROJECT_DIR") or os.environ.get("KWA_PROJECT_DIR")
                            or payload.get("cwd") or os.getcwd())
    if any(os.path.isfile(os.path.join(root, ".claude", d, "state.json")) for d in ("kwa", "kata")):
        return 0
    path = policy_path(root)
    if not path:
        return 0
    try:
        with open(path, encoding="utf-8") as f:
            policy = json.load(f)
    except (OSError, ValueError):
        policy = {}
    os.environ["KWA_RUNTIME"] = "plugin"
    os.environ.setdefault("KWA_PROJECT_DIR", root)
    if path != os.path.join(root, ".claude", "kwa.policy.json"):
        os.environ["KWA_POLICY"] = path
    for name in names:
        if not wanted(name, payload, policy):
            continue
        printed, code = run_one(name, raw)
        if printed.strip() or code != 0:
            sys.stdout.write(printed)
            sys.stdout.flush()
            return code
    return 0


if __name__ == "__main__":
    sys.exit(main())
