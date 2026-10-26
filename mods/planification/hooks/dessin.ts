// Le dessin du panneau en SVG, dans la grammaire d'ecom-pilote et du Mod Kwa : cartes arrondies colorées, pastilles,
// animations courtes, thème clair et sombre. Fonctions pures : la même vue donne le même SVG, donc le cadre qui le
// montre ne se recharge que quand les données changent.
import type { ConditionGo, Echeance, Etat } from '../types'
import type { Part } from './modele'
import { STATUTS_FR, depasse, joursAvant, nomProjet } from './modele'

export type Drawing = { source: string; width: number; height: number }

let W = 360
export const largeur = (px: number) => { W = Math.max(340, Math.min(760, Math.round(px))) }
export const C = { pari: '#f97316', plancher: '#0ea5e9', autre: '#6366f1', ok: '#10b981', retard: '#ef4444', gris: '#a1a1aa' }

const esc = (t: string) => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const cut = (t: string, n: number) => { const c = [...t]; return c.length > n ? c.slice(0, n - 1).join('') + '…' : t }
const jj = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`
const pulse = (attr: string, values: string, dur = 1.6) => `<animate attributeName="${attr}" values="${values}" dur="${dur}s" repeatCount="indefinite"/>`
const tick = (x: number, y: number, s = 1) => `<path d="M${x - 4 * s} ${y} l${3 * s} ${3 * s} l${5.5 * s} ${-6 * s}" class="tick"/>`

// Coupe un texte en lignes d'au plus n caractères, au mot ; la dernière ligne gardée finit par « … » si le texte déborde
export function lignes(t: string, n: number, max: number): string[] {
  const out: string[] = []
  let cur = ''
  for (const mot of t.split(/\s+/).filter(Boolean).map(m => cut(m, n))) {
    if (!cur) cur = mot
    else if ([...cur].length + 1 + [...mot].length <= n) cur += ` ${mot}`
    else { out.push(cur); cur = mot }
  }
  if (cur) out.push(cur)
  if (out.length <= max) return out
  const garde = out.slice(0, max)
  const der = garde[max - 1]!
  garde[max - 1] = [...der].length < n ? `${der}…` : cut(der, n)
  return garde
}

const tTexte = () => Math.floor((W - 70) / 6.3)

// Une carte de rôle (pari, plancher) : bandeau de couleur, nom du projet, une phrase
function role(y: number, teinte: string, etiquette: string, nom: string, texte: string): { svg: string; h: number } {
  const l = lignes(texte, tTexte(), 2)
  const h = 50 + l.length * 16
  let o = `<rect x="14" y="${y}" width="${W - 28}" height="${h}" rx="12" class="box" style="stroke:${teinte}" stroke-opacity=".7"/>` +
    `<rect x="14" y="${y}" width="6" height="${h}" rx="3" fill="${teinte}"/>` +
    `<text x="32" y="${y + 20}" class="mini" style="fill:${teinte};font-weight:750">${esc(etiquette)}</text>` +
    `<text x="32" y="${y + 39}" class="sn">${esc(cut(nom, Math.floor((W - 60) / 7.6)))}</text>`
  let ty = y + 57
  l.forEach(x => { o += `<text x="32" y="${ty}" class="recit">${esc(x)}</text>`; ty += 16 })
  return { svg: o, h }
}

// L'anneau des conditions « go » : n remplies sur le total
function anneau(x: number, y: number, n: number, total: number, intro: boolean): string {
  const r = 22, per = 2 * Math.PI * r
  const plein = total > 0 ? (per * n) / total : 0
  return `<circle cx="${x}" cy="${y}" r="${r}" class="track-c"/>` +
    `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${C.ok}" stroke-width="6" stroke-linecap="round" transform="rotate(-90 ${x} ${y})" stroke-dasharray="${plein} ${per}">` +
    (intro ? `<animate attributeName="stroke-dasharray" from="0 ${per}" to="${plein} ${per}" dur=".9s" fill="freeze"/>` : '') + `</circle>` +
    `<text x="${x}" y="${y + 5}" class="sn" text-anchor="middle">${n}/${total}</text>` +
    `<text x="${x}" y="${y + 40}" class="mini" text-anchor="middle">conditions go</text>`
}

// L'en-tête : titre, anneau des conditions, puis le pari principal et le revenu plancher
export function dessinTete(s: Etat, intro: boolean): Drawing {
  const ok = s.conditionsGo.filter(c => c.etat === 'oui').length
  let out = `<text x="16" y="30" class="title">Pilotage perso</text>` +
    `<text x="16" y="50" class="meta">${esc(`État du ${s.majLe ? jj(s.majLe) : '?'} · ${s.heuresSemaine} h libres par semaine`)}</text>` +
    anneau(W - 44, 36, ok, s.conditionsGo.length, intro)
  let y = 92
  const a = role(y, C.pari, 'PARI PRINCIPAL', nomProjet(s, s.pari.projet), `Porte en cours : ${s.pari.porte}`)
  out += a.svg; y += a.h + 10
  const b = role(y, C.plancher, 'REVENU PLANCHER', nomProjet(s, s.plancher.projet), s.plancher.note)
  out += b.svg; y += b.h + 6
  return svg(out, y)
}

// Les conditions « go » : une ligne par condition, coche verte, croix rouge ou point d'interrogation
export function dessinGo(cs: ConditionGo[]): Drawing {
  let y = 4, out = ''
  for (const c of cs) {
    const l = lignes(c.titre, Math.floor((W - 70) / 6.6), 2)
    const h = 14 + l.length * 17
    const cy = y + 17
    if (c.etat === 'oui') out += `<circle cx="30" cy="${cy}" r="9" fill="${C.ok}"/>${tick(30, cy, 0.9)}`
    else if (c.etat === 'non') out += `<circle cx="30" cy="${cy}" r="8" fill="none" stroke="${C.retard}" stroke-width="2"/><path d="M26.5 ${cy - 3.5} l7 7 M33.5 ${cy - 3.5} l-7 7" stroke="${C.retard}" stroke-width="2" stroke-linecap="round"/>`
    else out += `<circle cx="30" cy="${cy}" r="8" fill="none" stroke="${C.gris}" stroke-width="2" stroke-dasharray="3 3"/><text x="30" y="${cy + 4}" class="mini" text-anchor="middle">?</text>`
    let ty = y + 21
    l.forEach(x => { out += `<text x="48" y="${ty}" class="ligne${c.etat === 'oui' ? ' fini' : ''}">${esc(x)}</text>`; ty += 17 })
    y += h
  }
  return svg(out, y + 2)
}

// Les échéances : une frise verticale, la prochaine qui respire, les dépassées en rouge
export function dessinEcheances(es: Echeance[], now: number): Drawing {
  if (!es.length) return svg(`<text x="20" y="18" class="meta">Aucune échéance à venir.</text>`, 28)
  const prochaine = es.findIndex(e => joursAvant(e.date, now) >= 0)
  let y = 6, out = ''
  es.forEach((e, i) => {
    const n = joursAvant(e.date, now)
    const retard = n < 0
    const teinte = retard ? C.retard : i === prochaine ? C.pari : C.autre
    const l = lignes(e.titre, Math.floor((W - 104) / 7), 2)
    const h = 22 + l.length * 17
    if (i < es.length - 1) out += `<line x1="38" y1="${y + 30}" x2="38" y2="${y + h + 8}" class="frise"/>`
    out += `<rect x="16" y="${y + 4}" width="44" height="22" rx="11" fill="${teinte}"${i === prochaine ? '' : ' fill-opacity=".14"'}/>` +
      `<text x="38" y="${y + 19}" class="date${i === prochaine ? ' on' : ''}" text-anchor="middle" style="${i === prochaine ? '' : `fill:${teinte}`}">${jj(e.date)}</text>`
    if (i === prochaine) out += `<rect x="16" y="${y + 4}" width="44" height="22" rx="11" fill="none" stroke="${teinte}" stroke-width="2">${pulse('opacity', '.9;.1;.9', 2)}</rect>`
    let ty = y + 19
    l.forEach(x => { out += `<text x="72" y="${ty}" class="ligne">${esc(x)}</text>`; ty += 17 })
    const quand = retard ? `en retard de ${-n} j` : n === 0 ? 'aujourd’hui' : `J-${n}`
    out += `<text x="72" y="${ty}" class="mini${retard ? ' alerte' : i === prochaine ? ' vif' : ''}">${esc(cut(`${e.qui} · ${quand}`, Math.floor((W - 90) / 6)))}</text>`
    y += h + 10
  })
  return svg(out, y)
}

// Les projets : une carte chacun, avec le temps de la semaine et une barre « part réelle des tokens » contre un
// repère « part budgétée »
export function dessinProjets(s: Etat, ps: Part[], intro: boolean): Drawing {
  let y = 4, out = ''
  const L = W - 76
  for (const p of ps) {
    const projet = s.projets.find(x => x.id === p.id)
    const teinte = projet ? C[projet.role] : C.gris
    const dort = projet?.statut === 'attente' && !p.reel
    const trop = depasse(p)
    const h = dort ? 40 : 72
    out += `<rect x="14" y="${y}" width="${W - 28}" height="${h}" rx="12" class="box${dort ? ' finie' : ''}" style="stroke:${teinte}" stroke-opacity="${dort ? 0.3 : 0.6}"/>`
    const badge = projet?.role === 'pari' ? 'PARI' : projet?.role === 'plancher' ? 'PLANCHER' : ''
    out += `<text x="28" y="${y + 24}" class="sn${dort ? ' fini' : ''}">${esc(cut(p.nom, 26))}</text>`
    if (badge) out += `<text x="${W - 28}" y="${y + 24}" class="mini" text-anchor="end" style="fill:${teinte};font-weight:750">${badge}</text>`
    const sous = projet ? `${projet.heures} h / semaine · ${STATUTS_FR[projet.statut]}` : 'dossiers non rattachés à un projet'
    if (dort) { out += `<text x="${W - 28}" y="${y + 24}" class="mini" text-anchor="end">en attente</text>`; y += h + 8; continue }
    out += `<text x="28" y="${y + 42}" class="mini">${esc(sous)}</text>`
    const by = y + 52
    const reel = Math.min(100, p.reel ?? 0)
    out += `<rect x="28" y="${by}" width="${L}" height="8" rx="4" class="track"/>`
    if (p.reel) out += `<rect x="28" y="${by}" width="${Math.max(4, (L * reel) / 100)}" height="8" rx="4" fill="${trop ? C.retard : teinte}">` +
      (intro ? `<animate attributeName="width" from="0" to="${Math.max(4, (L * reel) / 100)}" dur=".9s" fill="freeze"/>` : '') + `</rect>`
    const bx = 28 + (L * Math.min(100, p.budget)) / 100
    out += `<line x1="${bx}" y1="${by - 4}" x2="${bx}" y2="${by + 12}" class="repere"/>`
    out += `<text x="${W - 22}" y="${by + 8}" class="mini${trop ? ' alerte' : ''}" text-anchor="end">${p.reel === null ? '—' : `${p.reel} %`}</text>`
    y += h + 8
  }
  out += `<text x="16" y="${y + 10}" class="mini">Barre : part réelle des tokens cette semaine · trait : part budgétée</text>`
  return svg(out, y + 18)
}

const STYLE = `<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:#18181b}
.title{font-size:20px;font-weight:750}.sn{font-size:13.5px;font-weight:650}.ligne{font-size:12.5px}.recit{font-size:12px;fill:#52525b}
.mini{font-size:11px;fill:#71717a}.meta{font-size:12px;fill:#71717a}.date{font-size:11px;font-weight:750}.date.on{fill:#fff}
.fini{fill:#a1a1aa}.mini.vif{fill:${C.pari};font-weight:650}.mini.alerte{fill:${C.retard};font-weight:700}
.box{fill:#ffffff;stroke-width:1.3}.box.finie{fill:#fafafa}.track{fill:#e4e4e7}.track-c{fill:none;stroke:#e4e4e7;stroke-width:6}
.repere{stroke:#18181b;stroke-width:2;stroke-linecap:round}.frise{stroke:#d4d4d8;stroke-width:2;stroke-dasharray:3 4}
.tick{fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-color-scheme: dark){text{fill:#fafafa}.meta,.mini{fill:#a1a1aa}.recit{fill:#d4d4d8}.fini{fill:#71717a}
.box{fill:#18181b}.box.finie{fill:#141416}.track{fill:#3f3f46}.track-c{stroke:#3f3f46}.repere{stroke:#fafafa}.frise{stroke:#3f3f46}}
</style>`

const svg = (out: string, H: number): Drawing =>
  ({ width: W, height: H, source: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${STYLE}${out}</svg>` })
