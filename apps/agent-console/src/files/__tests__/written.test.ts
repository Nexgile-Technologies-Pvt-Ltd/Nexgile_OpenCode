/** Written files in words: the second line in a list, who has written one, and what came and went in a changed part. */
import { describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { textsOf } from '../../i18n/all.ts'
import { fromWhom } from '../../inbox/file-words.ts'
import { changedInLines } from '../compared.ts'
import { aboutWritten } from '../written.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
type File = Parameters<typeof aboutWritten>[1]
const written = (more: Partial<NonNullable<File['written']>> = {}): NonNullable<File['written']> => ({ version: 1, newer: null, madeFrom: null, holds: null, standsIn: false, ...more })
const LETTER: File = { type: TYPES.docx, madeBy: { agent: null, step: 'write', template: 'claim.docx', drawn: null }, written: written({ version: 2, holds: [{ what: 'pages', count: 2 }] }) }
const others = [{ id: 'letter', name: 'Letter\u202e.docx' }]

test('the second line says how much is in it, of what it was made, and the version when there are more', () => {
  expect([en, de].map((texts) => aboutWritten(texts, LETTER, others))).toEqual(['2 pages, from the template “claim” · version 2', '2 Seiten, aus der Vorlage „claim“ · Version 2'])
  const table: File = { type: TYPES.xlsx, madeBy: { agent: 'clerk', step: 'write', template: null, drawn: null }, written: written({ holds: [{ what: 'sheets', count: 1 }, { what: 'rows', count: 14 }] }) }
  expect([en, de].map((texts) => aboutWritten(texts, table, others))).toEqual(['1 sheet, 14 rows', '1 Blatt, 14 Zeilen'])
  // nobody has counted the pages yet
  expect(aboutWritten(en, { ...LETTER, written: written() }, others)).toBe('Word document, from the template “claim”')
  // a PDF names the file of which it was made, unless this one is not in the list
  const pdf: File = { type: TYPES.pdf, madeBy: LETTER.madeBy, written: written({ madeFrom: 'letter', holds: [{ what: 'pages', count: 1 }] }) }
  expect([aboutWritten(en, pdf, others), aboutWritten(en, pdf, [])]).toEqual(['1 page, made from Letter[U+202E].docx', '1 page, from the template “claim”'])
  // signs that hide something are written out
  expect(aboutWritten(en, { ...LETTER, madeBy: { ...LETTER.madeBy!, template: 'letters/a\u200bb.c.docx' } }, others)).toBe('2 pages, from the template “a[U+200B]b.c” · version 2')
})

test('who has made a file: a program of an agent, an agent with its tool, or a step, and into which template', () => {
  const of = (agent: string | null, template: string | null, version: number | null) => [en, de].map((texts) => fromWhom(texts, { givenBy: null, madeBy: { agent, step: 'write', template, drawn: null }, version }))
  expect(of('clerk', null, null)).toEqual(['made by a program of the agent “clerk”', 'von einem Programm des Agenten „clerk“ erstellt'])
  expect(of('clerk', null, 1)).toEqual(['written by the agent “clerk”', 'vom Agenten „clerk“ geschrieben'])
  expect(of('clerk', 'claim.docx', 1)).toEqual(['written by the agent “clerk” from the template “claim.docx”', 'vom Agenten „clerk“ geschrieben, aus der Vorlage „claim.docx“'])
  expect(of(null, 'claim.docx', 3)).toEqual(['written by the workflow from the template “claim.docx”', 'vom Ablauf geschrieben, aus der Vorlage „claim.docx“'])
  expect(of(null, null, 3)).toEqual(['written by the workflow', 'vom Ablauf geschrieben'])
  // the answer of a copy of the server from before there were pictures
  const { drawn: _, ...before } = { agent: 'clerk', step: 'write', template: null, drawn: null }
  expect(fromWhom(en, { givenBy: null, madeBy: before as NonNullable<File['madeBy']>, version: null })).toBe('made by a program of the agent “clerk”')
})

test('a picture that a model made says so wherever its file is named', () => {
  const picture: File = { type: 'image/png', madeBy: { agent: 'illustrator', step: 'draw', template: null, drawn: { model: 'atelier-1', width: 1536, height: 1024 } }, written: written({ version: 2 }) }
  expect([en, de].map((texts) => aboutWritten(texts, picture, others))).toEqual(['Picture made by a model, marked as such · version 2', 'Von einem Modell erstelltes Bild, als solches gekennzeichnet · Version 2'])
  expect([en, de].map((texts) => fromWhom(texts, { givenBy: null, madeBy: picture.madeBy, version: 2 }))).toEqual([
    'made by a model for the agent “illustrator”, and marked as such', 'von einem Modell für den Agenten „illustrator“ erstellt und so gekennzeichnet',
  ])
})

describe('the marks in a changed part', () => {
  const marked = (before: string, after: string): string => changedInLines(before, after).map(({ kind, text }) => (kind === 'same' ? text : kind === 'removed' ? `[-${text}-]` : `[+${text}+]`)).join('')
  test.each([
    ['send it within 30 days.', 'send it within 14 days.', 'send it within [-30-][+14+] days.'],
    // a new line begins where it begins, and a line that is gone too
    ['One.\nThree.', 'One.\nTwo.\nThree.', 'One.\n[+Two.\n+]Three.'],
    ['within 30 days.', 'within 14 days.\nWithout them we stop.', 'within [-30-][+14+] days.[+\nWithout them we stop.+]'],
    ['One.\nTwo.', 'One.', 'One.[-\nTwo.-]'],
    ['', 'All of it', '[+All of it+]'],
    ['the same', 'the same', 'the same'],
  ])('%j and %j', (before, after, wanted) => {
    expect(marked(before, after)).toBe(wanted)
  })

  test('whatever stands there: without what came it is the older one, and without what went the newer one', () => {
    const words = ['a', 'b.', '\n', '.', ' ', 'long word', '\n\n', 'שלום']
    let seed = 7
    const some = (): string => Array.from({ length: (seed = (seed * 48_271) % 2_147_483_647) % 9 }, () => words[(seed = (seed * 48_271) % 2_147_483_647) % words.length]).join('')
    for (let n = 0; n < 2_000; n++) {
      const [before, after] = [some(), some()]
      const pieces = changedInLines(before, after)
      const textOf = (...kinds: string[]) => pieces.filter(({ kind }) => kinds.includes(kind)).map(({ text }) => text).join('')
      expect([textOf('same', 'removed'), textOf('same', 'added')]).toEqual([before, after])
    }
  })
})
