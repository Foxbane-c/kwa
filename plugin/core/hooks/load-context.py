#!/usr/bin/env python3
"""UserPromptSubmit : la charge de la machine, lue dans ~/.kwa/charge.json (écrit par `perf-pc sentinelle`).

Le hook ne parle qu'au changement, pour chaque session : passage à « tendue » ou « saturée », retour à la normale,
ou changement de la liste des serveurs de dev ou des créneaux lourds réservés. Tant que rien ne bouge, il se tait (le
2026-12-06, il répétait le même texte à chaque message de chaque session). Quand il parle, il nomme le worktree de chaque
session et de chaque serveur, signale ce qui appartient à la session courante, et range les recommandations de la moins
destructive à la plus destructive. Il ne bloque jamais, n'arrête rien, ne lance rien. Un fichier absent, illisible ou
de plus de deux minutes vaut silence. KWA_CHARGE remplace le chemin du fichier (tests) ; l'état « déjà dit » de chaque
session et les créneaux vivent à côté (charge-vu/, creneaux/).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _kwa import add_context, load_payload  # noqa: E402

MAX_AGE = 120  # secondes : au-delà, la mesure ne dit plus rien de l'instant
SEEN_TTL = 2 * 86400  # un état « déjà dit » de plus de deux jours appartient à une session finie
LEVELS = ("tendu", "sature")
WORD = {"tendu": "tendue", "sature": "saturée", "ok": "normale"}
FRACTION_RE = re.compile(r"(\.\d{6})\d+")  # PowerShell écrit 7 décimales, fromisoformat en accepte 6


def charge_path() -> str:
    return os.environ.get("KWA_CHARGE") or os.path.join(os.path.expanduser("~"), ".kwa", "charge.json")


def parse_time(text: str) -> datetime | None:
    try:
        t = datetime.fromisoformat(FRACTION_RE.sub(r"\1", str(text)))
    except (TypeError, ValueError):
        return None
    return t if t.tzinfo else t.astimezone()


def read_charge(path: str, now: datetime | None = None, max_age: int = MAX_AGE) -> dict | None:
    """La charge si le fichier existe, se lit et date de moins de max_age secondes ; None sinon."""
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    written = parse_time(data.get("horodatage", ""))
    if written is None:
        return None
    now = now or datetime.now(timezone.utc)
    if not (-5 <= (now - written).total_seconds() <= max_age):  # 5 s de tolérance d'horloge
        return None
    return data


def read_slots(folder: str, now: datetime | None = None) -> list[dict]:
    """Les créneaux lourds réservés et non expirés (`perf-pc reserver`), lus directement : plus frais que charge.json."""
    now = now or datetime.now(timezone.utc)
    slots = []
    try:
        names = sorted(n for n in os.listdir(folder) if n.endswith(".json"))
    except OSError:
        return []
    for name in names[:20]:
        try:
            with open(os.path.join(folder, name), encoding="utf-8-sig") as f:
                slot = json.load(f)
        except (OSError, ValueError):
            continue
        end = parse_time(slot.get("expire", "")) if isinstance(slot, dict) else None
        if end and end > now:
            slots.append({**slot, "_fin": end})
    return slots


def _short(text, limit: int = 80) -> str:
    """Un texte libre venu d'une autre session (quoi, dossier) : une ligne, borné, avant d'entrer dans un contexte."""
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _base(path) -> str:
    return _short(os.path.basename(str(path or "").rstrip("\\/")), 60)


def _norm(path) -> str:
    return os.path.normcase(os.path.normpath(str(path))) if path else ""


def _mine(path, here: list[str]) -> bool:
    p = _norm(path)
    return bool(p) and any(h == p or h.startswith(p + os.sep) for h in here)


def _go(mo) -> str:
    try:
        mo = float(mo)
    except (TypeError, ValueError):
        return "?"
    return f"{mo / 1024:.1f} Go".replace(".", ",") if mo >= 1024 else f"{round(mo)} Mo"


def signature(charge: dict, slots: list[dict]) -> str:
    """Ce qui, en changeant, mérite un nouveau message : niveau, serveurs (port et dépôt), créneaux réservés."""
    servers = sorted(f"{s.get('port')}@{_norm(s.get('depot'))}" for s in charge.get("serveurs") or [] if isinstance(s, dict))
    held = sorted(f"{s.get('id')}@{s.get('expire')}" for s in slots)
    return json.dumps([charge.get("niveau"), servers, held])


def render(charge: dict, here: list[str] | None = None, slots: list[dict] | None = None, before: str | None = None) -> str:
    """Le message pour l'agent : chiffres, propriétaires, créneaux, recommandations de la moins à la plus destructive."""
    here = [_norm(h) for h in (here or []) if h]
    slots = slots or []
    ram = charge.get("ram") or {}
    servers = [s for s in charge.get("serveurs") or [] if isinstance(s, dict)]
    sessions = [s for s in charge.get("sessions") or [] if isinstance(s, dict)]
    browsers = charge.get("navigateurs") or []
    doubles = charge.get("serveurs_en_double") or []
    claude = charge.get("claude") or {}
    level = str(charge.get("niveau"))
    head = f"Kwa charge : machine {WORD.get(level, level)}"
    if before and before != level:
        head += f" (avant : {WORD.get(before, before)})"
    parts = [head + "."]
    facts = []
    if ram.get("libre_mo") is not None:
        facts.append(f"RAM libre {ram['libre_mo']} Mo sur {ram.get('total_mo', '?')}")
    if ram.get("engagement_pct") is not None:
        facts.append(f"engagement {ram['engagement_pct']} % ({ram.get('engage_go', '?')} / {ram.get('limite_go', '?')} Go)")
    if claude.get("sessions") is not None:
        facts.append(f"{claude['sessions']} session(s) Claude Code")
    elif claude.get("processus") is not None:
        facts.append(f"{claude['processus']} processus claude")
    facts.append(f"{len(servers)} serveur(s) de dev")
    facts.append(f"{len(browsers)} navigateur(s) Playwright")
    parts.append(", ".join(facts) + ".")
    if sessions:
        top = sorted(sessions, key=lambda s: -(s.get("total_mo") or 0))[:4]
        parts.append("Sessions : " + " ; ".join(
            f"{_base(s.get('dossier')) or 'dossier illisible'} {_go(s.get('total_mo'))}, {s.get('mcp', '?')} MCP"
            + (" (cette session)" if _mine(s.get("dossier"), here) else "") for s in top) + ".")
    if servers:
        parts.append("Serveurs : " + " ; ".join(
            f"port {s.get('port', '?')} ({_base(s.get('depot')) or 'dossier illisible'}, {_go(s.get('mo'))}"
            + (", cette session" if _mine(s.get("session") or s.get("depot"), here)
               else f", session {_base(s.get('session'))}" if s.get("session") else ", sans session") + ")"
            for s in servers) + ".")
    if doubles:
        parts.append("Deux serveurs pour un même worktree : " + " ; ".join(
            f"{_base(d.get('depot'))} (ports {', '.join(str(p) for p in d.get('ports', []))})" for d in doubles) + ".")
    if slots:
        parts.append("Créneau lourd réservé : " + " ; ".join(
            f"{_short(s.get('quoi', '?'))} par {_base(s.get('qui'))}"
            + (" (cette session)" if _mine(s.get("qui"), here) else "")
            + f" jusqu'à {s['_fin'].astimezone().strftime('%H:%M')}" for s in slots) + ".")
    if level in LEVELS:
        steps = []
        if len(sessions) > 1 or not sessions:
            steps.append("archiver une session terminée (`perf-pc sessions`)")
        if browsers:
            steps.append("fermer un navigateur de recette inactif (`perf-pc navigateurs`, `perf-pc orphelins`)")
        steps.append("différer le travail lourd, ou le réserver avant de le lancer (`perf-pc reserver <profil>`, un pic à la fois)")
        if servers:
            steps.append("arrêter un serveur de dev qui ne sert plus, d'abord le sien (`perf-pc stop <port>`, "
                         "puis vérifier avec `perf-pc serveurs`)")
        parts.append("Dans l'ordre, du moins au plus destructif : " + " ; ".join(
            f"{i}. {s}" for i, s in enumerate(steps, 1)) + ".")
        parts.append("Consigne : proposer à l'utilisateur une décision ; ne rien arrêter soi-même, ne rien lancer de "
                     "lourd sans son accord ni sans créneau.")
    return " ".join(parts)


def seen_path(charge_file: str, key: str) -> str:
    folder = os.path.join(os.path.dirname(os.path.abspath(charge_file)), "charge-vu")
    return os.path.join(folder, hashlib.sha1(key.encode("utf-8")).hexdigest()[:16] + ".json")


def _purge(folder: str) -> None:
    try:
        for name in os.listdir(folder):
            p = os.path.join(folder, name)
            if time.time() - os.path.getmtime(p) > SEEN_TTL:
                os.remove(p)
    except OSError:
        pass


def decide(charge: dict, slots: list[dict], seen: dict | None) -> tuple[str | None, str | None]:
    """(raison de parler ou None, niveau précédent). Parle à l'entrée en tension, au retour à la normale, et quand
    les serveurs ou les créneaux changent pendant la tension ; jamais deux fois pour le même état."""
    level = charge.get("niveau")
    before = (seen or {}).get("niveau")
    if level in LEVELS:
        if not seen or seen.get("signature") != signature(charge, slots):
            return "alerte", before
        return None, before
    if level == "ok" and before in LEVELS:
        return "retablie", before
    return None, before


def main() -> int:
    payload = load_payload() or {}
    try:
        path = charge_path()
        charge = read_charge(path)
        if not charge:
            return 0
        slots = read_slots(os.path.join(os.path.dirname(os.path.abspath(path)), "creneaux"))
        here = [payload.get("cwd") or "", os.environ.get("CLAUDE_PROJECT_DIR") or ""]
        key = str(payload.get("session_id") or payload.get("transcript_path") or _norm(here[0] or here[1]) or "inconnue")
        state = seen_path(path, key)
        try:
            with open(state, encoding="utf-8") as f:
                seen = json.load(f)
        except (OSError, ValueError):
            seen = None
        reason, before = decide(charge, slots, seen)
        if reason == "alerte":
            add_context("UserPromptSubmit", render(charge, here, slots, before))
        elif reason == "retablie":
            add_context("UserPromptSubmit", f"Kwa charge : machine revenue à la normale (avant : {WORD.get(before, before)}). "
                                            "Un travail lourd différé peut reprendre, après réservation (`perf-pc reserver <profil>`).")
        os.makedirs(os.path.dirname(state), exist_ok=True)
        with open(state, "w", encoding="utf-8") as f:
            json.dump({"niveau": charge.get("niveau"), "signature": signature(charge, slots)}, f)
        _purge(os.path.dirname(state))
    except Exception:  # noqa: BLE001  un relevé de charge ne doit jamais gêner un message
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
