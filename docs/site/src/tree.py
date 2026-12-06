"""Arborescence de Kwa, générée à partir du manifeste : ce que `kwa init` écrit dans un projet (de la configuration),
ce que contient le plugin (skills, gardes, hooks, règles, outils), et le dépôt de Kwa.

Chaque fichier a une description d'une ligne, un type (couleur), les modules qui l'installent, un lien vers son code source
et, pour les skills et les hooks, un lien vers la carte. Rien n'est écrit à la main sauf les descriptions : un test vérifie
qu'aucun fichier n'en manque et que les liens vers la carte pointent vers des nœuds qui existent.
"""
from __future__ import annotations

import html
import os
import re

import pictos

REPO = "https://github.com/nesyouyou/kwa"

HOOK_NODE = {  # fichier de hook ou de garde -> nœud de la carte
    "guard-secrets.py": "g:secrets", "guard-git.py": "g:git", "guard-delete.py": "g:delete", "guard-policy.py": "g:policy",
    "guard-github.py": "g:github", "guard-write.py": "g:write", "skills-router.py": "h:router", "memory-context.py": "h:memctx",
    "format-after-edit.py": "h:format", "verify-stop.py": "h:verify", "memory-nudge.py": "h:nudge", "signal-prompt.py": "h:signal",
    "journal-compact.py": "h:compact", "journal-end.py": "h:end", "load-context.py": "h:load",
}

DESC = {  # fichiers installés : une ligne chacun
    "guard-secrets.py": "Refuse de lire .env, clés SSH, jetons et trousseau.",
    "guard-git.py": "Pas de commit ni de push sur main ; push forcé refusé ; push de branche confirmé.",
    "guard-delete.py": "Suppression récursive hors du dépôt ou à cible calculée : refus ou demande.",
    "guard-write.py": "Pas de code produit sur main, pas de secret en clair ; demande avant de toucher à .claude/kwa/.",
    "guard-policy.py": "Applique les règles bash.deny et bash.ask de la politique du projet.",
    "guard-github.py": "Une PR doit porter « Closes #N » ; fusion refusée sans issue liée ni preuve.",
    "_kwa.py": "Briques communes des gardes : découpe des commandes, lecture de la politique.",
    "_journal.py": "Journal des sessions, signaux d'apprentissage et masquage des secrets.",
    "activity-log.py": "Note chaque événement de la session dans le journal d'activité : skill, outil et sa brique, sous-agent, fin de tour.",
    "_activity.py": "Journal d'activité : un fichier par session, plafonné et purgé, sans contenu de fichier ni de prompt.",
    "skills-router.py": "Injecte au démarrage la table « quand → skill », filtrée sur les skills installées.",
    "memory-context.py": "Reprise de session : dernière entrée du journal, état git, notes en attente.",
    "load-context.py": "Charge de la machine (~/.kwa/charge.json de perf-pc) : chiffres et consigne quand c'est tendu ou saturé ; n'arrête rien.",
    "memory-nudge.py": "Demande le journal et invite à capitaliser, une seule fois par session.",
    "journal-compact.py": "Sauvegarde les faits de la session avant la compaction.",
    "journal-end.py": "Filet à la fermeture : écrit les faits d'une session non racontée.",
    "signal-prompt.py": "Range les « retiens : » et les corrections dans les notes, sans modèle.",
    "format-after-edit.py": "Formate seulement les fichiers nouveaux, signale les autres.",
    "verify-stop.py": "Refuse de rendre la main sur du rouge (opt-in).",
    "kwa-start": "Ouvre l'issue, la branche et le worktree du workflow.",
    "kwa-memory": "Notes, journal des sessions et digest pour /kwa:learn.",
    "kwa-hygiene": "Contrôle d'hygiène avant une remise (secrets, noms, mesures datées).",
    "router.md": "La table de routage des skills, injectée au démarrage.",
    "kwa-git-discipline.md": "Discipline git : branche de travail, commit et publication sur demande.",
    "kwa-writing-standard.md": "Format des commits, des branches et des pull requests.",
    "kwa-github-workflow.md": "Le workflow : issue, branche, preuve, pull request.",
    "kwa-client-handover.md": "Règle de remise à un client : les quatre tests avant de livrer un dépôt.",
    "pull_request_template.md": "Gabarit de PR : contexte, changements, vérification, risque.",
    "kwa-hygiene.yml": "Job CI du contrôle d'hygiène.",
    "kwa.hygiene.allow": "Exceptions datées au contrôle d'hygiène.",
    "kwa-reviewer.md": "Agent relecteur en lecture seule, lancé par /kwa:review et /kwa:agents ; traduit pour Codex en bac à sable en lecture seule.",
    "readonly-bash.py": "Dans l'agent relecteur seulement : n'autorise que les commandes shell qui lisent.",
    "openai.yaml": "Réglage Codex : la skill ne se lance qu'à la demande, jamais d'elle-même.",
    # module chaabane (fork) : règles personnelles et profils génériques
    "kwa-chaabane.md": "Règles de Chaabane : français accentué, pédagogie, TypeScript strict, portes à sens unique.",
    "kwa-nuxt.md": "Conventions Nuxt 3 / Vue 3 / Tailwind / Prisma : tokens sémantiques, Composition API, Zod en entrée.",
    "kwa-secu.md": "Auditeur sécurité en lecture seule : failles exploitables, scénario d'attaque, correctif.",
    "kwa-critique.md": "Avocat du diable : failles, angles morts et coûts cachés d'un plan avant de l'implémenter.",
    "kwa-explorer.md": "Cartographe du code : fichiers impactés, contraintes et conventions avant toute implémentation.",
    "kwa-backend-dev.md": "Implémente le côté serveur : services, API, Prisma.",
    "kwa-frontend-dev.md": "Implémente l'interface Vue 3 / Nuxt 3 / Tailwind / Shadcn-vue, tokens sémantiques obligatoires.",
    "kwa-web-dev.md": "Implémente un site vitrine Nuxt 4 / Tailwind v4 / GSAP / Lenis.",
    "kwa-web-da.md": "Directeur artistique d'un site vitrine : palette, typographie, grille, rythme ; n'écrit que les tokens.",
    "kwa-web-copy.md": "Rédacteur éditorial français d'un site vitrine : titres, textes, microcopie, méta-descriptions.",
    "kwa-web-recette.md": "Recette adversariale du site rendu dans le navigateur, desktop et mobile, toutes langues.",
    "kwa-web-seo-local.md": "Référencement local : Schema.org LocalBusiness, cohérence NAP, hreflang.",
    "kwa-web-i18n-ar.md": "Bilinguisme français / arabe et rendu RTL d'un site vitrine.",
    "kwa-web-images.md": "Imagerie d'un site vitrine : sourcing licite, recadrage, optimisation, textes alternatifs.",
    "kwa-kindle-publisher.md": "Produit un EPUB 3 valide pour « Envoyer vers Kindle » à partir d'un Markdown ou d'un HTML.",
}
SYNTHETIC = [  # fichiers créés par `kwa init` ou par l'usage, pas copiés depuis le pack
    ("AGENTS.md", "doc", ["core"], "Source unique des instructions de l'agent. Kwa ne gère que son bloc entre marqueurs, le reste est à vous."),
    ("CLAUDE.md", "doc", ["core"], "Un simple pointeur vers AGENTS.md."),
    (".claude/settings.json", "config", ["core"], "Propose le plugin Kwa à toute l'équipe (marketplace et plugin activé) ; vos réglages restent."),
    (".claude/kwa.policy.json", "config", ["core"], "La politique du projet : modules actifs, commandes interdites, environnements, vérifications. Propriété du projet."),
    (".codex/hooks.json", "config", ["core"], "Les hooks de Kwa pour Codex, lancés par la commande kwa hook."),
    (".codex/rules/kwa.rules", "config", ["core"], "Ce que Codex fait confirmer lui-même : push, fusion, suppressions."),
    (".codex/agents/kwa-reviewer.toml", "config", ["craft"], "L'agent relecteur pour Codex, en bac à sable en lecture seule."),
    (".claude/kwa/local/inbox.md", "local", ["memory"], "Notes d'apprentissage en attente de /kwa:learn. Local, jamais versionné."),
    (".claude/kwa/local/journal", "local", ["memory"], "Une entrée par session : faits git et huit lignes de récit au plus."),
    (".claude/kwa/local/signals.jsonl", "local", ["memory"], "Refus de garde et corrections repérées. Local."),
    (".claude/kwa/local/sessions", "local", ["memory"], "Début et base git de chaque session."),
]
PROJECT_KEEP = (".github/", ".claude/kwa.hygiene.allow", ".claude/kwa/bin/kwa-hygiene")  # fichiers copiés qui restent au projet


def in_plugin(dest: str) -> str:
    """Chemin d'un fichier installé par copie, dans le plugin ; chaîne vide s'il reste un fichier du projet."""
    if dest.startswith(PROJECT_KEEP):
        return ""
    for pat, rep in ((r"^\.claude/skills/kwa-([a-z-]+)/", r"skills/\1/"), (r"^\.claude/agents/kwa-", "agents/"),
                     (r"^\.claude/kwa/hooks/", "core/hooks/"), (r"^\.claude/kwa/bin/", "core/bin/"),
                     (r"^\.claude/rules/kwa-", "core/rules/"), (r"^\.claude/kwa/router\.md$", "core/templates/skills-router.md")):
        if re.match(pat, dest):
            return re.sub(pat, rep, dest)
    return ""


def split(files: list[dict]) -> tuple[list[dict], list[dict]]:
    """(fichiers du projet, fichiers du plugin) ; un fichier du plugin garde sa source et ses modules."""
    project, plugin = [], []
    for f in files:
        if f["dest"] == ".claude/kwa/state.json":
            continue
        where = in_plugin(f["dest"])
        if where:
            plugin.append({**f, "dest": where, "desc": f["desc"].replace("/kwa-", "/kwa:")})
        else:
            project.append(f)
    skills_dir = os.path.join(PACK, "plugin", "skills")
    known = {f["dest"] for f in plugin}
    for name in sorted(os.listdir(skills_dir)) if os.path.isdir(skills_dir) else []:  # skills propres au plugin (init)
        dest = f"skills/{name}/SKILL.md"
        if dest not in known and os.path.isfile(os.path.join(skills_dir, name, "SKILL.md")):
            m = re.search(r"^description:\s*(.+)$", open(os.path.join(skills_dir, name, "SKILL.md"), encoding="utf-8").read(), re.M)
            plugin.append({"dest": dest, "src": f"plugin/{dest}", "modules": ["core"], "kind": "skill",
                           "desc": (m.group(1).strip().strip('"') if m else "")})
    return project, sorted(plugin, key=lambda f: f["dest"])


KIND_LABEL = {"skill": "Skill", "guard": "Garde", "hook": "Hook", "rule": "Règle", "bin": "Outil", "config": "Configuration",
              "doc": "Document", "local": "Local", "other": "Autre"}


def kind_of(dest: str) -> str:
    name = os.path.basename(dest)
    if "/skills/" in dest or dest.startswith("skills/"):
        return "skill"
    if "/hooks/" in dest:
        return "guard" if name.startswith("guard-") else "hook"
    if "/rules/" in dest:
        return "rule"
    if "/bin/" in dest:
        return "bin"
    if dest.endswith((".json", ".yml", ".allow")):
        return "config"
    return "doc" if dest.endswith(".md") else "other"


def first_sentence(text: str, limit: int = 120) -> str:
    text = re.sub(r"\s+", " ", text).strip().strip('"')
    cut = re.split(r"(?<=[.!?])\s", text, 1)[0]
    return cut if len(cut) <= limit else cut[: limit - 1].rstrip(" ,;:") + "…"


def describe(dest: str, catalog: dict[str, str]) -> str:
    name = os.path.basename(dest)
    m = re.match(r"^\.claude/skills/kwa-([a-z-]+)/(.*)$", dest)
    if m:
        return first_sentence(catalog.get(m.group(1), "")) if m.group(2) == "SKILL.md" else "Annexe de la skill, lue seulement quand elle est utile."
    if "/ISSUE_TEMPLATE/" in dest:
        return "Gabarit d'issue : constat, décisions, critères de réussite."
    return DESC.get(name, "")


def project_files(man: dict, module_files, catalog: dict[str, str]) -> list[dict]:
    """Tous les fichiers que les modules installent, fusionnés par chemin, plus les fichiers créés par l'installeur."""
    files: dict[str, dict] = {}
    for mod, spec in man.items():
        for src, f in module_files(spec):
            dest = f["dest"]
            node = files.setdefault(dest, {"dest": dest, "src": src, "modules": [], "kind": kind_of(dest)})
            node["modules"].append(mod)
    for dest, kind, mods, desc in SYNTHETIC:
        files[dest] = {"dest": dest, "src": "", "modules": mods, "kind": kind, "desc": desc}
    for dest, f in files.items():
        f.setdefault("desc", describe(dest, catalog))
    return sorted(files.values(), key=lambda f: f["dest"])


# --------------------------------------------------------------------------- rendu

ICONS = {
    "dir": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2.5h9A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>',
    "file": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4"/></svg>',
}
ORDER = {"AGENTS.md": 0, "CLAUDE.md": 1, ".claude": 2, ".codex": 3, ".github": 4, "skills": 0, "agents": 1, "core": 2}


def _tree(files: list[dict]) -> dict:
    root: dict = {}
    for f in files:
        cur = root
        parts = f["dest"].split("/")
        for p in parts[:-1]:
            cur = cur.setdefault(p, {"__dir__": True})
        cur[parts[-1]] = {"__file__": f}
    return root


def _mods(node) -> set[str]:
    if "__file__" in node:
        return set(node["__file__"]["modules"])
    out: set[str] = set()
    for k, v in node.items():
        if k != "__dir__":
            out |= _mods(v)
    return out


def _link(f: dict) -> str:
    links = []
    if f["src"]:
        src = f["src"]
        plugin = re.sub(r"^core/(skills|agents)/", r"plugin/\1/", src)  # la version réécrite pour le plugin, celle qui sert
        if plugin != src and os.path.isfile(os.path.join(PACK, plugin)):
            src = plugin
        links.append(f'<a class="tr-l" href="{REPO}/blob/main/{html.escape(src)}" title="Code source dans le dépôt">source</a>')
    name = os.path.basename(f["dest"])
    node = None
    m = re.match(r"^(?:\.claude/skills/kwa-|skills/)([a-z-]+)/SKILL\.md$", f["dest"])
    if m:
        node = f"s:{m.group(1)}"
    elif name in HOOK_NODE and "/hooks/" in f["dest"]:
        node = HOOK_NODE[name]
    if node:
        links.append(f'<a class="tr-l" href="skill-map.html#view=pack&amp;node={html.escape(node)}" title="Voir dans la carte">carte</a>')
    return "".join(links)


def _render(name: str, node: dict, depth: int) -> str:
    if "__file__" in node:
        f = node["__file__"]
        mods = " ".join(sorted(f["modules"]))
        chips = "".join(f'<i class="tr-m">{html.escape(m)}</i>' for m in sorted(f["modules"]))
        icon = pictos.svg("agent") if name == "AGENTS.md" else pictos.svg({"skill": "sword", "guard": "shield", "hook": "hook"}[f["kind"]]) if f["kind"] in ("skill", "guard", "hook") else ICONS["file"]
        return (f'<div class="tr-row tr-file tr-k-{f["kind"]}" data-mod="{mods}">{icon}'
                f'<span class="tr-n">{html.escape(name)}</span><span class="tr-d">{html.escape(f["desc"])}</span>'
                f'<span class="tr-r">{chips}{_link(f)}</span></div>')
    kids = sorted((k for k in node if k != "__dir__"), key=lambda k: (ORDER.get(k, 9) if depth == 0 else 0, "__file__" in node[k], k))
    inner = "".join(_render(k, node[k], depth + 1) for k in kids)
    mods = " ".join(sorted(_mods(node)))
    is_local = name in ("local",) or name.startswith("local")
    return (f'<details class="tr-dir{" tr-local" if is_local else ""}" data-mod="{mods}"{" open" if depth == 0 and name == ".claude" else ""}>'
            f'<summary class="tr-row">{ICONS["dir"]}<span class="tr-n">{html.escape(name)}/</span></summary><div class="tr-kids">{inner}</div></details>')


def render_project(files: list[dict]) -> str:
    tree = _tree(files)
    kids = sorted(tree, key=lambda k: (ORDER.get(k, 9), "__file__" in tree[k], k))
    return "".join(_render(k, tree[k], 0) for k in kids)


REPO_TREE = [  # structure du dépôt de Kwa : (chemin, type, description)
    ("bin/kwa", "bin", "La commande kwa : detect, init, doctor, status, et build-plugin pour régénérer le plugin."),
    ("plugin", "skill", "Le plugin, généré depuis core/ : c'est lui que Claude Code et Codex installent."),
    (".claude-plugin/marketplace.json", "config", "La marketplace : le dépôt se déclare comme source du plugin kwa."),
    ("core/hooks", "guard", "Les gardes et les hooks, des scripts Python sans dépendance."),
    ("core/skills", "skill", "Une skill par dossier : SKILL.md et ses annexes."),
    ("core/rules", "rule", "Les règles communes, rappelées à l'agent au démarrage de chaque session."),
    ("core/bin", "bin", "Les outils lancés par kwa start, kwa memory et kwa hygiene."),
    ("core/templates", "doc", "Bloc d'AGENTS.md, table de routage, gabarits GitHub."),
    ("manifest.json", "config", "Ce que chaque module installe, et les hooks qu'il branche."),
    ("credits.json", "config", "Les projets dont Kwa reprend des idées, avec licence et référence."),
    ("licenses", "doc", "Les textes de licence des projets crédités."),
    ("THIRD_PARTY_NOTICES.md", "doc", "Ce que Kwa doit aux autres projets, en clair."),
    ("examples", "config", "Exemples de politique de projet (monorepo web, API, mobile)."),
    ("profiles", "doc", "Le profil de flux (pr-flow)."),
    ("docs/specs", "doc", "Les spécifications des fonctionnalités."),
    ("docs/site", "doc", "Ce site : généré par build.py, avec de vraies sorties de gardes."),
    ("docs/gotchas.md", "doc", "Les pièges déjà rencontrés, pour ne pas les repayer."),
    ("tests", "config", "Les tests : gardes, installeur, skills, parcours, mémoire."),
]


PACK = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def render_repo() -> str:
    rows = []
    for path, kind, desc in REPO_TREE:
        isdir = os.path.isdir(os.path.join(PACK, path))
        icon = ICONS["dir"] if isdir else ICONS["file"]
        rows.append(f'<div class="tr-row tr-file tr-k-{kind}" data-mod="repo">{icon}<span class="tr-n">'
                    f'<a href="{REPO}/{"tree" if isdir else "blob"}/main/{html.escape(path)}">{html.escape(path)}{"/" if isdir else ""}</a></span>'
                    f'<span class="tr-d">{html.escape(desc)}</span></div>')
    return "".join(rows)


def section(files: list[dict], modules: list[str], about: dict | None = None, policy_only: list[str] | None = None) -> str:
    about = about or {}
    project, plugin = split(files)
    mod_chips = "".join(f'<button type="button" class="tr-chip" aria-pressed="true" data-m="{html.escape(m)}" data-about="{html.escape(about.get(m, ""))}">{html.escape(m)}</button>' for m in modules)
    note = (f'<p class="tr-only">{" et ".join(html.escape(m) for m in policy_only)} n\'ajoute{"nt" if len(policy_only) > 1 else ""} aucun fichier : '
            f'{"ils règlent" if len(policy_only) > 1 else "il règle"} seulement la politique.</p>') if policy_only else ""
    legend = "".join(f'<li><i class="tr-key tr-k-{k}"></i>{KIND_LABEL[k]}</li>' for k in ("skill", "guard", "hook", "rule", "bin", "config", "doc", "local"))
    return f"""<section class="kw-container kd-section kd-rv" id="arborescence">
  <div class="kd-head"><div class="kd-eyebrow"><i class="kd-dot" style="--dot:var(--tr-config)"></i>Arborescence</div><h2 class="kw-section-title">Ce que Kwa ajoute, et où</h2>
    <p class="kd-lead">Votre projet ne reçoit que de la configuration ; skills, gardes et hooks vivent dans le plugin, installé une fois par machine. Ouvrez un dossier pour voir ce qu'il contient. Chaque ligne renvoie à son code source ; les skills et les gardes renvoient aussi à la carte. Décochez un module pour voir ce qui disparaît.</p></div>
  <div class="tr" id="tree">
    <div class="tr-tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-tab="project">Dans votre projet</button><button type="button" role="tab" aria-selected="false" data-tab="plugin">Dans le plugin</button><button type="button" role="tab" aria-selected="false" data-tab="repo">Dans le dépôt Kwa</button></div>
    <div class="tr-bar"><div class="tr-mods" role="group" aria-label="Modules"><span class="tr-lbl">{pictos.svg("code")}Modules</span>{mod_chips}</div>{note}
      <div class="tr-act"><button type="button" class="tr-btn" data-act="open">Tout ouvrir</button><button type="button" class="tr-btn" data-act="close">Tout replier</button></div></div>
    <p class="tr-modnote" id="tr-modnote">Survolez un module pour voir son rôle ; décochez-le pour voir ce qui disparaît.</p>
    <div class="tr-panel" data-panel="project"><div class="tr-body">{render_project(project)}</div></div>
    <div class="tr-panel" data-panel="plugin" hidden><div class="tr-body">{render_project(plugin)}</div></div>
    <div class="tr-panel" data-panel="repo" hidden><div class="tr-body">{render_repo()}</div></div>
    <ul class="tr-legend" aria-label="Légende des couleurs">{legend}</ul>
  </div>
</section>"""
