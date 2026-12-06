#!/usr/bin/env python3
"""UserPromptSubmit : la charge de la machine, lue dans ~/.kwa/charge.json (écrit par `perf-pc sentinelle`).

Quand la sentinelle dit « tendu » ou « sature », l'agent reçoit les chiffres, les serveurs de dev en double pour un
même dépôt, et la consigne : proposer une décision à l'utilisateur, ne rien arrêter seul. Le hook ne bloque jamais,
n'arrête rien, ne lance rien. Un fichier absent, illisible ou de plus de deux minutes vaut silence : une mesure
périmée dirait n'importe quoi. KWA_CHARGE remplace le chemin du fichier (tests).
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _kwa import add_context, load_payload  # noqa: E402

MAX_AGE = 120  # secondes : au-delà, la mesure ne dit plus rien de l'instant
LEVELS = ("tendu", "sature")
WORD = {"tendu": "tendue", "sature": "saturée"}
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


def render(charge: dict) -> str:
    """Le message pour l'agent : chiffres, doublons, consigne. Court, factuel, sans ordre d'arrêt."""
    ram = charge.get("ram") or {}
    servers = charge.get("serveurs") or []
    browsers = charge.get("navigateurs") or []
    doubles = charge.get("serveurs_en_double") or []
    claude = (charge.get("claude") or {}).get("processus")
    parts = [f"Kwa charge : machine {WORD.get(str(charge.get('niveau')), str(charge.get('niveau')))}."]
    facts = []
    if ram.get("libre_mo") is not None:
        facts.append(f"RAM libre {ram['libre_mo']} Mo sur {ram.get('total_mo', '?')}")
    if ram.get("engagement_pct") is not None:
        facts.append(f"engagement {ram['engagement_pct']} % ({ram.get('engage_go', '?')} / {ram.get('limite_go', '?')} Go)")
    if claude is not None:
        facts.append(f"{claude} processus claude")
    facts.append(f"{len(servers)} serveur(s) de dev")
    facts.append(f"{len(browsers)} navigateur(s) Playwright")
    parts.append(", ".join(facts) + ".")
    if servers:
        parts.append("Serveurs : " + " ; ".join(
            f"port {s.get('port', '?')} ({os.path.basename(str(s.get('depot') or '')) or 'dépôt inconnu'}, {s.get('mo', '?')} Mo)"
            for s in servers) + ".")
    if doubles:
        parts.append("En double pour un même dépôt : " + " ; ".join(
            f"{os.path.basename(str(d.get('depot') or ''))} (ports {', '.join(str(p) for p in d.get('ports', []))})"
            for d in doubles) + ".")
    parts.append("Consigne : proposer à l'utilisateur une décision (arrêter tel serveur avec `perf-pc stop <port>`, "
                 "fermer tel navigateur, différer le travail lourd) ; ne rien arrêter soi-même, ne rien lancer de lourd "
                 "sans son accord.")
    return " ".join(parts)


def main() -> int:
    load_payload()
    try:
        charge = read_charge(charge_path())
    except Exception:  # noqa: BLE001  un relevé de charge ne doit jamais gêner un message
        charge = None
    if charge and charge.get("niveau") in LEVELS:
        add_context("UserPromptSubmit", render(charge))
    return 0


if __name__ == "__main__":
    sys.exit(main())
