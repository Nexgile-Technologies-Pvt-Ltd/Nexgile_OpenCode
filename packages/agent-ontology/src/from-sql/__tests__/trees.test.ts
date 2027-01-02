/** A table whose rows point to other rows of it (#2215): a product group lies in a larger one, and an invoice that cancels another one lies in nothing. */
import { describe, expect, test } from 'bun:test'
import { changeContent, EMPTY_MAP, type EntryContent } from '../../entry/index.ts'
import { withKnown } from '../../entry/merge.ts'
import { draftFromDatabase, placeDrafts, type DraftOptions, type DraftProgress } from '../index.ts'
import type { TableLink } from '../links.ts'
import { liesInside, type TreeShape } from '../trees.ts'
import { memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'

const key = (name: string, column: string) => ({ foreignKeys: [{ name: `${name}_${column}`, columns: [column], to: { schema: 'erp', name }, toColumns: ['id'] }] })
/** Each of them lies in the one with a third of its number, or in none. */
const third = (n: number): number | null => (n < 3 ? null : Math.floor(n / 3))
const TABLES = (): MadeTable[] => [
  table('erp.product_groups', { id: 'integer', title: 'text(40)', parent_id: 'integer?' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, title: `Group ${n}`, parent_id: third(n) })), ...key('product_groups', 'parent_id') }),
  // nothing in the name says it, and the rows do
  table('erp.cost_centers', { id: 'integer', title: 'text(40)', cc2: 'integer?' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, title: `Centre ${n}`, cc2: third(n) })), ...key('cost_centers', 'cc2') }),
  table('erp.invoices', { id: 'integer', title: 'text(40)', cancels_id: 'integer?' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, title: `Invoice ${n}`, cancels_id: n % 2 === 0 ? n - 1 : null })), ...key('invoices', 'cancels_id') }),
  // a chain: each version names the one before it
  table('erp.contracts', { id: 'integer', title: 'text(40)', c2: 'integer?' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, title: `Contract ${n}`, c2: n === 1 ? null : n - 1 })), ...key('contracts', 'c2') }),
]
async function draft(more: Partial<DraftOptions> = {}, options: Parameters<typeof memoryDatabase>[1] = {}, map = EMPTY_MAP) {
  const tables = TABLES()
  const reader = memoryDatabase(tables, options)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })), questions: true, ...more })
  const placed = await placeDrafts(map, reader, drafts, { kind: 'program', name: 'from-sql' }, '2027-01-02T00:00:00Z', { ask: 'warehouse' })
  const of = (object: string) => placed.map.entries.find(({ kind, content }) => kind === 'link' && (content.from as { object: string }).object === object)!
  return { reader, map: placed.map, of, inside: (object: string) => [of(object).content.inside, (of(object).open ?? []).filter(({ code }) => code === 'inside').map(({ text, reason }) => `${text} ${reason}`)] }
}
const idOf = (map: Awaited<ReturnType<typeof draft>>['map'], name: string): string => String(map.entries.find(({ kind, content }) => kind === 'object' && content.table === `erp.${name}`)!.content.id)

describe('a draft', () => {
  test('finds the tables whose rows lie in each other, by the name of the column or by the rows, and asks a person', async () => {
    const { map, inside } = await draft()
    const said = (name: string) => inside(idOf(map, name))
    expect(said('product_groups')).toEqual([true, ['Does each "Product group" lie in the one that "parent_id" names, as a product group in a larger one? 38 rows name 13 others, and 32 of them lie still deeper. A question can then take one of them with everything below it.']])
    expect(said('cost_centers')).toEqual([true, [expect.stringContaining('lie in the one that "cc2" names')]])
    expect([said('invoices'), said('contracts')]).toEqual([[undefined, []], [undefined, []]])
  })
  test('goes by the name alone where the database has no answer in time', async () => {
    const { map, inside } = await draft({}, { noTrees: true })
    expect(inside(idOf(map, 'product_groups'))).toEqual([true, [expect.stringContaining('The name "parent_id" says it.')]])
    expect(inside(idOf(map, 'cost_centers'))).toEqual([undefined, []])
  })
  test('does not count again when it goes on', async () => {
    let saved: DraftProgress | undefined
    const first = await draft({ save: (progress) => { saved = structuredClone(progress) } })
    const second = await draft({ progress: saved! })
    // (the column of the cancelled invoices is not asked at all)
    expect([first, second].map(({ reader }) => reader.asked.filter(({ method }) => method === 'treeShape').length)).toEqual([3, 0])
  })
  test('keeps what a person has said of a link whose column does not show it', async () => {
    const { map, of } = await draft()
    const link = of(idOf(map, 'contracts'))
    const changed = changeContent(link, { ...link.content, inside: true }, { kind: 'person', id: 'person:ada', roles: [] }, '2027-01-03T00:00:00Z')
    if (!changed.ok) throw new Error('It was not written.')
    const again = await draft({}, {}, { ...map, entries: map.entries.map((one) => (one === link ? changed.entry : one)) })
    expect(again.inside(idOf(again.map, 'contracts'))[0]).toBe(true)
    expect(again.of(idOf(again.map, 'contracts')).proposals ?? []).toEqual([])
    // also where the source says something new of the link
    expect(withKnown({ ...link.content, title: 'Another title' } as EntryContent, changed.entry.content)).toMatchObject({ title: 'Another title', inside: true })
    expect(withKnown({ ...link.content, many: 'none' } as EntryContent, changed.entry.content).inside).toBeUndefined()
  })
})

describe('by the name of the column and by what was counted', () => {
  const link = (column: string, more: Partial<TableLink> = {}): TableLink => ({ from: { schema: 'a', name: 'b', columns: [column] }, to: { schema: 'a', name: 'b', columns: ['id'] }, many: 'from', how: 'key', ...more })
  const [tree, chain, flat]: TreeShape[] = [{ lower: 100, uppers: 20, deeper: 60 }, { lower: 100, uppers: 100, deeper: 98 }, { lower: 100, uppers: 20, deeper: 0 }] as never
  test('a name that says so needs no count, and a chain of versions is none', () => {
    for (const name of ['parent_no', 'ParentAccountId', 'upper_no', 'uebergeordnet_id', 'obergruppe', 'hauptgruppe_nr', 'manager_id', 'reports_to', 'belongs_to_id']) expect([name, liesInside(link(name), null), liesInside(link(name), tree!), liesInside(link(name), chain!)]).toEqual([name, true, true, false])
    for (const name of ['cancels_id', 'replaced_by', 'previous_id', 'original_id', 'parent_copied_from', 'nachfolger_id', 'root_id', 'related_id', 'bill_to_id', 'substitute_id']) expect([name, liesInside(link(name), null), liesInside(link(name), tree!)]).toEqual([name, false, false])
  })
  test('without one, several have to lie in each, and those in others again', () => {
    expect([null, tree!, chain!, flat!].map((shape) => liesInside(link('b2'), shape))).toEqual([false, true, false, false])
    expect(liesInside(link('parent_id'), { lower: 3, uppers: 3, deeper: 0 })).toBe(true)
  })
  test('the client comes along, and another table or a link for some rows is none', () => {
    const client = link('parent_id', { from: { schema: 'a', name: 'b', columns: ['mandt', 'parent_id'] }, to: { schema: 'a', name: 'b', columns: ['mandt', 'id'] } })
    expect(liesInside(client, null)).toBe(true)
    expect([link('parent_id', { to: { schema: 'a', name: 'c', columns: ['id'] } }), link('parent_id', { many: 'none' }), link('parent_id', { when: { column: 'kind', equals: 'x' } })].map((one) => liesInside(one, tree!))).toEqual([false, false, false])
  })
})
