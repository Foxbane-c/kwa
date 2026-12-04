import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Note, NoteKind, Step, Voice } from '../types'
import { MAX_TEXT, NOTES_URL, SERVER, VOICE_URL, levelOf, noteId } from './boite'

// La boîte aux notes : les rapports des sous-agents et les notes écrites, déposés dans SuiviAgents, lus ou écoutés d'ici.
// Rien de ce module n'entre dans le contexte du modèle : il dépose, lit et dessine.
const notes = atom({ plugin: 'kwa-activity', key: 'notes' } as const, [])
const isBoxOpen = atom({ plugin: 'kwa-activity', key: 'isBoxOpen' } as const, false)
const voice = atom({ plugin: 'kwa-activity', key: 'voice' } as const, null)

const KEEP_NOTES = 100
const VOICE_TEXT: Record<Voice['state'], string> = {
  reading: 'Lecture…', unconfigured: 'Voix non configurée', unavailable: 'VWA indisponible', failed: 'Lecture impossible',
}

let counter = 0
// Le jeton de la voix (option sensible du plugin) : sans lui, Écouter dit « Voix non configurée » et n'appelle rien.
let token = ''

/** @param value - Le jeton de la voix tel que l'option du plugin le donne */
export function setVoiceToken(value: unknown) {
  token = typeof value === 'string' ? value.trim() : ''
}

export type Drop = {
  kind: NoteKind
  agentId: string | null
  agentType: string | null
  statut: string
  texte: string
  titre: string
  chemin: string | null
}

export const unreadCount = (list: Note[]) => list.filter(n => n.isDeposited && !n.isRead).length

function patchNote($: EngineInterface, target: string, patch: Partial<Note>) {
  return update($, notes, l => l.map(n => (n.id === target ? { ...n, ...patch } : n)))
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

const textOf = (content: { type: string }[]) =>
  content.map(c => ('text' in c ? String(c.text) : '')).join(' ').trim()

/**
 * Dépose un rapport ou une note écrite dans SuiviAgents. Ne lève jamais : un échec reste affiché sur la note.
 * @param $ - Le moteur
 * @param d - Ce qu'il faut déposer
 */
export async function drop($: EngineInterface, d: Drop) {
  const now = await $.clock.now()
  const n = ++counter
  const id = noteId(now, d.kind === 'rapport' ? d.agentId ?? '' : `n${n}-${d.agentId ?? 'main'}`, n)
  const texte = d.texte.slice(0, MAX_TEXT)
  const { niveau, ligne } = d.kind === 'rapport' ? levelOf(texte) : { niveau: 'info' as const, ligne: d.titre.slice(0, 500) }
  await update($, notes, l => [...l, { id, kind: d.kind, agentId: d.agentId, niveau, ligne, titre: d.titre || ligne, isRead: false, isDeposited: false }].slice(-KEEP_NOTES))
  try {
    const result = await $.mcp.call(SERVER, 'deposer_note', {
      id, kind: d.kind, recueLe: new Date(now).toISOString(), sessionId: await $.session.id(), agentId: d.agentId,
      agentType: d.agentType, statut: d.statut, niveau, ligne, texte, chemin: d.chemin,
    })
    if (result.isError) throw new Error(textOf(result.content) || 'dépôt refusé')
    await patchNote($, id, { isDeposited: true })
  } catch (error) {
    await patchNote($, id, { error: `dépôt impossible : ${reason(error)}`.slice(0, 160) })
  }
}

async function markRead($: EngineInterface, id: string) {
  try {
    const result = await $.mcp.call(SERVER, 'marquer_note_lue', { id })
    if (result.isError) throw new Error(textOf(result.content) || 'refusé')
    await patchNote($, id, { isRead: true, error: undefined })
  } catch (error) {
    await patchNote($, id, { error: `« Lu » non enregistré : ${reason(error)}`.slice(0, 160) })
  }
}

function post($: EngineInterface, path: string, body: Record<string, unknown>) {
  return $.http.fetch(`${VOICE_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

async function listen($: EngineInterface, id: string, all: boolean) {
  const set = (v: Voice | null) => update($, voice, () => v)
  if (!token) return set({ noteId: id, state: 'unconfigured' })
  await set({ noteId: id, state: 'reading' })
  try {
    const r = await post($, '', all ? { noteId: id, tout: true } : { noteId: id })
    await set(r.ok ? null : { noteId: id, state: 'failed', message: r.status === 401 || r.status === 403 ? 'jeton VWA refusé' : `VWA a répondu ${r.status}` })
  } catch {
    await set({ noteId: id, state: 'unavailable' })
  }
}

async function stopListening($: EngineInterface, id: string) {
  try {
    await post($, '/stop', {})
    await update($, voice, () => null)
  } catch {
    await update($, voice, () => ({ noteId: id, state: 'unavailable' }))
  }
}

/**
 * Une note lue sur la page de SuiviAgents l'est aussi dans le panneau : le relevé périodique rattrape le compteur.
 * @param $ - Le moteur
 */
export async function syncRead($: EngineInterface) {
  if (!(await read($, notes)).some(n => n.isDeposited && !n.isRead)) return
  try {
    const result = await $.mcp.call(SERVER, 'lister_notes', { nonLues: true, limite: 200 })
    if (result.isError) return
    const unread = new Set((JSON.parse(textOf(result.content)) as { notes: { id: string }[] }).notes.map(n => n.id))
    await update($, notes, l => l.map(n => (n.isDeposited && !n.isRead && !unread.has(n.id) ? { ...n, isRead: true } : n)))
  } catch {
    // SuiviAgents injoignable : le compteur garde son dernier état, et un dépôt raté s'affiche déjà sur sa ligne
  }
}

type Target = Parameters<EngineInterface['ui']['resolve']>[0]

/**
 * La boîte des sous-agents : un bouton qui la déplie en une ligne par agent, ses notes dessous.
 * @param $ - Le moteur
 * @param e - L'événement de dessin, pour choisir les éléments de la surface
 * @param list - Les étapes suivies
 * @param all - Les notes de la boîte
 * @param isOpen - La boîte est dépliée
 * @param playing - La lecture en cours ou ratée
 * @param width - Largeur de la boîte, quand la surface la fixe
 */
export function renderBox($: EngineInterface, e: Target, list: Step[], all: Note[], isOpen: boolean, playing: Voice | null, width?: number) {
  const { Box, Text, Button, Link } = $.ui.resolve(e)
  const agents = list.filter(x => x.kind === 'agent')
  if (!agents.length && !all.length) return null
  const known = new Set(agents.map(a => a.id))
  const orphans = all.filter(n => n.agentId === null || !known.has(n.agentId))
  const unread = unreadCount(all)
  const status = (n: Note) => {
    if (n.error) return <Text key={`${n.id}:err`} color="error" wrap="truncate">   {n.error}</Text>
    if (playing?.noteId === n.id) return <Text key={`${n.id}:voice`} color={playing.state === 'reading' ? 'claude' : 'error'}>   {playing.message ?? VOICE_TEXT[playing.state]}</Text>
    return null
  }
  const actions = (n: Note) => n.isDeposited ? (
    <Box key={`${n.id}:actions`} flexDirection="row" gap={1}>
      <Text>  </Text>
      {n.kind === 'rapport' && (playing?.noteId === n.id && playing.state === 'reading'
        ? <Button key={`${n.id}:stop`} label="Stop" onPress={() => stopListening($, n.id)} />
        : <Button key={`${n.id}:play`} label="Écouter" onPress={() => listen($, n.id, false)} />)}
      {n.kind === 'rapport' && <Button key={`${n.id}:all`} label="Tout" onPress={() => listen($, n.id, true)} />}
      <Text><Link href={`${NOTES_URL}${n.id}`} label="Lire" /></Text>
      <Button key={`${n.id}:lu`} label={n.isRead ? 'Lu ✓' : 'Lu'} onPress={() => markRead($, n.id)} />
    </Box>
  ) : <Text key={`${n.id}:wait`} dimColor>   {n.error ? '' : 'dépôt en cours…'}</Text>
  const written = (n: Note) => (
    <Box key={n.id} flexDirection="column">
      <Text wrap="truncate"><Text dimColor>  note écrite : </Text>{n.titre}</Text>
      {actions(n)}
      {status(n)}
    </Box>
  )
  return (
    <Box key="boite" flexDirection="column" width={width}>
      <Button key="boite-toggle" label={`${isOpen ? '▾' : '▸'} Sous-agents ×${agents.length}${unread ? ` · ${unread} non lue${unread > 1 ? 's' : ''}` : ''}`} onPress={() => update($, isBoxOpen, o => !o)} />
      {isOpen && agents.map(a => {
        const report = all.find(n => n.kind === 'rapport' && n.agentId === a.id)
        return (
          <Box key={a.id} flexDirection="column">
            <Text wrap="truncate">
              <Text color={a.endedAt === null ? 'claude' : a.isAborted ? 'error' : 'success'}>{a.endedAt === null ? '● ' : a.isAborted ? '✕ ' : '✓ '}</Text>
              <Text bold>{a.name.replace(/^kwa:/, '')}</Text>
              <Text dimColor>{a.task ? ` · ${a.task}` : ''}</Text>
            </Text>
            {report && <Text wrap="truncate" bold={report.niveau === 'decision'} color={report.niveau === 'decision' ? 'claude' : undefined} dimColor={report.niveau !== 'decision'}>  {report.ligne}</Text>}
            {report && actions(report)}
            {report && status(report)}
            {all.filter(n => n.kind === 'note-ecrite' && n.agentId === a.id).map(written)}
          </Box>
        )
      })}
      {isOpen && orphans.length > 0 && (
        <Box key="orphans" flexDirection="column">
          <Text dimColor>fil principal et autres</Text>
          {orphans.map(n => n.kind === 'note-ecrite' ? written(n) : (
            <Box key={n.id} flexDirection="column">
              <Text wrap="truncate" dimColor>  rapport · {n.ligne}</Text>
              {actions(n)}
              {status(n)}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}
