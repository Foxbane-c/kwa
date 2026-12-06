import type { ChargeLevel, ChargeLine } from '../types'

// La charge de la machine, telle que la sentinelle perf-pc l'écrit dans ~/.kwa/charge.json : le mod la lit à chaque
// relevé et la dit en une ligne. Il ne décide rien, n'arrête rien : la décision reste à la personne.
export type { ChargeLevel, ChargeLine }
export const MAX_AGE_MS = 120_000
export const CHARGE_FILE = '.kwa/charge.json'

type Raw = {
  horodatage?: unknown
  niveau?: unknown
  ram?: { libre_mo?: unknown; engagement_pct?: unknown }
  claude?: { processus?: unknown }
  serveurs?: unknown
  navigateurs?: unknown
  serveurs_en_double?: unknown
}

const LEVELS = new Set<string>(['ok', 'tendu', 'sature'])
const WORD: Record<ChargeLevel, string> = { ok: 'machine ok', tendu: 'machine tendue', sature: 'machine saturée' }
// PowerShell écrit sept décimales ; Date.parse en accepte trois
const FRACTION = /(\.\d{3})\d+/

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? ''
// 1154 → « 1 154 » : l'espace fine insécable des nombres français
export const thousands = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

/**
 * Le chemin du fichier de charge sous le dossier personnel, ou null sans dossier personnel connu.
 * @param home - HOME ou USERPROFILE, tel que l'environnement le donne
 */
export function chargePath(home: string | undefined): string | null {
  const h = (home ?? '').trim().replace(/[\\/]+$/, '')
  return h ? `${h}/${CHARGE_FILE}` : null
}

/**
 * La ligne à montrer d'après le texte de charge.json, ou null : fichier illisible, périmé (plus de deux minutes),
 * ou machine ok. Rien n'est inventé : chaque chiffre vient du fichier.
 * @param text - Le contenu du fichier, ou null s'il n'a pas pu être lu
 * @param nowMs - L'instant courant en millisecondes
 */
export function chargeLine(text: string | null, nowMs: number): ChargeLine | null {
  if (!text) return null
  let raw: Raw
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const at = Date.parse(String(raw.horodatage ?? '').replace(FRACTION, '$1'))
  if (!Number.isFinite(at) || nowMs - at > MAX_AGE_MS || at - nowMs > 5_000) return null
  const niveau = String(raw.niveau ?? '')
  if (!LEVELS.has(niveau) || niveau === 'ok') return null
  const parts = [WORD[niveau as ChargeLevel]]
  const libre = num(raw.ram?.libre_mo)
  if (libre !== null) parts.push(`${thousands(libre)} Mo libres`)
  const pct = num(raw.ram?.engagement_pct)
  if (pct !== null) parts.push(`engagement ${Math.round(pct)} %`)
  const claude = num(raw.claude?.processus)
  if (claude !== null) parts.push(`${claude} claude`)
  const servers = Array.isArray(raw.serveurs) ? raw.serveurs.length : 0
  const doubles = Array.isArray(raw.serveurs_en_double)
    ? (raw.serveurs_en_double as { depot?: unknown; ports?: unknown }[])
        .map(d => `${base(String(d.depot ?? '')) || '?'} ×${Array.isArray(d.ports) ? d.ports.length : 2}`)
    : []
  if (servers) parts.push(`${servers} serveur${servers > 1 ? 's' : ''} de dev${doubles.length ? ` (${doubles.join(', ')})` : ''}`)
  const browsers = Array.isArray(raw.navigateurs) ? raw.navigateurs.length : 0
  if (browsers) parts.push(`${browsers} navigateur${browsers > 1 ? 's' : ''} Playwright`)
  return { niveau: niveau as ChargeLevel, ligne: parts.join(' · '), at }
}
