import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Call = { tool: string; args: Record<string, unknown> }
type Opts = { fail?: boolean; vwa?: 'ok' | 'down' | 'refused' }

// Ce qui tient lieu du moteur sous le mod : SuiviAgents (dépôt, lecture), VWA, session, panneau.
function engine(on: On, { fail = false, vwa = 'ok' }: Opts = {}) {
  const calls: Call[] = []
  const posts: { url: string; headers: Record<string, string>; body: string }[] = []
  const clock = mock.clock(on)
  on('ui.render', ($, e) => { const { Box } = $.ui.resolve(e); return <Box key="engine" /> })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 1000, window: 200000, percent: 1 }, rateLimits: [], cost: { usd: 0.1 } } }))
  on('session.id', () => ({ value: 'sess-1' }) as never)
  on('agent.report', (_$, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
  on('mcp.call', (_$, e) => {
    calls.push({ tool: e.tool, args: e.args })
    if (fail) return { value: { content: [{ type: 'text', text: 'serveur absent' }], isError: true } } as never
    const body = e.tool === 'lister_notes' ? '{"notes":[]}' : '{"id":"x"}'
    return { value: { content: [{ type: 'text', text: body }], isError: false } } as never
  })
  on('http.fetch', (_$, e) => {
    posts.push({ url: e.url, headers: e.init?.headers ?? {}, body: String(e.init?.body ?? '') })
    if (vwa === 'down') throw new Error('ECONNREFUSED')
    return { value: { status: vwa === 'refused' ? 401 : 200, ok: vwa === 'ok', headers: {}, text: '' } } as never
  })
  return { calls, posts, clock }
}

// Les dépôts partent sans que le rapport les attende : on laisse le temps de les finir avant de regarder.
const flush = async (clock: { advance: (ms: number) => Promise<void> }) => { for (let i = 0; i < 20; i++) await clock.advance(1) }

const PANE = {
  plugin: 'kwa-activity', component: 'Pane', requestId: 'kwa-progress',
  props: { title: 'Kwa · workflow', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const
const start = { source: 'startup', cwd: '/tmp', surface: 'terminal', isInteractive: true } as const
const spawn = { tool_use_id: 't1', prompt: 'Relis.', description: 'relire le diff', subagentType: 'kwa:reviewer' }
const report = { agentId: 'a1', subagentType: 'kwa:reviewer', status: 'completed', text: 'Constat.\nPour toi : décision à prendre — fusionner ?', provider: { plugin: 'kwa', tier: 'user' } }



async function withReport($: Engine, on: On, opts?: Opts) {
  const e = engine(on, opts)
  on('agent.spawn', () => ({ model: 'sonnet', agentId: 'a1' }))
  await $.session.start(start as Parameters<typeof $.session.start>[0])
  await $.agent.spawn(spawn as Parameters<typeof $.agent.spawn>[0])
  const out = await $.agent.report(report as Parameters<typeof $.agent.report>[0])
  await flush(e.clock)
  return { ...e, out }
}

test('un rapport est remis tel quel puis déposé, rattaché à son agent', async ($, on) => {
  const { calls, out } = await withReport($, on)
  expect(out.text).toBe(report.text)
  const put = calls.find(c => c.tool === 'deposer_note')!
  expect(put.args).toMatchObject({ kind: 'rapport', agentId: 'a1', agentType: 'kwa:reviewer', sessionId: 'sess-1', statut: 'completed', niveau: 'decision', chemin: null, texte: report.text })
  expect(String(put.args.id)).toMatch(/^[0-9]{8}-[0-9]{6}-a1$/)
})

test('une note écrite par Basic Memory ou dans un vault est déposée avec son agent ; un autre fichier non', async ($, on) => {
  const { calls, clock } = engine(on)
  await $.session.start(start as Parameters<typeof $.session.start>[0])
  await $.tool.call({ tool: 'mcp__basic-memory__bm_write', title: 'Plan', directory: 'docs', content: '# Plan\ncorps', agentId: 'a1' } as never)
  await $.tool.call({ tool: 'Write', file_path: '/p/vault/Sessions/s.md', content: 'session' } as never)
  await $.tool.call({ tool: 'Write', file_path: '/p/src/app.ts', content: 'code' } as never)
  await flush(clock)
  const puts = calls.filter(c => c.tool === 'deposer_note').map(c => c.args)
  expect(puts).toHaveLength(2)
  expect(puts[0]).toMatchObject({ kind: 'note-ecrite', agentId: 'a1', chemin: 'docs/Plan', niveau: 'info', ligne: 'Plan' })
  expect(puts[1]).toMatchObject({ kind: 'note-ecrite', agentId: null, chemin: '/p/vault/Sessions/s.md', texte: 'session' })
  expect(new Set(puts.map(p => p.id)).size).toBe(2)
})

test('la boîte se déplie : une ligne par agent, Écouter, Lire, Lu ; le compteur retombe après Lu', async ($, on) => {
  const { calls, posts } = await withReport($, on)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Button', text: /Sous-agents ×1 · 1 non lue/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Pour toi : décision/ })).toBeUndefined()
    await ui.press({ key: 'boite-toggle' })
    expect(await ui.find({ type: 'Text', text: /Pour toi : décision à prendre/ })).toBeDefined()
    expect(await ui.find({ type: 'Link', text: 'Lire' })).toBeDefined()
    await ui.press({ key: 'boite-toggle' })
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'boite-toggle' })
  const id = String(calls.find(c => c.tool === 'deposer_note')!.args.id)
  await ui.press({ key: `${id}:play` })
  expect(posts).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /Voix non configurée/ })).toBeDefined()
  await ui.press({ key: `${id}:lu` })
  expect(calls.some(c => c.tool === 'marquer_note_lue' && c.args.id === id)).toBe(true)
  expect(await ui.find({ type: 'Button', text: /Sous-agents ×1$/ })).toBeDefined()
  await ui.unmount()
})

for (const [vwa, expected] of [['ok', null], ['down', /VWA indisponible/], ['refused', /jeton VWA refusé/]] as const) {
  test(`Écouter appelle VWA avec le jeton, cas ${vwa} : l’échec est dit, jamais silencieux`, { options: { vwaToken: 'secret' } }, async ($, on) => {
    const { calls, posts } = await withReport($, on, { vwa })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'boite-toggle' })
    const id = String(calls.find(c => c.tool === 'deposer_note')!.args.id)
    await ui.press({ key: `${id}:all` })
    expect(posts[0]).toMatchObject({ url: 'http://127.0.0.1:3010/lecture', headers: { authorization: 'Bearer secret' } })
    expect(JSON.parse(posts[0]!.body)).toEqual({ noteId: id, tout: true })
    if (expected) expect(await ui.find({ type: 'Text', text: expected })).toBeDefined()
    await ui.unmount()
  })
}

test('SuiviAgents absent : le rapport passe quand même, la ligne dit que le dépôt a échoué', async ($, on) => {
  const { out } = await withReport($, on, { fail: true })
  expect(out.text).toBe(report.text)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'boite-toggle' })
  expect(await ui.find({ type: 'Text', text: /dépôt impossible : serveur absent/ })).toBeDefined()
  expect(await ui.find({ type: 'Link', text: 'Lire' })).toBeUndefined()
  await ui.unmount()
})
