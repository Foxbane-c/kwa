import type { Niveau } from '../types'

export const SERVER = 'suivi-agents'
// « localhost » et non 127.0.0.1 : un Link http n'est cliquable sur le bureau que vers localhost (même serveur SuiviAgents)
export const NOTES_URL = 'http://localhost:4320/notes/'
export const VOICE_URL = 'http://127.0.0.1:3010/lecture'
export const MAX_TEXT = 64_000
const MAX_LINE = 500

const LEVEL = /^\s*Pour toi\s*:\s*(décision à prendre|rien à faire|pour info)/im
const LEVELS: Record<string, Niveau> = { 'décision à prendre': 'decision', 'rien à faire': 'rien', 'pour info': 'info' }
const BM_TOOLS = new Set(['mcp__basic-memory__bm_write', 'mcp__basic-memory__bm_edit'])
const VAULT = /(^|[\\/])vault[\\/]/

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s)

/** Le niveau d'un rapport d'après sa ligne « Pour toi : », et la ligne à montrer (à défaut, la première ligne non vide). */
export function levelOf(text: string): { niveau: Niveau; ligne: string } {
  const hit = LEVEL.exec(text)
  if (hit) {
    const line = text.split(/\r?\n/).find(l => LEVEL.test(l)) ?? hit[0]
    return { niveau: LEVELS[hit[1]!.toLowerCase()] ?? 'info', ligne: cut(line.trim(), MAX_LINE) }
  }
  return { niveau: 'info', ligne: cut((text.split(/\r?\n/).find(l => l.trim()) ?? '').trim(), MAX_LINE) }
}

/**
 * L'identifiant d'une note : AAAAMMJJ-HHMMSS-suffixe (UTC), le suffixe nettoyé et borné à 64 caractères.
 * @param now - Instant en millisecondes
 * @param suffix - Texte à nettoyer pour le suffixe, par exemple l'id de l'agent
 * @param counter - Compteur de repli quand le suffixe nettoyé est vide
 */
export function noteId(now: number, suffix: string, counter: number): string {
  const iso = new Date(now).toISOString()
  const stamp = `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`
  return `${stamp}-${cut(suffix.replace(/[^A-Za-z0-9_-]/g, ''), 64) || `n${counter}`}`
}

export type Written = { chemin: string; titre: string; texte: string }

/**
 * Ce qu'un appel d'outil vient d'écrire dans un vault, ou null s'il n'écrit pas une note.
 * @param tool - Nom de l'outil
 * @param args - Arguments de l'appel
 */
export function writtenNote(tool: string, args: Record<string, unknown>): Written | null {
  let chemin = ''
  let texte = ''
  let named = ''
  if (BM_TOOLS.has(tool)) {
    named = str(args.title)
    const parts = [str(args.directory), named].filter(Boolean).join('/')
    chemin = str(args.path) || str(args.identifier) || parts
    texte = str(args.content) || str(args.text)
  } else if (tool === 'Write' || tool === 'Edit') {
    chemin = str(args.file_path)
    if (!VAULT.test(chemin)) return null
    texte = str(tool === 'Write' ? args.content : args.new_string)
  } else return null
  if (!chemin) return null
  const body = cut(texte, MAX_TEXT)
  return { chemin, titre: named || titleOf(body, chemin), texte: body }
}

/** Le titre d'une note : titre du frontmatter, premier titre Markdown, sinon nom du fichier. */
export function titleOf(text: string, chemin: string): string {
  const front = /^---\r?\n[\s\S]*?^title:\s*["']?(.+?)["']?\s*$/m.exec(text)
  const heading = /^#{1,6}\s+(.+?)\s*$/m.exec(text)
  const file = chemin.split(/[\\/]/).pop()!.replace(/\.md$/i, '')
  return cut(front?.[1] ?? heading?.[1] ?? file, 120)
}
