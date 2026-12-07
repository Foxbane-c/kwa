---
name: perf-pc
description: Surveiller et alléger le PC Windows du fondateur pendant les sessions Claude Code (RAM, CPU, serveurs de dev Nuxt, navigateurs Playwright, conteneurs Docker). À utiliser quand une session ou un agent lance un travail lourd (serveur de dev, suite de tests, recette navigateur), quand la machine ralentit ou plante, avant de démarrer une session de plus, et en fin de lot pour arrêter ce qui ne sert plus. Outil commun au fondateur et aux agents.
---

# perf-pc : l'état de la machine en une commande

Script : `C:\Users\USER\programmeInformatique\tools\perf-pc\perf-pc.ps1`, enveloppe Bash `tools/perf-pc/perf-pc`. Sortie texte, une information par ligne, en français.

| Commande | Ce qu'elle fait |
|---|---|
| `perf-pc etat` | RAM libre, CPU, engagement mémoire, 8 processus les plus lourds, serveurs de dev, navigateurs pilotés, conteneurs Docker |
| `perf-pc serveurs` | serveurs de dev Nuxt, Vite ou Next en cours : port, mémoire, heure de démarrage, pid |
| `perf-pc stop 3010` | arrête le serveur de dev qui écoute sur ce port, et rien d'autre |
| `perf-pc navigateurs` | navigateurs Chrome ou Playwright : parent vivant ou orphelin, mémoire |
| `perf-pc orphelins` | arrête les navigateurs Playwright dont le parent est mort ; ne touche jamais ceux d'un agent vivant ni au navigateur de l'utilisateur |
| `perf-pc docker` | conteneurs en cours et leur ancienneté |
| `perf-pc sentinelle [--boucle] [secondes]` | écrit `~/.kwa/charge.json` (niveau ok / tendu / sature et ses seuils, RAM, processus claude, serveurs de dev par dépôt, navigateurs Playwright) ; `--boucle` le réécrit toutes les 60 s. Lu par le hook Kwa `load-context` et le mod `kwa-activity` ; `perf-pc etat` le met aussi à jour |
| `perf-pc veille [ramMo] [cpu] [secondes] [duree]` | boucle qui n'imprime une ligne que si la RAM libre reste sous le seuil deux relevés de suite, ou le CPU au-dessus pendant quatre ; défauts 600 Mo, 90 %, 30 s, 1 800 s |

Depuis PowerShell : `& "C:\Users\USER\programmeInformatique\tools\perf-pc\perf-pc.ps1" etat` ou `... stop -Port 3010`.

## Pour un agent Claude Code

- Avant un lancement lourd : `perf-pc etat`. Sous 1,5 Go libres, arrêter d'abord un serveur de dev qui ne sert plus (`perf-pc serveurs` puis `perf-pc stop <port>`) ou les navigateurs orphelins (`perf-pc orphelins`). Jamais un serveur ou un navigateur d'une session qui travaille encore.
- Pendant un lot : armer la veille en arrière-plan avec l'outil Monitor et la commande `perf-pc veille 600 90 30 1800` ; chaque ligne imprimée est une alerte, le silence veut dire que tout va bien. Réarmer à l'expiration tant que le travail dure.
- En fin de lot : `perf-pc stop <port>` sur son propre serveur, puis `perf-pc etat` dans le compte rendu.
- Repères mesurés le 2026-12-02 sur cette machine (28 Go) : un serveur Nuxt de dev pèse 1,5 à 2,7 Go, un navigateur Playwright 0,2 à 1,7 Go, la VM WSL de Docker 2 à 3 Go, une session Claude Code 150 à 300 Mo par processus. Trois sessions avec leurs serveurs saturent la mémoire.
- La commande ne modifie aucune configuration ; `.wslconfig` (plafond WSL à 6 Go) a été posé à part le 2026-12-02.

## Pour le fondateur

Dans PowerShell ou Git Bash, `perf-pc etat` répond en deux secondes. Pour l'avoir partout : ajouter `C:\Users\USER\programmeInformatique\tools\perf-pc` au PATH (Bash : `export PATH="$PATH:/c/Users/USER/programmeInformatique/tools/perf-pc"` dans `~/.bashrc`).
