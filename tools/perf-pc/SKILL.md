---
name: perf-pc
description: Surveiller et alléger le PC Windows du fondateur pendant les sessions Claude Code (RAM, CPU, sessions et serveurs MCP, serveurs de dev Nuxt, navigateurs Playwright, Docker et VM WSL, worktrees). À utiliser quand une session ou un agent lance un travail lourd (serveur de dev, suite de tests, recette navigateur, audit), quand la machine ralentit ou plante, avant de démarrer une session de plus, et en fin de lot pour arrêter ce qui ne sert plus. Outil commun au fondateur et aux agents.
---

# perf-pc : l'état de la machine en une commande

Script : `tools/perf-pc/perf-pc.ps1` (source versionnée dans Kwa, copie installée dans `programmeInformatique/tools/perf-pc`), enveloppe Bash `perf-pc`. Sortie texte, une information par ligne, en français.

| Commande | Ce qu'elle fait |
|---|---|
| `perf-pc etat` | RAM, CPU, engagement, gros processus, sessions Claude, serveurs de dev, navigateurs, créneaux, Docker et VM WSL ; met `~/.kwa/charge.json` à jour |
| `perf-pc sessions` | chaque session Claude Code avec son worktree, sa mémoire, ses serveurs MCP et ses navigateurs ; l'application Claude à part |
| `perf-pc serveurs` | un serveur de dev par arbre de processus : port, mémoire de tout l'arbre, worktree du dossier courant de sa racine, session propriétaire |
| `perf-pc stop 3010` | arrête tout l'arbre du serveur de ce port, puis **vérifie** que les processus sont morts et le port libre : code 0 si vérifié, 1 si rien sur ce port, 4 si l'arrêt a échoué |
| `perf-pc reserver <profil> [minutes] [quoi]` | réserve le créneau lourd de la machine (un seul à la fois) ; code 3 si refusé, avec la raison |
| `perf-pc liberer` | libère la réservation du dépôt courant |
| `perf-pc creneaux` | réservations actives |
| `perf-pc navigateurs` | navigateurs Chrome ou Playwright : parent vivant ou orphelin, mémoire |
| `perf-pc orphelins` | arrête les navigateurs Playwright dont le parent est mort ; jamais ceux d'un agent vivant ni le navigateur de l'utilisateur |
| `perf-pc docker` | conteneurs, sessions qui s'y connectent, mémoire de la VM WSL ; propose `wsl --shutdown` seulement si aucun conteneur ne sert, ne le lance jamais |
| `perf-pc worktrees [racine]` | worktrees `<projet>/.claude/worktrees/*` : taille, jours sans commit, modifications, usage ; propose un nettoyage, ne supprime rien |
| `perf-pc veille [ramMo] [cpu] [s] [durée]` | une ligne quand la RAM libre passe sous le seuil (deux relevés) et une quand elle remonte ; de même pour le CPU (quatre relevés) ; chaque ligne part immédiatement ; défauts 600 Mo, 90 %, 30 s, 1 800 s (0 = sans fin) |
| `perf-pc sentinelle [--boucle] [s]` | écrit `~/.kwa/charge.json` (niveau ok / tendu / sature, sessions, serveurs, navigateurs, créneaux) ; lu par le hook Kwa `load-context` et le mod `kwa-activity` |

## Pour un agent Claude Code

**Avant un travail lourd** (audit, recette navigateur avec serveur de dev, suite e2e, build) :

1. `perf-pc reserver <profil>` — profils : `audit` 3 000 Mo 60 min, `recette` 3 500 Mo 45 min, `e2e` 2 500 Mo 30 min, `build` 2 500 Mo 20 min, `tests` 1 500 Mo 20 min (estimations du 2026-12-07, à étalonner).
2. Code 0 : lancer. Code 3 : **ne pas lancer**. Le message dit pourquoi (un autre travail lourd en cours, ou pas assez de RAM libre pour le profil plus 1 500 Mo de marge) : attendre (`perf-pc creneaux` dit jusqu'à quand), ou proposer à l'utilisateur de libérer quelque chose (voir l'ordre plus bas).
3. À la fin du travail lourd : `perf-pc liberer`. Une réservation oubliée expire seule et meurt avec la session qui l'a prise ; ne jamais supprimer celle d'une autre session.

On ne réserve pas un serveur de dev qui tourne déjà longtemps : il est déjà compté dans la RAM libre. On réserve les pics.

**Pendant un lot** : armer la veille avec l'outil Monitor, `perf-pc veille 1500 90 30 1800`. Chaque ligne est un franchissement (« RAM basse », « RAM rétablie », « CPU haut », « CPU redescendu ») ; le silence veut dire que rien n'a changé. Réarmer à l'expiration tant que le travail dure.

**Quand la machine est tendue** (le hook Kwa le dit une fois, puis à chaque changement), proposer à l'utilisateur, du moins au plus destructif :

1. archiver une session terminée (`perf-pc sessions` les montre avec leur poids) ;
2. fermer un navigateur de recette inactif (`perf-pc navigateurs`, `perf-pc orphelins`) ;
3. différer le travail lourd, ou le réserver ;
4. arrêter un serveur de dev qui ne sert plus, d'abord le sien.

Ne rien arrêter d'une autre session, ne rien lancer de lourd sans accord ni créneau.

**En fin de lot** : `perf-pc stop <port>` sur son propre serveur. **Ne l'annoncer arrêté que si la commande a répondu « arrêté et vérifié » (code 0)** ; sinon, `perf-pc serveurs` et le dire tel quel. Puis `perf-pc etat` dans le compte rendu.

Repères (2026-12-02 et nuit du 2026-12-06, 28 Go) : serveur Nuxt de dev 1,5 à 2,9 Go pour tout son arbre ; navigateur Playwright 0,2 à 1,7 Go ; VM WSL 1,4 à 3 Go (les deux Postgres de RGAAudit, 250 Mo, sont nécessaires) ; une session Claude Code 150 à 400 Mo plus ses serveurs MCP (un processus node par connecteur et par session).

## Pour le fondateur

- `perf-pc sessions` montre où partent les sessions et leurs MCP. Deux leviers, à régler toi-même : le réglage de l'app `auto_archive_on_pr_close` (archive la session quand sa PR se ferme) et les connecteurs MCP chargés par défaut dans une session de travail. perf-pc ne change aucun réglage.
- `perf-pc docker` dit si les conteneurs servent ; `wsl --shutdown` reste ta décision.
- `perf-pc worktrees` liste les worktrees qui pèsent ; le nettoyage (commande proposée ou archivage de la session dans l'app) reste ta décision.
- Pour l'avoir partout : ajouter `programmeInformatique/tools/perf-pc` au PATH (Bash : `export PATH="$PATH:/c/Users/USER/programmeInformatique/tools/perf-pc"` dans `~/.bashrc`).
