/** JSY-5: the CSV with the history of many documents: its columns, its days, the documents it names and its problems. */
import { describe, expect, test } from 'bun:test'
import { PAST_VERSION_LIMITS } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { entriesOfVersions } from '../source.ts'
import { knownPastVersions } from '../store.ts'
import { dayOrderOf } from '@nexgile/spec-model/written-days'
import { readDay, readPastVersionTable, type TableDocument } from '../table.ts'

const document = (id: string, title: string, keys: string[]): TableDocument => ({ id, projectId: 'p', specId: null, madeAt: new Date('2026-05-04T09:00:00Z'), title, keys: [id, title, ...keys] })
const REFUNDS = document('d1', 'Refunds / Requirements', ['refunds/requirements', 'refunds'])
const DESIGN = document('d2', 'Refunds / Design', ['refunds/design', 'refunds'])
const PRODUCT = document('d3', 'Product', ['product', 'product/product'])
const ALL = [REFUNDS, DESIGN, PRODUCT]
const read = (text: string, known = new Map()) => readPastVersionTable(text, ALL, known)
const problems = (text: string) => read(text).rows.map((r) => [r.shown.row, r.shown.state, r.shown.problem, r.shown.column])

describe('days', () => {
  test('one way to read a day, or none', () => {
    expect(['2023-03-12', '2023/3/12', '2023.03.12', '12.03.2023', '12. 3. 2023', '2023-03-12T14:05:00Z', '2023-03-12 14:05', '05/05/2023'].map((t) => readDay(t, null))).toEqual([
      '2023-03-12', '2023-03-12', '2023-03-12', '2023-03-12', '2023-03-12', '2023-03-12', '2023-03-12', '2023-05-05',
    ])
    expect(['03/04/2023', '30.02.2023', '2023-13-01', '12 March 2023', 'yesterday', '12.03.23', '45000', '2023-03-123', '0000-01-01'].map((t) => readDay(t, null))).toEqual(Array(9).fill(null))
  })

  test('a column shows which number is the day, unless it says both or neither', () => {
    expect([dayOrderOf(['03/04/2023', '25/04/2023']), dayOrderOf(['03/04/2023', '04/25/2023']), dayOrderOf(['25/04/2023', '04/25/2023']), dayOrderOf(['03/04/2023']), dayOrderOf([])]).toEqual(['day_first', 'month_first', null, null, null])
    expect([readDay('03/04/2023', 'day_first'), readDay('03/04/2023', 'month_first')]).toEqual(['2023-04-03', '2023-03-04'])
  })
})

describe('the table', () => {
  test('its columns in English, German and French, in any order and case; another column is named, a second one of a kind too', () => {
    expect(read('Approved_By,DOCUMENT,Date,Version,Cost centre,Rev\nK. Weber,product,2023-03-12,2.0,17,B').columns).toEqual(['approved_by', 'document', 'date', 'version'])
    expect(read('Approved_By,DOCUMENT,Date,Version,Cost centre,Rev\nK. Weber,product,2023-03-12,2.0,17,B').ignored).toEqual(['Cost centre', 'Rev'])
    const german = read('\ufeffDokument;Datum;Freigegeben von;Freigegeben am;Bedeutung\r\nProduct;01.03.2023;K. Weber;12.03.2023;Qualität\r\n')
    expect(german.rows[0]!.shown).toMatchObject({ documentId: 'd3', datedOn: '2023-03-01', approvedBy: 'K. Weber', approvedOn: '2023-03-12', meaning: 'Qualität', state: 'new' })
    expect(read('Fichier\tDate de version\tAuteur\tApprouvé par\tApprouvé le\nProduct\t2023-03-01\tA. Roux\tJ. Moreau\t2023-03-12').rows[0]!.shown).toMatchObject({ author: 'A. Roux', approvedBy: 'J. Moreau', state: 'new' })
  })

  test('a field in quotes may hold separators and lines; rows are counted as a spreadsheet does, and an empty one is passed over', () => {
    const table = read('document,date,approved by\n\nproduct,2023-03-12,"Weber, K.\nand Lindt, S."\n,,\nproduct,2023-03-13,A. Roux')
    expect(table.rows.map((r) => [r.shown.row, r.shown.approvedBy])).toEqual([[3, 'Weber, K. and Lindt, S.'], [5, 'A. Roux']])
  })

  test('a document by its id, its path in an export, an address, its spec with its kind, or its title', () => {
    const names = ['d1', 'refunds/requirements.md', 'docs/specs/refunds/requirements.md', 'Refunds / Requirements', 'https://app.example.test/o/acme/specs/SHOP/refunds/requirements', '.\\specs\\refunds\\design.md', 'docs/product.md', 'PRODUCT']
    const table = read(`document,date,version\n${names.map((n, i) => `${n},2023-01-${10 + i},1.${i}`).join('\n')}`)
    expect(table.rows.map((r) => r.shown.documentId)).toEqual(['d1', 'd1', 'd1', 'd1', 'd1', 'd2', 'd3', 'd3'])
  })

  test('each problem with its row and its column, and the other rows go on', () => {
    expect(
      problems(
        [
          'document,date,version,approved by,approved on,link',
          'product,2023-03-12,2.0,K. Weber,2023-03-14,https://wiki.example.test/a',
          ',2023-03-12,2.0,,,',
          'nowhere,2023-03-12,2.0,,,',
          'refunds,2023-03-12,2.0,,,',
          'product,,2.0,,,',
          'product,03/04/2023,2.0,,,',
          'product,2026-05-05,3.0,,,',
          'product,2023-03-12,3.0,K. Weber,2026-05-05,',
          'product,2023-03-12,,,,',
          `product,2023-03-12,${'9'.repeat(PAST_VERSION_LIMITS.versionChars + 1)},,,`,
          'product,2023-03-12,4.0,,,http://wiki.example.test/a',
          'product,2023-03-12,4.0,,,https://k:secret@wiki.example.test/a',
          'product,2023-03-12,2.0,k. weber,2023-03-14,',
          'product,2026-05-04,5.0,,,',
        ].join('\n'),
      ),
    ).toEqual([
      [2, 'new', null, null],
      [3, 'problem', 'document_missing', 'document'],
      [4, 'problem', 'document_unknown', 'document'],
      [5, 'problem', 'document_ambiguous', 'document'],
      [6, 'problem', 'day_missing', null],
      [7, 'problem', 'day_unreadable', 'date'],
      [8, 'problem', 'day_too_new', 'date'],
      [9, 'problem', 'day_too_new', 'approved on'],
      [10, 'problem', 'nothing_said', null],
      [11, 'problem', 'too_long', 'version'],
      [12, 'problem', 'link_invalid', 'link'],
      [13, 'problem', 'link_invalid', 'link'],
      [14, 'already', null, null],
      // the day the document was made here still counts
      [15, 'new', null, null],
    ])
  })

  test('what the history has already, with its names or without them, is not taken twice; a full document takes no more', () => {
    const facts = { version: '2.0', datedOn: '2023-03-12', author: null, approvedBy: 'K. Weber', approvedOn: null, meaning: null }
    const text = 'document,date,version,approved by\nproduct,2023-03-12,2.0,K.  WEBER'
    expect(read(text, new Map([['d3', knownPastVersions([{ ...facts, namesLeftOut: false }])]])).rows[0]!.shown.state).toBe('already')
    expect(read(text, new Map([['d3', knownPastVersions([{ ...facts, approvedBy: null, namesLeftOut: true }])]])).rows[0]!.shown.state).toBe('already')
    expect(read(text, new Map([['d1', knownPastVersions([{ ...facts, namesLeftOut: false }])]])).rows[0]!.shown.state).toBe('new')
    const full = knownPastVersions(Array.from({ length: PAST_VERSION_LIMITS.perDocument }, (_, i) => ({ ...facts, version: `0.${i}`, namesLeftOut: false })))
    expect(read(text, new Map([['d3', full]])).rows[0]!.shown).toMatchObject({ state: 'problem', problem: 'too_many' })
  })

  test('a file without the two columns, an empty one and one with too many rows are refused whole', () => {
    const code = (text: string) => {
      try {
        read(text)
        return null
      } catch (err) {
        return err instanceof ApiError ? [err.code, (err.details as { problem?: string; limit?: string }).problem ?? (err.details as { limit?: string }).limit] : err
      }
    }
    expect([code(''), code('just a note'), code('document,author\nproduct,A. Roux'), code('name;date\nx;2023-03-12')]).toEqual(Array(4).fill(['past_version_refused', 'table_unreadable']))
    const rows = (n: number) => `document,date,version\n${Array.from({ length: n }, (_, i) => `product,2023-03-12,${i}`).join('\n')}`
    expect(code(rows(PAST_VERSION_LIMITS.tableRows + 1))).toEqual(['limit_reached', 'past_versions_table_rows'])
    expect(read(rows(PAST_VERSION_LIMITS.tableRows)).rows).toHaveLength(PAST_VERSION_LIMITS.tableRows)
  })
})

test("a source's versions become entries, the oldest first; a line without a name or listed twice, and a long name", () => {
  expect(
    entriesOfVersions([
      { label: '2.0', madeAt: new Date('2023-03-12T23:30:00Z'), by: 'K. Weber', note: ' Approved\n by the board ' },
      { label: '1.0', madeAt: new Date('2022-11-02T08:00:00Z'), by: null },
      { label: '2.0', madeAt: new Date('2023-03-12T23:30:00Z'), by: 'K. Weber' },
      { label: ' ', madeAt: new Date('2022-11-02T08:00:00Z'), by: 'x' },
    ]).map(({ version, datedOn, author, quote }) => [version, datedOn, author, quote]),
  ).toEqual([['1.0', '2022-11-02', null, null], ['2.0', '2023-03-12', 'K. Weber', 'Approved by the board']])
  expect([...entriesOfVersions([{ label: '1', madeAt: new Date(0), by: 'x'.repeat(300) }])[0]!.author!]).toHaveLength(PAST_VERSION_LIMITS.nameChars)
})
