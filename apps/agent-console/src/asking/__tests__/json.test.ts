/** A file of JSON before anybody gives it to a conversation (KNW-6): its tables, their first rows, and which of them go along. */
import { describe, expect, test } from 'bun:test'
import { listsOf, turned, withoutLists, type ListOfFile } from '../json.ts'

const RETURNS = [
  { no: 'R-1', customer: { name: 'Muster GmbH' }, total: 120.5, lines: [{ sku: 'S-1', parts: [{ no: 1 }, { no: 2 }] }, { sku: 'S-2', parts: [] }], notes: [{ text: 'late' }] },
  { no: 'R-2', customer: { name: 'Beispiel AG' }, total: 7, lines: [{ sku: 'S-1', parts: [{ no: 1 }] }], notes: [] },
]
const read = (value: unknown, name = 'returns.json'): ListOfFile[] => {
  const found = listsOf(typeof value === 'string' ? value : JSON.stringify(value), name, 'Europe/Berlin')
  if ('problem' in found) throw new Error(found.problem.code)
  return found.lists
}
const problem = (text: string, name = 'returns.json') => {
  const found = listsOf(text, name, 'Europe/Berlin')
  return 'problem' in found ? found.problem.code : null
}

describe('the tables of a file', () => {
  test('are the list and the lists in it, by a name that people read, with rows, columns and the first rows', () => {
    const lists = read(RETURNS)
    expect(lists.map(({ name, within, rows }) => [name, within, rows])).toEqual([['returns', null, 2], ['returns, lines', 0, 3], ['returns, lines, parts', 1, 3], ['returns, notes', 0, 1]])
    expect(lists[0]!.columns).toEqual(['no', 'customer.name', 'total'])
    expect(lists[0]!.first[0]).toEqual(['R-1', 'Muster GmbH', '120.5'])
    expect(lists.every((one) => one.problem === null)).toBe(true)
    expect(read(Array.from({ length: 40 }, (_, no) => ({ no })))[0]).toMatchObject({ rows: 40, first: [['0'], ['1'], ['2'], ['3'], ['4']] })
  })
  test('what stands beside the lists is no table to ask, unless there is nothing else', () => {
    expect(read({ made: '2026-12-31', returns: RETURNS }).map(({ name }) => name)).not.toContain('returns')
    expect(read({ made: '2026-12-31', returns: RETURNS }, 'export.json')[0]).toMatchObject({ name: 'export, returns', path: 'returns', within: null })
  })
  test('one object in each line is a table too, and what nobody can read is said with its reason', () => {
    expect(read(RETURNS.map((one) => JSON.stringify(one)).join('\n'), 'returns.jsonl')).toHaveLength(4)
    expect(problem('[{"a": 1},')).toBe('broken_json')
    expect(problem('{}')).toBe('no_list')
    expect(problem('"R-1"')).toBe('no_list')
    expect(problem('['.repeat(500))).toBe('too_deep')
  })
})

describe('which tables go along', () => {
  const lists = read(RETURNS)
  const after = (chosen: number[], at: number) => [...turned(lists, new Set(chosen), at)]
  test('a list brings the ones around it, and takes those inside of it away', () => {
    expect(after([], 2)).toEqual([0, 1, 2])
    expect(after([0, 1, 2, 3], 1)).toEqual([0, 3])
    expect(after([0, 1, 2, 3], 0)).toEqual([])
    expect(after([0, 3], 1)).toEqual([0, 1, 3])
    expect(after([0, 1, 2, 3], 3)).toEqual([0, 1, 2])
  })
  test('what is left out is not in the file that a conversation gets', () => {
    const text = withoutLists(JSON.stringify(RETURNS), new Set(['lines.parts', 'notes']))
    expect(text).not.toContain('parts')
    expect(text).not.toContain('late')
    expect(read(text).map(({ name, rows }) => [name, rows])).toEqual([['returns', 2], ['returns, lines', 3]])
  })
})
