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

## La saturation n'était ni mesurée ni dite aux sessions (2026-12-06, Kwa 0.3.4 → 0.3.5)

- **Symptôme** : le plancher de 60 s fait répondre les gardes, mais 60 s plus tard ; chaque session découvre la
  saturation en la subissant, et un agent lance un serveur de dev de plus sur un dépôt qui en a déjà un.
- **Cause** : rien ne mesurait la machine en continu et rien ne remontait la mesure aux sessions. Un hook ne peut pas
  mesurer lui-même : sous charge, c'est précisément lui qui met 26 s à démarrer.
- **Correctif** : la mesure est sortie du hook. `perf-pc sentinelle [--boucle]` écrit `~/.kwa/charge.json` (niveau,
  seuils, RAM, processus claude, serveurs par dépôt, navigateurs). Le hook `load-context` (`UserPromptSubmit`, module
  `core`, 60 s) ne fait que lire ce fichier s'il a moins de deux minutes et parle seulement si c'est tendu ou saturé :
  chiffres, serveurs en double, consigne de proposer une décision et de ne rien arrêter seul. Le mod `kwa-activity`
  lit le même fichier à son relevé de 4 s (`$.fs.read` d'un chemin absolu sous `HOME`) et montre une ligne « ▲ ».
  Pour tenir la mesure fraîche : `perf-pc sentinelle --boucle` dans un terminal, ou une tâche planifiée Windows
  (`schtasks /Create /SC MINUTE /MO 1 /TN perf-pc-sentinelle /TR "powershell -NoProfile -File <tools>\perf-pc\perf-pc.ps1 sentinelle"`),
  à créer par la personne : Kwa n'installe rien de persistant.
- **Ce qui n'est pas faisable** : compter « N gardes trop lents » dans le mod. Un hook sauté ne laisse aucun événement
  qu'un mod puisse écouter : le moteur des mods expose les appels d'outils, les agents, les skills et les hooks
  classiques qui *répondent*, pas ceux que Claude Code abandonne ; l'avertissement « didn't answer in time » n'existe
  que dans la transcription. Tant que le moteur n'émet pas cet événement, le mod montre le niveau de charge, qui est la
  cause, et pas le compte de gardes sautés, qui est l'effet.
- **Piège de mesure** : `horodatage` est écrit par PowerShell avec sept décimales et un décalage horaire ;
  `datetime.fromisoformat` (Python 3.12) et `Date.parse` n'en veulent que six ou trois : les deux lecteurs tronquent
  avant de parser. Un fichier du futur (horloge) est toléré à 5 s, pas au-delà.

## Une nuit d'orchestration sous la sentinelle (2026-12-06 → 07, Kwa 0.3.5 → 0.3.6)

Quatre sessions Opus en parallèle sur RGAAudit, RAM libre tombée à 638 Mo. Ce que la sentinelle a mal fait, et pourquoi :

- **`perf-pc veille` muette sous Monitor** : l'enveloppe Bash passait la sortie par `tr -d ''`, et `tr` garde tout en
  tampon quand il écrit dans un tube ; tuée à l'expiration du moniteur, la veille ne rendait rien. PowerShell, lui,
  écrivait ligne à ligne (mesuré : en direct, chaque ligne arrive à son heure). Correctif : une boucle `read` qui relaie
  chaque ligne, `[Console]::Out.Flush()` après chaque alerte, et des alertes au franchissement (basse, puis rétablie)
  au lieu d'une répétition tous les deux relevés.
- **Un serveur compté trois fois** : chaque `node` dont la ligne de commande citait `nuxi dev` était un serveur, et son
  dépôt était lu dans le chemin du `node_modules`, qui peut être celui d'un autre worktree ou du dépôt principal
  (résolution de modules en remontant les dossiers). Correctif : un serveur par arbre de processus, dépôt = dossier
  courant de la racine (lu dans le PEB du processus), mémoire de tout l'arbre. **Piège trouvé en corrigeant** : remonter
  l'arbre tant que la ligne de commande cite `nuxi dev` atteint le shell Bash de la session (`bash -c "npx nuxi dev"`),
  et `stop` aurait tué ce shell. On ne remonte que par `node` et par le `cmd` d'npm, et `stop` refuse d'arrêter un
  ancêtre de perf-pc.
- **Un arrêt annoncé deux fois, jamais vérifié** : `stop` tuait un pid et disait « arrêté ». Il tue maintenant l'arbre
  (`taskkill /T`), attend jusqu'à 15 s que les processus soient morts et le port libre, et rend 4 sinon.
- **Le hook répétait le même texte à chaque message de chaque session.** Il garde par session (`session_id`) ce qu'il a
  déjà dit (`~/.kwa/charge-vu/`) et ne parle qu'au changement.
- **Les tests de hooks d'un projet échouaient tous avec le code 1** : sous Windows, `subprocess.run(["bash", …])` lance
  le bash de WSL (System32 passe avant le PATH). `tests/helpers.git_bash()` vise Git Bash (`GIT_BASH` pour forcer).
  Les tests de Kwa n'appelaient pas `bash` jusqu'ici (268 tests verts le 2026-12-07) ; ceux de perf-pc en ont besoin.
- **Python sous Windows** : `os.kill(pid, 0)` ne teste pas un processus, il le tue (`TerminateProcess`). Le hook ne
  vérifie donc jamais un pid ; c'est perf-pc qui purge les créneaux d'une session morte.

