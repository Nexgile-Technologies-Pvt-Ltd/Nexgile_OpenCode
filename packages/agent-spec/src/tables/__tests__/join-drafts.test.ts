/** Two people change the same table at the same time. */
import { describe, expect, test } from 'bun:test'
import type { Rule } from '../../schema/rules.ts'
import { columnsOf, type DraftRow, joinDrafts, type TableDraft } from '../index.ts'

const rule = (names: readonly string[]): Pick<Rule, 'input' | 'output'> => ({
  input: { type: 'object', properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])) },
  output: { type: 'object', properties: { by: { type: 'string' } }, required: ['by'] },
})
const columns = columnsOf(rule(['country', 'group']))
const row = (id: string, country: string, group: string, by: string, note = ''): DraftRow => ({ id, cells: [country, group, by], note })
const before: TableDraft = { fits: 'one', otherwise: null, rows: [row('a', 'DE', 'any', 'team'), row('b', 'AT', 'any', 'team'), row('c', 'CH', 'any', 'board')] }
const join = (mine: Partial<TableDraft>, theirs: Partial<TableDraft>) => joinDrafts({ columns, draft: before }, { ...before, ...mine }, { columns, draft: { ...before, ...theirs } })
const [a, b, c] = before.rows as [DraftRow, DraftRow, DraftRow]

describe('two people change one table', () => {
  test('what only one of them changed is taken from them, whoever it was', () => {
    const changed: Partial<TableDraft> = { fits: 'first', rows: [c, row('a', 'DE, FR', 'any', 'team', 'since May'), row('d', 'IT', 'new', 'team')], otherwise: ['', '', 'board'] }
    expect(join(changed, {})).toEqual({ draft: { ...before, ...changed } as TableDraft, both: [], gaveWay: [] })
    expect(join({}, changed)).toEqual({ draft: { ...before, ...changed } as TableDraft, both: [], gaveWay: [] })
    expect(join(changed, changed)).toEqual({ draft: { ...before, ...changed } as TableDraft, both: [], gaveWay: [] })
  })

  test('two cells of one row go together, and new rows of both stay where they were put', () => {
    const { draft, both } = join({ rows: [{ ...a, cells: ['DE', 'old', 'team'] }, row('m', 'FR', 'any', 'team'), b, c] }, { rows: [{ ...a, cells: ['DE', 'any', 'board'], note: 'they' }, b, row('t', 'IT', 'any', 'team'), c] })
    expect(both).toEqual([])
    expect(draft.rows).toEqual([row('a', 'DE', 'old', 'board', 'they'), row('m', 'FR', 'any', 'team'), b, row('t', 'IT', 'any', 'team'), c])
  })

  test('the same cell with two texts is listed, and the text of the person who asks stays', () => {
    const { draft, both } = join(
      { rows: [{ ...a, cells: ['DE', 'any', 'legal'], note: 'mine' }, b, c], otherwise: ['', '', 'mine'] },
      { rows: [{ ...a, cells: ['DE', 'any', 'board'], note: 'theirs' }, b, c], otherwise: ['', '', 'theirs'] },
    )
    expect(draft.rows[0]).toEqual(row('a', 'DE', 'any', 'legal', 'mine'))
    expect(draft.otherwise).toEqual(['', '', 'mine'])
    expect(both).toEqual([{ row: 'a', column: 2, theirs: 'board' }, { row: 'a', column: 3, theirs: 'theirs' }, { row: 'otherwise', column: 2, theirs: 'theirs' }])
  })

  test('a row that one took out and the other changed stays, and is listed', () => {
    const changed = { ...b, cells: ['AT, LI', 'any', 'team'] }
    expect(join({ rows: [a, c] }, { rows: [a, changed, c] })).toEqual({ draft: { ...before, rows: [a, changed, c] }, both: [{ row: 'b', column: null, theirs: 'AT, LI | any | team' }], gaveWay: [] })
    expect(join({ rows: [a, changed, c] }, { rows: [a, c] })).toEqual({ draft: { ...before, rows: [a, changed, c] }, both: [{ row: 'b', column: null, theirs: null }], gaveWay: [] })
    // nobody changed it: it is gone
    expect(join({ rows: [a, c] }, {})).toEqual({ draft: { ...before, rows: [a, c] }, both: [], gaveWay: [] })
  })

  test('two new rows with the same name are two rows', () => {
    const { draft, both } = join({ rows: [...before.rows, row('row-4', 'FR', 'any', 'team')] }, { rows: [...before.rows, row('row-4', 'IT', 'any', 'team')] })
    expect(both).toEqual([])
    expect(draft.rows.slice(3).map(({ id, cells }) => [id, cells[0]])).toEqual([['row-5', 'FR'], ['row-4', 'IT']])
    // the same row twice is one
    expect(join({ rows: [...before.rows, row('row-4', 'IT', 'any', 'team')] }, { rows: [...before.rows, row('row-4', 'IT', 'any', 'team')] }).draft.rows).toHaveLength(4)
  })

  test('the order is the one of who moved rows', () => {
    const ids = ({ draft }: { draft: TableDraft }) => draft.rows.map(({ id }) => id).join('')
    expect(ids(join({ rows: [c, a, b] }, { rows: [a, b, { ...c, note: 'x' }] }))).toBe('cab')
    expect(ids(join({ rows: [a, b, { ...c, note: 'x' }] }, { rows: [c, a, b] }))).toBe('cab')
    expect(ids(join({ rows: [c, a, b] }, { rows: [b, a, c] }))).toBe('bac')
  })

  test('the other person gave the table another column, and took one away', () => {
    const now = columnsOf(rule(['group', 'amount']))
    const theirs: TableDraft = { ...before, rows: [{ ...a, cells: ['any', '> 5', 'team'] }, { ...b, cells: ['any', 'any', 'team'] }, { ...c, cells: ['any', 'any', 'board'] }] }
    const { draft, both } = joinDrafts({ columns, draft: before }, { ...before, rows: [{ ...a, cells: ['DE', 'old', 'team'] }, b, c, row('d', 'IT', 'new', 'team')] }, { columns: now, draft: theirs })
    expect(both).toEqual([])
    expect(draft.rows.map(({ cells }) => cells)).toEqual([['old', '> 5', 'team'], ['any', 'any', 'team'], ['any', 'any', 'board'], ['new', '', 'team']])
  })
})
