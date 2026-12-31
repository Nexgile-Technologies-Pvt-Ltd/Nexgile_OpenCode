/** How the table of the runs is arranged: what stands in the address, which columns are there, and how wide they are. */
import { describe, expect, test } from 'bun:test'
import { afterOf, arrangedBy, arrangedOf, type Column, type ColumnId, columnsShown, columnsText, isSameLook, type Look, moved, nameOfColumn, ROWS_BY, type RowsBy, SORTS, sortedBy, sortOf, USUAL, type ViewLook, widthsFor, wordsOf } from '../arranged.ts'
import { textsOf } from '../../i18n/all.ts'

const of = (words: string) => arrangedOf(new URLSearchParams(words))
const free = (...ids: ColumnId[]): Column[] => ids.map((id) => ({ id, width: null }))
const lookWith = (offered: ColumnId[], kept: Column[]): Look => ({ offered: { run: offered, conversation: offered, case: offered }, columns: { run: kept, conversation: kept, case: kept }, chosen: [] }) as unknown as Look

describe('the address', () => {
  test('says nothing while everything is as usual, and each other table comes back from it', () => {
    expect(wordsOf(USUAL)).toEqual({})
    expect(of('')).toEqual(USUAL)
    for (const rows of ROWS_BY)
      for (const sort of SORTS)
        for (const order of ['asc', 'desc'] as const)
          for (const columns of [null, free('name', 'cost'), [{ id: 'tokens', width: 120 }, { id: 'name', width: null }] satisfies Column[]]) {
            const arranged = { rows, sort, order, columns }
            expect(arrangedOf(new URLSearchParams(wordsOf(arranged)))).toEqual(arranged)
          }
  })

  test.each([
    ['rows=person&sort=beauty&order=sideways', USUAL],
    ['rows=&sort=&order=&columns=', USUAL],
    ['columns=,,,', USUAL],
    ['columns=<b>,name%20x,NAME:300,x:y:z%27', { ...USUAL, columns: free('x' as ColumnId) }],
    ['columns=name,name:300,cost', { ...USUAL, columns: free('name', 'cost') }],
    ['columns=name:1,cost:9999,tokens:-5,state:1e3', { ...USUAL, columns: [{ id: 'name', width: 48 }, { id: 'cost', width: 1200 }, { id: 'tokens', width: null }, { id: 'state', width: null }] }],
  ] as const)('that somebody has changed by hand, %s, breaks nothing', (words, wanted) => {
    expect(of(words)).toEqual(wanted as never)
  })
})

describe('the columns', () => {
  const kept = free('name', 'state', 'cost')
  const look = lookWith(['name', 'state', 'cost', 'tokens'], kept)

  test('are those of the address, then those that the person keeps, and never one that is not offered', () => {
    expect(columnsShown(USUAL, look)).toEqual(kept)
    expect(columnsShown({ ...USUAL, columns: free('tokens', 'name') }, look)).toEqual(free('tokens', 'name'))
    expect(columnsShown({ ...USUAL, columns: free('person', 'tokens') }, look)).toEqual(free('tokens'))
    expect(columnsShown(of('columns=__proto__,x,cost'), look)).toEqual(free('cost'))
    // nothing of it is left: rather the own ones than an empty table
    expect(columnsShown({ ...USUAL, columns: free('person', 'saved') }, look)).toEqual(kept)
  })

  test('are three that everybody sees as long as nobody knows what the person keeps', () => {
    expect(columnsShown(USUAL, undefined)).toEqual(free('name', 'agent', 'state'))
    expect(columnsShown({ ...USUAL, columns: free('saved', 'agent') }, undefined)).toEqual(free('agent'))
  })

  test('stand in one line of text', () => expect(columnsText([{ id: 'name', width: 300 }, { id: 'cost', width: null }])).toBe('name:300,cost'))

  test.each([
    [0, 2, 'bca'], [2, 0, 'cab'], [1, 1, 'abc'], [0, 99, 'bca'], [2, -5, 'cab'],
  ] as const)('one of them goes from place %d to %d: %s', (from, to, wanted) => {
    const all = ['a', 'b', 'c']
    expect(moved(all, from, to).join('')).toBe(wanted)
    expect(all.join('')).toBe('abc')
  })
})

test('the newest run of a conversation is called its last message, in the table and where the columns are chosen', () => {
  expect(ROWS_BY.map((by) => nameOfColumn(textsOf('en'), 'last', by))).toEqual(ROWS_BY.map((by) => (by === 'conversation' ? 'Last message' : 'Newest run')))
  expect(nameOfColumn(textsOf('en'), 'worked', 'conversation')).toBe('Took')
})

describe('the order', () => {
  test.each([
    ['begun', 'run', 'at'], ['last', 'run', null], ['last', 'conversation', 'at'], ['last', 'case', 'at'], ['begun', 'case', null], ['cost', 'run', 'cost'], ['first_word', 'conversation', 'first_word'], ['name', 'run', null], ['tags', 'case', null],
  ] as const satisfies ReadonlyArray<readonly [ColumnId, RowsBy, unknown]>)('the column %s in rows by %s goes by %p', (column, rows, wanted) => expect(sortOf(column, rows)).toBe(wanted))

  test('begins with the largest, turns with the next press, and turns back', () => {
    const first = sortedBy(USUAL, 'cost')
    expect(first).toEqual({ sort: 'cost', order: 'desc' })
    expect(sortedBy(first, 'cost')).toEqual({ sort: 'cost', order: 'asc' })
    expect(sortedBy(sortedBy(first, 'cost'), 'cost')).toEqual(first)
    expect(sortedBy({ sort: 'cost', order: 'asc' }, 'tokens')).toEqual({ sort: 'tokens', order: 'desc' })
  })
})

describe('the widths', () => {
  const columns: Column[] = [{ id: 'name', width: 400 }, { id: 'agent', width: null }, { id: 'cost', width: null }]
  const sum = (all: number[]): number => all.reduce((one, other) => one + other, 0)

  test('fill the room, and what a person has chosen stays as it is', () => {
    for (const room of [650, 700, 900, 2000]) {
      const all = widthsFor(columns, room)
      expect(all[0]).toBe(400)
      expect(sum(all)).toBeLessThanOrEqual(room)
      expect(sum(all)).toBeGreaterThan(room - columns.length)
    }
  })

  test('do not get narrower than one can read, and then the table is wider than its place', () => {
    const least = widthsFor(columns, 0)
    expect(least).toEqual(widthsFor(columns, 500))
    expect(Math.min(...least)).toBeGreaterThanOrEqual(80)
    expect(sum(least)).toBeGreaterThan(500)
  })

  test('are numbers also when there is nothing to share', () => {
    expect(widthsFor([], 500)).toEqual([])
    expect(widthsFor([{ id: 'name', width: 100 }], 500)).toEqual([100])
  })
})

test('a view that says nothing of the table is as usual, and with other columns, or the same in another order, it is changed', () => {
  const look = { rows: 'case', sort: 'cost', order: 'desc', columns: free('name', 'cost'), hidden: 0 } as ViewLook
  expect(isSameLook(null, USUAL)).toBe(true)
  expect(isSameLook(null, { ...USUAL, order: 'asc' })).toBe(false)
  expect(isSameLook(look, arrangedBy(look))).toBe(true)
  expect(isSameLook({ ...look, columns: null }, arrangedBy(look))).toBe(false)
  expect(isSameLook({ ...look, columns: free('cost', 'name') }, arrangedBy(look))).toBe(false)
})

test('an address from before the table goes on behind the same run', () => {
  expect(afterOf('')).toBeUndefined()
  expect(afterOf('2026-12-01T08:00:00.000Z~run-7')).toBe('2026-12-01T08:00:00.000Z~~2026-12-01T08:00:00.000Z~run-7')
  expect(afterOf('a~b~c~d')).toBe('a~b~c~d')
  expect(afterOf('nonsense')).toBe('nonsense')
})
