import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Conso, Releve, Section, Vue } from '../types'
import { dessinEcheances, dessinGo, dessinProjets, dessinTete, largeur } from './dessin'
import { STATUTS_FR, aVenir, depasse, dossierDe, joursAvant, lireEtat, lundi, nomProjet, parts } from './modele'

// Le panneau lit vault/Pilotage/pilotage.json (tenu par Claude) et n'écrit rien dans le dépôt. Partout où le mod est
// activé, il relève aussi la consommation de la session, par dossier de projet, dans son store : c'est ce qui donne
// la part réelle des tokens de chaque projet dans la semaine.
const vue = atom({ plugin: 'planification', key: 'vue' } as const, null)
const isHidden = atom({ plugin: 'planification', key: 'isHidden' } as const, false)
const lu = atom({ plugin: 'planification', key: 'lu' } as const, 0)
const plies = atom({ plugin: 'planification', key: 'plies' } as const, {} as Record<string, boolean>)
const conso = atom({ plugin: 'planification', key: 'conso' } as const, { semaine: '', parDossier: {} as Conso })
const vu = atom({ plugin: 'planification', key: 'vu' } as const, null as Releve | null)

const PANE = 'planification'
const TITLE = 'Pilotage perso'
// Seulement une session ouverte à la racine de programmeInformatique, là où vit le vault global
const CHEMIN = 'vault/Pilotage/pilotage.json'
const RELEVE_MS = 60 * 1000
const SEMAINES_GARDEES = 8
const DEMARRAGE_MS = 60 * 1000

const SECTIONS: { id: Section; titre: string }[] = [
  { id: 'go', titre: 'Conditions « go »' },
  { id: 'echeances', titre: 'Échéances' },
  { id: 'projets', titre: 'Projets · temps et tokens' },
]

let poll: Timer | null = null
// Par surface, l'instant de la première apparition : l'anneau et les barres ne s'animent qu'une fois
const vus = new Map<string, number>()
const INTRO_MS = 1500

const cle = (semaine: string) => `conso:${semaine}`

async function lireConso($: EngineInterface, semaine: string): Promise<Conso> {
  const v = await $.store.get(cle(semaine))
  return v && typeof v === 'object' ? (v as Conso) : {}
}

// Ajoute au store ce que la session a coûté depuis la dernière fin de tour. Après un /clear, startedAt change et le
// coût repart de zéro : il compte alors en entier. Une session reprise ne compte qu'à partir de sa deuxième fin de tour,
// sa base étant prise à la première (on ne sait pas si le coût restauré est déjà là au démarrage).
async function relever($: EngineInterface) {
  const u = await $.session.usage()
  const usd = u.cost?.usd
  if (usd === undefined) return
  const r = await read($, vu)
  await update($, vu, () => ({ depuis: u.startedAt, usd }))
  const avant = !r || r.depuis !== u.startedAt ? 0 : r.usd
  if (avant === null) return
  const delta = usd - avant
  if (delta <= 0) return
  const semaine = lundi(await $.clock.now())
  const c = await lireConso($, semaine)
  const dossier = dossierDe(await $.session.cwd())
  const next = { ...c, [dossier]: (c[dossier] ?? 0) + delta }
  await $.store.set(cle(semaine), next)
  if (await read($, vue)) await update($, conso, () => ({ semaine, parDossier: next }))
}

// Oublie les semaines trop anciennes : seule la semaine en cours est dessinée
async function purger($: EngineInterface) {
  const limite = lundi((await $.clock.now()) - SEMAINES_GARDEES * 7 * 86400000)
  for (const k of await $.store.keys()) if (k.startsWith('conso:') && k.slice(6) < limite) await $.store.delete(k)
}

// Relit le fichier et la semaine ; renvoie false quand le dossier n'a pas de pilotage (le panneau reste alors fermé)
async function relire($: EngineInterface): Promise<boolean> {
  let texte: string
  try {
    texte = await $.fs.read(`${await $.session.cwd()}/${CHEMIN}`)
  } catch {
    return false
  }
  let next: Vue
  try {
    next = { etat: lireEtat(texte), erreurEtat: null }
  } catch (err) {
    next = { etat: null, erreurEtat: err instanceof Error ? err.message : 'pilotage.json illisible' }
  }
  await update($, vue, prev => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  const maintenant = await $.clock.now()
  const semaine = lundi(maintenant)
  const c = await lireConso($, semaine)
  await update($, conso, prev => (prev.semaine === semaine && JSON.stringify(prev.parDossier) === JSON.stringify(c) ? prev : { semaine, parDossier: c }))
  await update($, lu, () => maintenant)
  return true
}

async function ouvrir($: EngineInterface) {
  try {
    return await $.ui.open({ id: PANE, title: TITLE, columns: 72 })
  } catch {
    return { isPlaced: false }
  }
}

const basculer = ($: EngineInterface, s: Section, plie: boolean) => () => void update($, plies, p => ({ ...p, [s]: !plie }))
const estPlace = async ($: EngineInterface) => (await $.ui.panes()).some(p => p.id === PANE && p.isPlaced)
const jj = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    // une session neuve part de zéro ; une session reprise (lancée il y a plus d'une minute) attend sa première fin
    // de tour pour poser sa base, afin de ne pas recompter son passé. Un rechargement à chaud garde la base posée.
    const u = await $.session.usage()
    if ((await read($, vu))?.depuis !== u.startedAt) {
      const neuve = (await $.clock.now()) - u.startedAt < DEMARRAGE_MS
      await update($, vu, () => ({ depuis: u.startedAt, usd: neuve ? 0 : null }))
    }
    await purger($)
    await $.command.register({ name: 'pilotage', description: 'Afficher ou masquer le pilotage perso (projets, échéances, conditions go)' })
    if (await relire($)) {
      if (!(await read($, isHidden))) await ouvrir($)
      poll ??= $.clock.every(RELEVE_MS, () => void relire($))
    }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      await relever($)
      // L'app de bureau démarre une session dans un dossier d'attente puis la déplace : le pilotage n'est trouvé qu'ensuite
      if (!poll && !(await read($, isHidden)) && (await relire($))) {
        await ouvrir($)
        poll = $.clock.every(RELEVE_MS, () => void relire($))
      }
    }
    return r
  })

  on('command.run', { command: 'pilotage' }, async $ => {
    if (await estPlace($)) {
      await $.ui.close({ id: PANE })
      vus.clear()
      await update($, isHidden, () => true)
      return { text: 'Pilotage masqué. /pilotage pour le rouvrir.' }
    }
    if (!(await relire($))) return { text: 'Pas de vault/Pilotage/pilotage.json ici : le panneau s’ouvre à la racine de programmeInformatique. La consommation de cette session est quand même relevée.' }
    await update($, isHidden, () => false)
    poll ??= $.clock.every(RELEVE_MS, () => void relire($))
    const r = await ouvrir($)
    return { text: r.isPlaced ? 'Pilotage ouvert (relu à l’instant).' : 'Pilotage ouvert, en attente de place.' }
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      vus.clear()
      if (e.origin.kind === 'person') await update($, isHidden, () => true)
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const v = await read($, vue)
    if (!v) return <Text dimColor>Lecture du pilotage…</Text>
    if (!v.etat) return (
      <Box flexDirection="column" gap={1}>
        <Text color="error" bold>pilotage.json illisible</Text>
        <Text>{v.erreurEtat ?? ''}</Text>
      </Box>
    )
    const s = v.etat
    const now = await $.clock.now()
    const pli = await read($, plies)
    const c = await read($, conso)
    const ps = parts(s, c.parDossier)
    const echeances = aVenir(s.echeances, now)
    const okGo = s.conditionsGo.filter(x => x.etat === 'oui').length
    const relu = `Relu à ${new Date(await read($, lu)).toTimeString().slice(0, 5)} · semaine du ${c.semaine ? jj(c.semaine) : '?'}`
    const entete = (titre: string, n: string, plie: boolean) => `${plie ? '▸' : '▾'}  ${titre} · ${n}`
    const compte: Record<Section, string> = { go: `${okGo}/${s.conditionsGo.length}`, echeances: String(echeances.length), projets: String(s.projets.length) }

    if (e.surface === 'desktop' || e.surface === 'mobile') {
      const { Svg } = $.ui.resolve(e)
      largeur(e.props.bodyColumns * 7.8)
      if (!vus.has(e.surface)) vus.set(e.surface, now)
      const intro = now - vus.get(e.surface)! < INTRO_MS
      const tete = dessinTete(s, intro)
      const blocs = SECTIONS.flatMap(({ id, titre }) => {
        const plie = pli[id] ?? false
        const bouton = <Button key={`sec-${id}`} plain dimColor={plie} onPress={basculer($, id, plie)}>{entete(titre, compte[id], plie)}</Button>
        if (plie) return [bouton]
        const d = id === 'go' ? dessinGo(s.conditionsGo) : id === 'echeances' ? dessinEcheances(echeances, now) : dessinProjets(s, ps, intro)
        const alt = id === 'go' ? s.conditionsGo.map(x => `${x.titre} : ${x.etat}`).join(', ')
          : id === 'echeances' ? echeances.map(x => `${x.date} ${x.titre}`).join(', ')
          : ps.map(p => `${p.nom} ${p.reel ?? 0} % pour ${p.budget} %`).join(', ')
        return [bouton, <Svg key={`svg-${id}`} source={d.source} alt={`${titre} : ${alt}`} />]
      })
      return (
        <Box flexDirection="column" alignItems="center" width="100%">
          <Svg key="tete" source={tete.source} alt={`Pari principal ${nomProjet(s, s.pari.projet)}, revenu plancher ${nomProjet(s, s.plancher.projet)}, conditions go ${okGo} sur ${s.conditionsGo.length}`} />
          {blocs}
          <Text dimColor wrap="truncate">{relu}</Text>
        </Box>
      )
    }

    // Terminal et VS Code : la même chose en texte
    const marque = { oui: '✓', non: '✗', inconnu: '?' } as const
    return (
      <Box flexDirection="column" gap={1} paddingX={1}>
        <Box flexDirection="column">
          <Text bold>{`Pari principal : ${nomProjet(s, s.pari.projet)}`}</Text>
          <Text dimColor wrap="wrap">{`  Porte en cours : ${s.pari.porte}`}</Text>
          <Text bold>{`Revenu plancher : ${nomProjet(s, s.plancher.projet)}`}</Text>
        </Box>
        {SECTIONS.map(({ id, titre }) => {
          const plie = pli[id] ?? false
          return (
            <Box key={`t-${id}`} flexDirection="column">
              <Button key={`sec-${id}`} plain dimColor={plie} onPress={basculer($, id, plie)}>{entete(titre, compte[id], plie)}</Button>
              {plie ? null : id === 'go' ? s.conditionsGo.map((x, i) => (
                <Text key={`go-${i}`} color={x.etat === 'oui' ? 'success' : x.etat === 'non' ? 'error' : undefined}>{`${marque[x.etat]} ${x.titre}`}</Text>
              )) : id === 'echeances' ? echeances.map((x, i) => {
                const n = joursAvant(x.date, now)
                return <Text key={`ech-${i}`} color={n < 0 ? 'error' : undefined}>{`${jj(x.date)}  ${x.titre} · ${x.qui} · ${n < 0 ? `en retard de ${-n} j` : n === 0 ? 'aujourd’hui' : `J-${n}`}`}</Text>
              }) : ps.map(p => {
                const projet = s.projets.find(x => x.id === p.id)
                const temps = projet ? `${projet.heures} h · ${STATUTS_FR[projet.statut]} · ` : ''
                return <Text key={`p-${p.id}`} color={depasse(p) ? 'error' : undefined}>{`${p.nom} · ${temps}tokens ${p.reel === null ? '—' : `${p.reel} %`} / ${p.budget} %`}</Text>
              })}
            </Box>
          )
        })}
        <Text dimColor>{relu}</Text>
      </Box>
    )
  })
}
