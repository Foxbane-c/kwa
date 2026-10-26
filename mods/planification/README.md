# planification

Mod Claude Code du pilotage personnel de Chaabane : à droite de la conversation, ce qui décide où vont le temps et les tokens entre les projets. Même grammaire visuelle qu'`ecom-pilote` (cartes SVG, thème clair et sombre).

- **En-tête** : le pari principal (et sa porte en cours), le revenu plancher, l'anneau des conditions « go » remplies.
- **Conditions « go »** : coche, croix ou point d'interrogation pour chacune.
- **Échéances** : frise des prochaines dates, la prochaine qui respire, les dépassées en rouge.
- **Projets** : temps par semaine, statut, et une barre « part réelle des tokens cette semaine » contre un trait « part budgétée » ; rouge au-delà de 10 points de dépassement.

## D'où viennent les données

- `vault/Pilotage/pilotage.json`, tenu par Claude à partir des notes du vault global (`Pilotage/`). Le panneau ne s'ouvre que dans une session dont le dossier contient ce fichier : la racine `programmeInformatique`. `/pilotage` l'affiche ou le masque.
- La consommation : partout où le mod est activé (installé au niveau utilisateur), chaque fin de tour de l'agent principal ajoute au store du mod la hausse du coût de la session (`$.session.usage().cost.usd`), sous la semaine en cours (clé `conso:<lundi>`) et le dossier de la session (premier dossier sous `programmeInformatique`, `""` à la racine). Le champ `dossiers` de chaque projet fait le lien ; un dossier que personne ne réclame compte dans « Autre ».

## Limites connues

- Le coût est un **équivalent en dollars** calculé par Claude Code, même sous abonnement : il ne sert qu'à calculer des parts, jamais affiché en dollars.
- Le coût de la session inclut celui de ses sous-agents, comme `/cost`.
- Une session reprise ne recompte pas son passé : seul ce qui suit le démarrage s'ajoute. Après un `/clear`, le coût repart de zéro et la première hausse compte en entier.
- Deux sessions qui finissent un tour au même instant peuvent perdre une des deux hausses (lecture puis écriture du store, sans verrou). L'écart reste petit.
- Seules les 8 dernières semaines sont gardées. Le mod n'écrit jamais dans le vault.

## Tester

```
claude plugin validate .
claude plugin test .
```
