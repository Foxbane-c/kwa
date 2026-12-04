import { expect, test } from 'claude-code/testing'

import { levelOf, noteId, titleOf, writtenNote } from '../hooks/boite'

const ID = /^[0-9]{8}-[0-9]{6}-[A-Za-z0-9_-]{1,64}$/

test('le niveau vient de la ligne « Pour toi : », à défaut info et la première ligne non vide', () => {
  expect(levelOf('Intro\nPour toi : décision à prendre — garder la branche ?\nSuite')).toEqual({ niveau: 'decision', ligne: 'Pour toi : décision à prendre — garder la branche ?' })
  expect(levelOf('  pour toi:  RIEN À FAIRE').niveau).toBe('rien')
  expect(levelOf('Pour toi : pour info, trois fichiers lus').niveau).toBe('info')
  expect(levelOf('\n\n  Premier constat\nAutre')).toEqual({ niveau: 'info', ligne: 'Premier constat' })
  expect(levelOf('Pour toi : urgent').niveau).toBe('info')
  expect(levelOf('').ligne).toBe('')
  expect(levelOf(`Pour toi : pour info ${'x'.repeat(600)}`).ligne.length).toBe(500)
})

test('l’identifiant respecte le motif du serveur, avec repli sur le compteur', () => {
  const now = Date.UTC(2026, 11, 4, 9, 5, 7)
  expect(noteId(now, 'a1b2c3', 1)).toBe('20261204-090507-a1b2c3')
  expect(noteId(now, 'agent: é/x y', 4)).toBe('20261204-090507-agentxy')
  expect(noteId(now, '', 7)).toBe('20261204-090507-n7')
  expect(noteId(now, '///', 8)).toBe('20261204-090507-n8')
  for (const s of ['x'.repeat(200), 'n3-main', '']) expect(noteId(now, s, 2)).toMatch(ID)
  expect(noteId(now, 'x'.repeat(200), 2).split('-')[2]!.length).toBe(64)
})

test('une note écrite : Basic Memory, ou Write et Edit vers un vault ; rien d’autre', () => {
  expect(writtenNote('mcp__basic-memory__bm_write', { title: 'Plan', directory: 'docs/plans', content: '# Autre\ntexte' }))
    .toEqual({ chemin: 'docs/plans/Plan', titre: 'Plan', texte: '# Autre\ntexte' })
  expect(writtenNote('mcp__basic-memory__bm_edit', { identifier: 'docs/plans/Plan', content: 'ajout' })?.chemin).toBe('docs/plans/Plan')
  expect(writtenNote('Write', { file_path: 'C:\\p\\vault\\docs\\2026 Note.md', content: '# Le titre\ncorps' }))
    .toEqual({ chemin: 'C:\\p\\vault\\docs\\2026 Note.md', titre: 'Le titre', texte: '# Le titre\ncorps' })
  expect(writtenNote('Edit', { file_path: '/p/vault/Sessions/x.md', old_string: 'a', new_string: 'b' })?.texte).toBe('b')
  expect(writtenNote('Write', { file_path: '/p/src/vault.ts', content: 'x' })).toBeNull()
  expect(writtenNote('Write', { file_path: '/p/src/app.ts', content: 'x' })).toBeNull()
  expect(writtenNote('Read', { file_path: '/p/vault/x.md' })).toBeNull()
  expect(writtenNote('mcp__basic-memory__bm_search', { query: 'x' })).toBeNull()
  expect(writtenNote('mcp__basic-memory__bm_write', { content: 'x' })).toBeNull()
})

test('le texte écrit est borné à 64 000 caractères, le titre vient du frontmatter, du titre ou du fichier', () => {
  expect(writtenNote('Write', { file_path: '/p/vault/x.md', content: 'a'.repeat(70000) })?.texte.length).toBe(64000)
  expect(titleOf('---\ntitle: Décision datée\ntags: [a]\n---\n# Autre', '/v/x.md')).toBe('Décision datée')
  expect(titleOf('corps seul', '/v/docs/2026-12-04 Plan.md')).toBe('2026-12-04 Plan')
})
