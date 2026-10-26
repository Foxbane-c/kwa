import { expect, test } from 'claude-code/testing'

import { dessinGo, dessinTete } from '../hooks/dessin'
import { aVenir, depasse, dossierDe, lireEtat, lundi, parts } from '../hooks/modele'

const ETAT = {
  version: 1, majLe: '2026-10-26', heuresSemaine: 12,
  pari: { projet: 'rp', porte: 'Échantillon validé' }, plancher: { projet: 'fl', note: 'TJM 450 €' },
  projets: [
    { id: 'rp', nom: 'Rainure & Plume', role: 'pari', statut: 'actif', heures: 7, partTokens: 50, dossiers: ['E-commerce'] },
    { id: 'fl', nom: 'Freelance', role: 'plancher', statut: 'preparation', heures: 1, partTokens: 10, dossiers: [] },
    { id: 'pi', nom: 'Pilotage', role: 'autre', statut: 'actif', heures: 1, partTokens: 40, dossiers: [''] },
  ],
  echeances: [
    { date: '2026-11-15', titre: 'CEP', qui: 'Chaabane' },
    { date: '2026-10-20', titre: 'Passée', qui: 'Claude' },
    { date: '2026-10-21', titre: 'Faite', qui: 'Claude', fait: true },
  ],
  conditionsGo: [{ titre: 'Épargne', etat: 'oui' }, { titre: 'Signaux', etat: 'non' }],
}

test('lireEtat accepte un pilotage complet et nomme le champ fautif sinon', () => {
  expect(lireEtat(JSON.stringify(ETAT)).pari.projet).toBe('rp')
  expect(() => lireEtat('{')).toThrow(/JSON valide/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, projets: [{ id: 'x' }] }))).toThrow(/projet n° 1/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, echeances: [{ date: '15/11', titre: 'x', qui: 'y' }] }))).toThrow(/échéance n° 1/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, conditionsGo: [{ titre: 'x', etat: 'peut-être' }] }))).toThrow(/conditionsGo/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, echeances: [{ date: '2026-02-31', titre: 'x', qui: 'y' }] }))).toThrow(/échéance n° 1/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, majLe: '<b>' }))).toThrow(/majLe/)
  expect(() => lireEtat(JSON.stringify({ ...ETAT, projets: [{ ...ETAT.projets[0], dossiers: [3] }] }))).toThrow(/projet n° 1/)
  expect(() => lireEtat('null')).toThrow(/objet/)
})

test('le dossier de projet vient du chemin de la session', () => {
  expect(dossierDe('C:\\Users\\USER\\programmeInformatique\\E-commerce\\vault')).toBe('E-commerce')
  expect(dossierDe('C:/Users/USER/programmeInformatique')).toBe('')
  expect(dossierDe('/home/x/autre')).toBe('hors')
})

test('la semaine commence le lundi, le dimanche appartient à la semaine qui finit', () => {
  expect(lundi(new Date(2026, 9, 26, 9).getTime())).toBe('2026-10-26')
  expect(lundi(new Date(2026, 10, 1, 23).getTime())).toBe('2026-10-26')
  expect(lundi(new Date(2026, 10, 2, 0, 5).getTime())).toBe('2026-11-02')
})

test('les parts réelles se rapportent aux projets, le reste va dans Autre', () => {
  const etat = lireEtat(JSON.stringify(ETAT))
  const ps = parts(etat, { 'E-commerce': 3, '': 1, kwa: 4 })
  expect(ps.find(p => p.id === 'rp')?.reel).toBe(38)
  expect(ps.find(p => p.id === 'fl')?.reel).toBe(0)
  expect(ps.find(p => p.id === 'autre')?.reel).toBe(50)
  expect(depasse(ps.find(p => p.id === 'autre')!)).toBe(true)
  expect(parts(etat, {}).every(p => p.reel === null)).toBe(true)
  expect(parts(etat, { 'E-commerce': 5 }).find(p => p.id === 'rp')?.reel).toBe(100)
})

test('les échéances passées restent en tête, les faites disparaissent', () => {
  const l = aVenir(lireEtat(JSON.stringify(ETAT)).echeances, new Date(2026, 9, 26).getTime())
  expect(l.map(e => e.titre)).toEqual(['Passée', 'CEP'])
})

test('le texte libre est échappé et des conditions vides ne cassent rien', () => {
  const etat = lireEtat(JSON.stringify({ ...ETAT, conditionsGo: [], pari: { projet: 'rp', porte: 'devis <4 € & EN 71' } }))
  const tete = dessinTete(etat, false).source
  expect(tete).toContain('devis &lt;4 € &amp; EN 71')
  expect(tete).toContain('0/0')
  expect(dessinGo([]).source).toContain('<svg')
})
