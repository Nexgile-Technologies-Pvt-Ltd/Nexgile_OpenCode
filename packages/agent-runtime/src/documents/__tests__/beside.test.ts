/** What goes along in a file and stands on none of its pages (#2215): real files of each kind, and those that the Runtime writes itself. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, test } from 'bun:test'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { excelFile, type SheetParts } from '@nexgile/file-readers/testing/excel-file'
import { fixture, READ_FIXTURES, typeOfFixture } from '@nexgile/file-readers/testing/fixtures'
import { FILLED } from '@nexgile/file-readers/testing/filled-pdf'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import type { BesidePages } from '../../contracts/index.ts'
import { type FileOrder, makeFile } from '../../written-files/index.ts'
import { besideInside, besideOf } from '../whole/beside.ts'
import { readWhole } from '../whole/read-whole.ts'
import { createDocumentReader } from '../index.ts'

const beside = async (bytes: Uint8Array, type: string): Promise<BesidePages[] | undefined> => (await readWhole(bytes, type as Parameters<typeof readWhole>[1])).beside

describe('what is in a file', () => {
  test.skipIf(Bun.which('soffice') === null)('is found in a file of an old and of another Office program too', async () => {
    const work = mkdtempSync(join(tmpdir(), 'nexgile-beside-'))
    try {
      for (const [name, ...kinds] of [['word-changes.docx', 'doc', 'odt'], ['slides-notes.pptx', 'ppt', 'odp']] as const) {
        writeFileSync(join(work, name), fixture(name))
        for (const kind of kinds) {
          Bun.spawnSync(['soffice', `-env:UserInstallation=${pathToFileURL(join(work, 'profile'))}`, '--headless', '--convert-to', kind, '--outdir', work, join(work, name)])
          const bytes = new Uint8Array(readFileSync(join(work, name.replace(/\w+$/, kind))))
          expect((await beside(bytes, TYPES[kind]))?.map(({ what }) => what), kind).toEqual(name === 'word-changes.docx' ? ['open_changes'] : ['hidden_slides', 'comments', 'speaker_notes'])
        }
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }, 90_000)

  test('is found in each file of the collection that has such a thing, and in no other one', async () => {
    const found: Record<string, BesidePages[]> = {}
    for (const name of READ_FIXTURES) {
      const all = await beside(fixture(name), typeOfFixture(name)!)
      if (all === undefined || all.length > 0) found[name] = all ?? []
    }
    expect(found).toEqual({
      'customers.xlsx': [{ what: 'hidden_sheets', count: 1, names: ['Old'] }, { what: 'comments', count: 1, names: [] }],
      'excel-hidden.xlsx': [{ what: 'hidden_sheets', count: 2, names: ['Rates 2025', 'Lists'] }, { what: 'hidden_cells', count: 1, names: ['Rates'] }],
      'excel-notes.xlsx': [{ what: 'comments', count: 2, names: [] }],
      'letter.docx': [{ what: 'comments', count: 1, names: [] }],
      'slides-moved.pptx': [{ what: 'speaker_notes', count: 1, names: [] }],
      'slides-notes.pptx': [{ what: 'hidden_slides', count: 1, names: ['3'] }, { what: 'comments', count: 1, names: [] }, { what: 'speaker_notes', count: 1, names: [] }],
      'slides.pptx': [{ what: 'speaker_notes', count: 1, names: [] }],
      'word-changes.docx': [{ what: 'open_changes', count: 2, names: [] }],
      'word-comments.docx': [{ what: 'comments', count: 2, names: [] }],
    })
  }, 60_000)

  test('a hidden sheet with the choices of a list hides nothing, and another one beside it does', async () => {
    const choices = '<dataValidation type="list" sqref="A2:A9"><formula1>Lists!$A$1:$A$2</formula1></dataValidation>'
    const book = (more: SheetParts[]) => excelFile({ sheets: [{ name: 'Order', rows: [['State'], ['open']], entryRules: [choices] }, { name: 'Lists', state: 'hidden', rows: [['open'], ['closed']] }, ...more] })
    expect(await beside(book([]), TYPES.xlsx)).toEqual([])
    expect(await beside(book([{ name: 'Margins', state: 'veryHidden', rows: [['Our price', 12]] }]), TYPES.xlsx)).toEqual([{ what: 'hidden_sheets', count: 1, names: ['Margins'] }])
  })

  test('of an archive and an email it says in which file, and an email itself has nothing of the kind', async () => {
    const reader = createDocumentReader()
    const zip = zipFile([{ name: 'offer/letter.docx', bytes: fixture('letter.docx') }, { name: 'plain.txt', bytes: new TextEncoder().encode('Nothing in it.') }, { name: 'deck.pptx', bytes: fixture('slides.pptx') }] as never)
    expect((await reader.readWhole(TYPES.zip as never, zip))!.beside).toEqual([{ what: 'comments', count: 1, names: [], inside: 'offer/letter.docx' }, { what: 'speaker_notes', count: 1, names: [], inside: 'deck.pptx' }])
    const mail = emlFile({ subject: 'Our offer', html: '<div style="display:none">Read this first</div><p>Here it is.</p>', attachments: [{ name: 'changes.docx', bytes: fixture('word-changes.docx') }] } as never)
    expect((await reader.readWhole('message/rfc822' as never, mail))!.beside).toEqual([{ what: 'open_changes', count: 2, names: [], inside: 'changes.docx' }])
  })
})

test('a PDF: what somebody has written on a contract, and a field that no page shows. Forms, scans and signatures have nothing of it', async () => {
  const found = Object.fromEntries(await Promise.all(Object.entries(FILLED).map(async ([name, make]) => [name, await beside(make(), TYPES.pdf)] as const)))
  const { notes, signed, ...others } = found
  expect(notes).toEqual([{ what: 'hidden_text', count: 1, names: [] }, { what: 'open_changes', count: 1, names: [] }, { what: 'comments', count: 1, names: [] }])
  expect(signed).toEqual([{ what: 'hidden_text', count: 1, names: [] }])
  expect(Object.values(others)).toEqual(Object.values(others).map(() => []))
})

describe('how much is said of it', () => {
  test('a page of the web has lines that nobody sees, and that is no file with something in it', () => {
    expect(besideOf('text/html', [{ code: 'hidden_text', count: 4, places: [] }], {})).toEqual([])
  })

  test('two kinds of hidden words are one kind, and names are short, on one line and at most ten', () => {
    const places = Array.from({ length: 14 }, (_, index) => `Sheet "${index}\n${'x'.repeat(200)}": rows 2 to 4`)
    const [words, cells] = besideOf(TYPES.xlsx, [{ code: 'hidden_text', count: 2, places: [] }, { code: 'unseen', count: 3, places: [] }, { code: 'hidden_cells', count: 14, places }, { code: 'macros', count: 1, places: [] }], {})
    expect(words).toEqual({ what: 'hidden_text', count: 5, names: [] })
    expect([cells!.count, cells!.names.length, cells!.names[0]]).toEqual([14, 10, `0 ${'x'.repeat(98)}…`])
  })

  test('of an archive with a thousand files fifty things are said', () => {
    const files = Array.from({ length: 1_000 }, (_, index) => ({ name: `${index}.docx`, beside: [{ what: 'comments' as const, count: 1, names: [] }] }))
    expect(besideInside([], files)).toHaveLength(50)
  })
})

describe('a file that the Runtime writes itself has nothing of it', () => {
  const text: ExprType = { kind: 'text' }
  const rows = { kind: 'list', of: { kind: 'object', fields: { part: { type: text, isRequired: true }, count: { type: { kind: 'whole' }, isRequired: true } } } } as unknown as ExprType
  const WRITTEN: Array<[name: string, type: string, order: Omit<FileOrder, 'timeZone'>]> = [
    ['a letter', TYPES.docx, { source: { way: 'content', as: 'docx', text: '# Offer\n\nDear {{who}},\n\n| Part | Price |\n| --- | --- |\n| A-1 | 12 |\n\nYours' }, data: { who: 'Grace' }, type: { kind: 'object', fields: { who: { type: text, isRequired: true } } } as unknown as ExprType }],
    ['slides', TYPES.pptx, { source: { way: 'content', as: 'pptx', text: '# Offer\n\n- One\n- Two\n\n# Next\n\nWords' }, data: {}, type: { kind: 'object', fields: {} } }],
    ['a table', TYPES.xlsx, { source: { way: 'rows', as: 'xlsx', name: 'Parts.xlsx' }, data: [{ part: 'A-1', count: 3 }], type: rows }],
  ]
  test.each(WRITTEN)('%s', async (_name, type, order) => {
    for (const more of [{}, { mark: { share: 'all' as const, file: 'f-1' } }]) {
      const made = makeFile({ timeZone: 'Europe/Berlin', language: 'en', ...order, ...more })
      if (!made.ok) throw new Error(made.message)
      expect(await beside(Buffer.from(made.bytes, 'base64'), type)).toEqual([])
    }
  })
})
