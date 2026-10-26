// Le modèle du panneau : lire le pilotage, dater, ranger les échéances, rapporter la consommation de la semaine aux
// projets. Fonctions pures, testées sans moteur.
import type { Conso, Echeance, Etat, Projet } from '../types'

const ROLES = new Set(['pari', 'plancher', 'autre'])
const STATUTS = new Set(['actif', 'preparation', 'maintenance', 'ecouler', 'plafonne', 'attente'])
const GO = new Set(['oui', 'non', 'inconnu'])
const DATE = /^\d{4}-\d{2}-\d{2}$/
// Une date du calendrier : 2026-02-31 est refusée (Date.UTC la ferait déborder en silence)
function dateValide(d: unknown): d is string {
  if (typeof d !== 'string' || !DATE.test(d)) return false
  const [a, m, j] = d.split('-').map(Number) as [number, number, number]
  const t = new Date(Date.UTC(a, m - 1, j))
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === j
}

// Le fichier est tenu par Claude : une erreur doit dire quel champ manque, pas casser le panneau
export function lireEtat(texte: string): Etat {
  let brut: unknown
  try {
    brut = JSON.parse(texte)
  } catch {
    throw new Error('pilotage.json n’est pas du JSON valide')
  }
  if (!brut || typeof brut !== 'object') throw new Error('pilotage.json doit contenir un objet')
  const e = brut as Partial<Etat>
  if (e.majLe !== undefined && !dateValide(e.majLe)) throw new Error('champ « majLe » invalide (AAAA-MM-JJ)')
  if (e.heuresSemaine !== undefined && typeof e.heuresSemaine !== 'number') throw new Error('champ « heuresSemaine » invalide (nombre)')
  if (typeof e.pari?.projet !== 'string' || typeof e.pari?.porte !== 'string') throw new Error('champ « pari » invalide (projet, porte)')
  if (typeof e.plancher?.projet !== 'string' || (e.plancher.note !== undefined && typeof e.plancher.note !== 'string')) throw new Error('champ « plancher » invalide (projet, note)')
  if (!Array.isArray(e.projets)) throw new Error('champ « projets » manquant')
  const p = e.projets.findIndex(x => typeof x?.id !== 'string' || typeof x?.nom !== 'string' || !ROLES.has(x?.role)
    || !STATUTS.has(x?.statut) || typeof x?.heures !== 'number' || typeof x?.partTokens !== 'number' || !Array.isArray(x?.dossiers) || x.dossiers.some(d => typeof d !== 'string'))
  if (p >= 0) throw new Error(`projet n° ${p + 1} invalide (id, nom, role, statut, heures, partTokens, dossiers)`)
  if (!Array.isArray(e.echeances)) throw new Error('champ « echeances » manquant')
  const d = e.echeances.findIndex(x => typeof x?.titre !== 'string' || typeof x?.qui !== 'string' || !dateValide(x?.date) || (x.fait !== undefined && typeof x.fait !== 'boolean'))
  if (d >= 0) throw new Error(`échéance n° ${d + 1} invalide (date AAAA-MM-JJ réelle, titre, qui, fait booléen)`)
  if (!Array.isArray(e.conditionsGo) || e.conditionsGo.some(x => typeof x?.titre !== 'string' || !GO.has(x?.etat)))
    throw new Error('champ « conditionsGo » invalide (titre, etat oui/non/inconnu)')
  return { version: 1, majLe: '', heuresSemaine: 0, ...e, plancher: { ...e.plancher, note: e.plancher.note ?? '' } } as Etat
}

// La date du jour en heure locale (AAAA-MM-JJ)
export function jour(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Jours entre aujourd'hui et une date : 0 le jour même, négatif quand elle est passée
export function joursAvant(date: string, now: number): number {
  const [a, m, j] = date.split('-').map(Number) as [number, number, number]
  const [ta, tm, tj] = jour(now).split('-').map(Number) as [number, number, number]
  return Math.round((Date.UTC(a, m - 1, j) - Date.UTC(ta, tm - 1, tj)) / 86400000)
}

// Le lundi de la semaine en cours : la clé sous laquelle la consommation s'additionne
export function lundi(now: number): string {
  const d = new Date(now)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return jour(d.getTime())
}

// Le dossier de projet d'une session : le premier dossier sous programmeInformatique ("" à la racine, "hors" ailleurs)
export function dossierDe(cwd: string): string {
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean)
  const i = parts.findIndex(x => x.toLowerCase() === 'programmeinformatique')
  if (i < 0) return 'hors'
  return parts[i + 1] ?? ''
}

export type Part = { id: string; nom: string; budget: number; reel: number | null }

// La part réelle de chaque projet dans la consommation de la semaine, à côté de sa part budgétée ; les dossiers que
// personne ne réclame vont dans « Autre », qui n'apparaît que s'il a consommé
export function parts(etat: Etat, conso: Conso): Part[] {
  const total = Object.values(conso).reduce((s, n) => s + n, 0)
  const proprio = new Map<string, string>()
  for (const p of etat.projets) for (const d of p.dossiers) proprio.set(d.toLowerCase(), p.id)
  const parProjet = new Map<string, number>()
  for (const [d, n] of Object.entries(conso)) {
    const id = proprio.get(d.toLowerCase()) ?? 'autre'
    parProjet.set(id, (parProjet.get(id) ?? 0) + n)
  }
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : null)
  const out: Part[] = etat.projets.map(p => ({ id: p.id, nom: p.nom, budget: p.partTokens, reel: pct(parProjet.get(p.id) ?? 0) }))
  if ((parProjet.get('autre') ?? 0) > 0) out.push({ id: 'autre', nom: 'Autre', budget: 0, reel: pct(parProjet.get('autre')!) })
  return out
}

// Les échéances à montrer : les dépassées non faites, puis les prochaines, dans l'ordre des dates
export function aVenir(echeances: Echeance[], now: number, n = 6): Echeance[] {
  return echeances.filter(e => !e.fait).sort((a, b) => a.date.localeCompare(b.date)).filter((e, i, l) =>
    joursAvant(e.date, now) < 0 || l.slice(0, i).filter(x => joursAvant(x.date, now) >= 0).length < n)
}

export const nomProjet = (etat: Etat, id: string) => etat.projets.find(p => p.id === id)?.nom ?? id

export const STATUTS_FR: Record<Projet['statut'], string> = {
  actif: 'actif', preparation: 'préparation', maintenance: 'maintenance', ecouler: 'écouler le stock', plafonne: 'plafonné', attente: 'en attente',
}

// Une part réelle qui dépasse le budget de plus de 10 points est signalée (seuil de discussion à la revue)
export const depasse = (p: Part) => p.reel !== null && p.reel > p.budget + 10
