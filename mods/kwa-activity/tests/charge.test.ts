import { expect, test } from 'claude-code/testing'

import { chargeLine, chargePath, thousands } from '../hooks/charge'

const NOW = Date.UTC(2026, 11, 6, 21, 0, 0)
const at = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString()
const file = (niveau: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  horodatage: at(10), niveau,
  ram: { libre_mo: 1154, total_mo: 28331, engage_go: 53.8, limite_go: 76.9, engagement_pct: 70 },
  cpu_pct: 29, claude: { processus: 16 },
  serveurs: [{ port: '3000', pid: 1, mo: 1800, depot: 'C:\\dev\\RGAAudit' }, { port: '3001', pid: 2, mo: 1500, depot: 'C:\\dev\\RGAAudit' }],
  serveurs_en_double: [{ depot: 'C:\\dev\\RGAAudit', ports: ['3000', '3001'] }],
  navigateurs: [{ pid: 9, etat: 'vivant', mo: 600 }],
  ...extra,
})

test('fichier absent, illisible ou machine ok : rien à dire', () => {
  expect(chargeLine(null, NOW)).toBeNull()
  expect(chargeLine('', NOW)).toBeNull()
  expect(chargeLine('{', NOW)).toBeNull()
  expect(chargeLine('[]', NOW)).toBeNull()
  expect(chargeLine(file('ok'), NOW)).toBeNull()
  expect(chargeLine(file('bizarre'), NOW)).toBeNull()
  expect(chargeLine(JSON.stringify({ niveau: 'sature' }), NOW)).toBeNull()
})

test('une mesure de plus de deux minutes, ou du futur, ne vaut rien', () => {
  expect(chargeLine(file('sature', { horodatage: at(121) }), NOW)).toBeNull()
  expect(chargeLine(file('sature', { horodatage: at(-30) }), NOW)).toBeNull()
  expect(chargeLine(file('sature', { horodatage: at(119) }), NOW)?.niveau).toBe('sature')
})

test('tendu ou saturé : la ligne porte les chiffres, les doublons et les navigateurs', () => {
  const line = chargeLine(file('sature'), NOW)!
  expect(line.niveau).toBe('sature')
  expect(line.ligne).toBe('machine saturée · 1\u202f154 Mo libres · engagement 70 % · 16 claude · 2 serveurs de dev (RGAAudit ×2) · 1 navigateur Playwright')
  expect(line.at).toBe(NOW - 10_000)
  expect(chargeLine(file('tendu', { serveurs: [], serveurs_en_double: [], navigateurs: [] }), NOW)!.ligne)
    .toBe('machine tendue · 1\u202f154 Mo libres · engagement 70 % · 16 claude')
})

test('l’horodatage de PowerShell (sept décimales, décalage horaire) et le BOM sont acceptés', () => {
  const text = '\uFEFF' + file('tendu', { horodatage: '2026-12-06T21:59:50.8074986+01:00' })
  expect(chargeLine(text, NOW)?.niveau).toBe('tendu')
})

test('un fichier clairsemé donne une ligne sans chiffre inventé', () => {
  expect(chargeLine(JSON.stringify({ horodatage: at(1), niveau: 'tendu' }), NOW)!.ligne).toBe('machine tendue')
})

test('le chemin du fichier suit le dossier personnel, Windows ou Unix', () => {
  expect(chargePath('C:\\Users\\x\\')).toBe('C:\\Users\\x/.kwa/charge.json')
  expect(chargePath('/home/x')).toBe('/home/x/.kwa/charge.json')
  expect(chargePath(undefined)).toBeNull()
  expect(chargePath('  ')).toBeNull()
  expect(thousands(28331)).toBe('28\u202f331')
})
