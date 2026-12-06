# Pièges connus

## Tester un garde par la ligne de commande est refusé par le garde lui-même (2026-10-07)

- **Symptôme** : une commande de test qui cite un motif interdit (par exemple une lecture d'un fichier `.env`)
  est refusée avant d'être exécutée, même quand le motif n'est qu'un argument d'`echo`.
- **Cause** : les gardes (`PreToolUse`) lisent le *texte* de la commande, pas son effet. Un test qui contient le
  motif est donc, pour eux, la commande dangereuse.
- **Correctif** : tester un garde avec un test unitaire qui lui envoie la charge utile JSON (voir `tests/helpers.py`),
  ou construire le motif à l'exécution dans un fichier de test. Ne pas le coller dans une commande interactive.

## Les gardes git jugeaient le projet de la session, pas le dépôt visé (2026-10-12, Kwa 0.2.0)

- **Symptôme** : « git commit sur main refusé » pour un commit dans un autre dépôt pourtant sur une branche de
  travail, depuis une session ouverte dans un projet sur `main` ; même refus avec `git -C <dépôt>`.
- **Cause** : jusqu'à Kwa 0.2.0, `guard-git` lisait la branche du projet de la session (`CLAUDE_PROJECT_DIR`).
- **Correctif** : Kwa 0.2.1 juge le dépôt que vise la commande (`git -C`, ou un `cd` plus tôt dans la ligne). Avant
  la mise à jour : lancer la session dans le dépôt visé. `KWA_ALLOW_MAIN=1` placé devant la commande ne sert à rien,
  le garde lit l'environnement de Claude Code.

## Un correctif committé dans Kwa n'a aucun effet en session, même après `/plugin update` (2026-12-06, Kwa 0.3.1 → 0.3.2, Claude Code 2.x)

- **Symptôme** : un garde corrigé, une skill ajoutée ou un routeur modifié dans `core/` ne changent rien dans les
  sessions ; `/plugin update kwa@kwa` répond « à jour ». Un projet peut même tourner sur une version plus vieille que
  celle que `/plugin` affiche.
- **Cause** : Claude Code exécute une copie du plugin, figée dans `~/.claude/plugins/cache/kwa/kwa/<version>/`,
  jamais la source. Trois pièges s'empilent : `plugin/` n'est pas régénéré depuis `core/` (`kwa build-plugin --check`
  le dit) ; sans montée de `VERSION` et de `plugin/.claude-plugin/plugin.json`, l'update garde le même dossier ; et il
  existe **une installation par portée** (`user`, puis une par projet et par worktree, dans
  `~/.claude/plugins/installed_plugins.json`), chacune figée à la version du jour de sa création, la portée projet
  primant sur la portée utilisateur. Constaté : 19 entrées `kwa@kwa` de 0.2.2 à 0.3.1, RGAAudit en 0.2.2 pendant deux mois.
- **Correctif** : `kwa release` (depuis Kwa 0.3.3) fait tout sauf le commit et la relance des sessions. À la main : monter la version, `kwa build-plugin`, committer, puis `claude plugin marketplace update kwa`,
  `claude plugin update kwa@kwa --scope user` **et** `claude plugin update kwa@kwa --scope project` dans chaque projet
  utilisé ; relancer les sessions ouvertes. Pour le reconnaître : comparer `gitCommitSha` de chaque entrée
  `installed_plugins.json` au `HEAD` de la source.


## « A hook of the kwa plugin didn't answer in time » : des gardes sautés sous charge (2026-12-06, Kwa 0.3.3 → 0.3.4)

- **Symptôme** : l'historique d'une session se remplit d'avertissements « didn't answer in time, so it didn't check
  this action », avec ou sans « of the kwa plugin ». Rien ne casse, mais chaque ligne est une action passée sans garde.
- **Cause** : un hook est un processus séparé avec un délai (5 à 20 s pour les gardes de Kwa). Sous Windows, quand la
  mémoire engagée approche du plafond (28 Go de RAM, sept sessions Claude ouvertes, deux Nuxt, Playwright, WSL),
  démarrer un Python prend 2 à 26 s : le délai expire avant que le garde ait lu sa commande. Et un Bash sous Kwa
  lançait six gardes en six processus, plus `activity-log` à 5 s sur chaque outil : des centaines de démarrages par
  minute avec des sous-agents.
- **Correctif** : plancher de 60 s sur tous les hooks du plugin (`HOOK_MIN_TIMEOUT` dans `bin/kwa`) ; les gardes
  PreToolUse « Bash » enchaînés dans un seul processus (`run.py readonly-bash guard-git guard-delete guard-policy
  guard-github`, le premier qui décide l'emporte). Le projet RGAAudit avait déjà fait pareil pour ses propres hooks
  (`.claude/hooks/pre-bash.sh`, 900 s). Le même remède vaut pour tout hook court d'un skill tiers (impeccable à 5 s).
- **Ce que ça ne règle pas** : la saturation elle-même. Un garde à 60 s répond, mais 60 s plus tard. Fermer les
  sessions inactives, un seul serveur de dev par dépôt, `perf-pc etat` avant un lot lourd.
