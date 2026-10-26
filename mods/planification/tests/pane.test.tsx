import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'planification',
  component: 'Pane',
  requestId: 'planification',
  props: { title: 'Pilotage perso', isFocused: false, bodyColumns: 48, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const ETAT = JSON.stringify({
  version: 1, majLe: '2026-10-26', heuresSemaine: 12,
  pari: { projet: 'rp', porte: 'Échantillon validé et devis viable' }, plancher: { projet: 'fl', note: 'TJM 400-500 €' },
  projets: [
    { id: 'rp', nom: 'Rainure & Plume', role: 'pari', statut: 'actif', heures: 7, partTokens: 50, dossiers: ['E-commerce'] },
    { id: 'fl', nom: 'Freelance dev', role: 'plancher', statut: 'preparation', heures: 1, partTokens: 5, dossiers: [] },
    { id: 'pi', nom: 'Pilotage perso', role: 'autre', statut: 'actif', heures: 1, partTokens: 15, dossiers: [''] },
    { id: 'aa', nom: 'Application Apple', role: 'autre', statut: 'attente', heures: 0, partTokens: 0, dossiers: [] },
  ],
  echeances: [
    { date: '2026-11-15', titre: 'Rendez-vous CEP', qui: 'Chaabane' },
    { date: '2026-10-24', titre: 'Relire le contrat', qui: 'Claude' },
  ],
  conditionsGo: [{ titre: 'Épargne de 6 mois', etat: 'oui' }, { titre: 'Signaux au vert', etat: 'non' }, { titre: 'Point d’arrêt', etat: 'inconnu' }],
})

const MAINTENANT = new Date(2026, 9, 26, 10, 0).getTime()

type Corps = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type Moteur = Parameters<Corps>[0]
type On = Parameters<Corps>[1]

// Le moteur simulé : un pilotage dans le dossier ou non, un store en mémoire, un coût de session qui monte à chaque lecture
function monter(on: On, opts: { cwd: string; fichier: boolean | string; couts: number[]; debuts?: number[]; onOpen?: () => void }) {
  const store = new Map<string, unknown>()
  let i = 0
  const contenu = typeof opts.fichier === 'string' ? opts.fichier : ETAT
  on('fs.read', (_, e) => (opts.fichier && e.path.replace(/\\/g, '/').endsWith('programmeInformatique/vault/Pilotage/pilotage.json') ? { value: contenu } : { deny: 'absent' }))
  on('command.register', () => ({ value: { command: 'pilotage' } }))
  on('ui.open', () => { opts.onOpen?.(); return { value: { isPlaced: true } } })
  on('ui.panes', () => ({ value: [] }))
  on('clock.now', () => ({ value: MAINTENANT }))
  on('clock.every', () => ({ value: undefined }))
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => { store.set(e.key, e.value); return { value: undefined } })
  on('store.delete', (_, e) => { store.delete(e.key); return { value: undefined } })
  on('store.keys', () => ({ value: [...store.keys()] }))
  // par défaut la session vient de démarrer (startedAt = maintenant) ; debuts simule une reprise ou un /clear
  on('session.usage', () => {
    const k = i++
    const pris = <T,>(l: T[]) => l[Math.min(k, l.length - 1)]!
    return { value: { startedAt: pris(opts.debuts ?? [MAINTENANT]), context: {} as never, rateLimits: [], cost: { usd: pris(opts.couts) } } }
  })
  on('session.start', () => ({ cwd: opts.cwd }))
  on('session.cwd', () => ({ value: opts.cwd }))
  on('turn.complete', () => ({ text: '' }))
  return store
}

const demarrer = ($: Moteur) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const finTour = ($: Moteur) => $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, isAborted: false, turnId: 't' } as never)

test('le panneau montre le pari, les conditions, les échéances et les projets, sur chaque surface', async ($, on) => {
  monter(on, { cwd: 'C:/Users/USER/programmeInformatique', fichier: true, couts: [0] })
  await demarrer($)
  for (const surface of ['desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const source = (await ui.findAll({ type: 'Svg' })).map(x => String(x.props.source)).join('')
    for (const attendu of ['Rainure &amp; Plume', 'PARI PRINCIPAL', 'REVENU PLANCHER', '1/3', 'Rendez-vous CEP', 'J-20', 'en retard de 2 j', 'Signaux au vert', '7 h / semaine'])
      expect(source).toContain(attendu)
    await ui.press({ key: 'sec-projets' })
    const apres = (await ui.findAll({ type: 'Svg' })).map(x => String(x.props.source)).join('')
    expect(apres).not.toContain('7 h / semaine')
    await ui.press({ key: 'sec-projets' })
    await ui.unmount()
  }
  for (const surface of ['terminal', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Pari principal : Rainure & Plume/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Rendez-vous CEP/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('une session neuve compte chaque fin de tour dans son dossier', async ($, on) => {
  const store = monter(on, { cwd: 'C:/Users/USER/programmeInformatique/E-commerce', fichier: false, couts: [0, 1, 1.5] })
  await demarrer($)
  await finTour($)
  await finTour($)
  expect(store.get('conso:2026-10-26')).toEqual({ 'E-commerce': 1.5 })
})

test('une session reprise ne recompte pas son passé : la base est prise à la première fin de tour', async ($, on) => {
  const veille = MAINTENANT - 86400000
  const store = monter(on, { cwd: 'C:/Users/USER/programmeInformatique/RGAAudit', fichier: false, couts: [0, 40, 41], debuts: [veille] })
  await demarrer($)
  await finTour($)
  await finTour($)
  expect(store.get('conso:2026-10-26')).toEqual({ RGAAudit: 1 })
})

test('après un /clear, le coût qui repart de zéro compte en entier', async ($, on) => {
  const store = monter(on, { cwd: 'C:/Users/USER/programmeInformatique/kwa', fichier: false, couts: [0, 2, 0.5], debuts: [MAINTENANT, MAINTENANT, MAINTENANT + 1000] })
  await demarrer($)
  await finTour($)
  await finTour($)
  expect(store.get('conso:2026-10-26')).toEqual({ kwa: 2.5 })
})

test('le panneau rapporte la part réelle de la semaine aux projets', async ($, on) => {
  const store = monter(on, { cwd: 'C:/Users/USER/programmeInformatique', fichier: true, couts: [0] })
  store.set('conso:2026-10-26', { 'E-commerce': 3, '': 1 })
  await demarrer($)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const projets = (await ui.findAll({ type: 'Svg' })).find(x => String(x.props.alt).startsWith('Projets'))
  expect(String(projets?.props.alt)).toContain('Rainure & Plume 75 % pour 50 %')
  expect(String(projets?.props.source)).toContain('75 %')
  await ui.unmount()
})

test('sans pilotage.json, le panneau ne s’ouvre pas et /pilotage l’explique', async ($, on) => {
  let ouvert = false
  monter(on, { cwd: 'C:/Users/USER/programmeInformatique/RGAAudit', fichier: false, couts: [0], onOpen: () => { ouvert = true } })
  await demarrer($)
  expect(ouvert).toBe(false)
  const r = await $.command.run({ command: 'pilotage', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })
  expect(r.text).toContain('Pas de vault/Pilotage/pilotage.json')
})

test('une session démarrée en attente puis déplacée à la racine ouvre le panneau à sa fin de tour', async ($, on) => {
  let ouvert = false
  const opts = { cwd: 'C:/Users/USER/.claude/spares/spare-x', fichier: true, couts: [0, 1], onOpen: () => { ouvert = true } }
  const store = monter(on, opts)
  await demarrer($)
  expect(ouvert).toBe(false)
  opts.cwd = 'C:/Users/USER/programmeInformatique'
  await finTour($)
  expect(ouvert).toBe(true)
  expect(store.get('conso:2026-10-26')).toEqual({ '': 1 })
})

test('un pilotage.json invalide est dit dans le panneau', async ($, on) => {
  monter(on, { cwd: 'C:/Users/USER/programmeInformatique', fichier: '{"pari":{}}', couts: [0] })
  await demarrer($)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /champ « pari »/ })).toBeTruthy()
  await ui.unmount()
})
