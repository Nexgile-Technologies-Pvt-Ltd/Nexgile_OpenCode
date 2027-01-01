import { expect, test } from 'bun:test'
import { FAR, type GraphEntry, graphEntryOf, graphKey, namedIn, namersOf, placed, shortOf, withRead } from '../index.ts'

const keysOf = (entries: readonly GraphEntry[]): string[] => entries.map(graphKey)
let at = 5
const random = (below: number): number => Math.floor(((at = (at * 16807) % 2147483647) / 2147483647) * below)

/** What the server does with what it has: an end that is not there is left out, and everything gets its sources. */
type Said = Parameters<typeof graphEntryOf>[0]
function served(said: readonly Said[]): GraphEntry[] {
  const entries = said.flatMap((one) => graphEntryOf(one) ?? [])
  const there = new Set(keysOf(entries))
  return placed(entries).map(({ from, to, parts, about, ...entry }): GraphEntry => {
    const [some, of] = [parts?.filter((key) => there.has(key)), about?.filter((key) => there.has(key))]
    return { ...entry, ...(from && there.has(from) && { from }), ...(to && there.has(to) && { to }), ...(some?.length && { parts: some }), ...(of?.length && { about: of }) }
  }).sort((a, b) => (graphKey(a) < graphKey(b) ? -1 : 1))
}
function made(n: number, count: number): Said {
  const [kind, content] = ([
    ['object', { source: { kind: 'database', ref: `db-${random(3)}` }, table: `t${n}`, fields: { id: { type: 'string' } } }],
    ['number', { object: `o${random(count)}`, ...(random(2) && { source: { kind: 'database', ref: `db-${random(3)}` } }) }],
    ['number', { number: `o${random(count)}` }],
    ['link', { from: { object: `o${random(count)}` }, to: { object: `o${random(count)}` } }],
    ['thing', { in: { a: { object: `o${random(count)}` } } }],
  ] as const)[random(5)]!
  return { kind, content: { id: `o${n}`, title: `Title ${random(4)}`, ...content } as never, state: random(2) ? 'draft' : 'approved' }
}

test('without what is in it an entry still says what it is, what it names and how many fields it has', () => {
  const entry: GraphEntry = { kind: 'object', id: 'order', title: 'Order', state: 'approved', sources: ['erp'], area: 'Sales', papers: ['a.pdf'], also: ['Purchase'], place: 'sales.orders', fields: [{ name: 'id', title: 'Id' }, { name: 'day', title: 'Day' }] }
  expect(shortOf(entry)).toEqual({ kind: 'object', id: 'order', title: 'Order', state: 'approved', sources: ['erp'], area: 'Sales', fieldCount: 2 })
  expect(shortOf(shortOf(entry))).toEqual(shortOf(entry))
  expect(shortOf({ kind: 'link', id: 'a', title: 'a', state: 'draft', sources: [], from: 'object/a' })).toEqual({ kind: 'link', id: 'a', title: 'a', state: 'draft', sources: [], from: 'object/a' })
})

test('reading only what has changed, and what names it, gives the same as reading everything', () => {
  for (let run = 0; run < 300; run++) {
    const count = 4 + random(20)
    const said = new Map(Array.from({ length: count }, (_, n) => [`o${n}`, made(n, count)]))
    const before = served([...said.values()])
    // some change, some go, some are new: that is what a page hears of, and of nothing that only names one of them
    const heard = new Set<string>()
    const written = (id: string): void => { const one = said.get(id); if (one) heard.add(`${one.kind}/${id}`) }
    for (let n = 0; n < 1 + random(3); n++) {
      const id = `o${random(count + 2)}`
      written(id)
      if (random(3) === 0) said.delete(id)
      else said.set(id, made(Number(id.slice(1)), count))
      written(id)
    }
    const after = served([...said.values()])
    const have = new Set(keysOf(before))
    const news = [...heard].filter((key) => !have.has(key))
    const near = new Set([...heard, ...namersOf(after, news)])
    const first = withRead(before, [...heard], after.filter((entry) => near.has(graphKey(entry))))
    const names = namersOf(before, first.moved)
    const { entries } = withRead(first.entries, names, after.filter((entry) => names.includes(graphKey(entry))))
    expect(entries).toEqual(after)
  }
})

test('what says the same stays the same object, and nothing that names it has to be read', () => {
  const entries = served([{ kind: 'object', content: { id: 'a', title: 'A', source: { kind: 'database', ref: 'x' } }, state: 'draft' }, { kind: 'number', content: { id: 'n', title: 'N', object: 'a' } as never, state: 'draft' }])
  const same = withRead(entries, ['object/a'], [{ ...entries[1]! }])
  expect(same.entries).toBe(entries)
  const named = withRead(entries, ['object/a'], [{ ...entries[1]!, title: 'B' }])
  expect([named.moved, named.entries[0] === entries[0], named.entries[1]!.title]).toEqual([[], true, 'B'])
  expect(withRead(entries, ['object/a'], [{ ...entries[1]!, sources: ['y'] }]).moved).toEqual(['object/a'])
  expect(withRead(entries, ['object/a'], []).moved).toEqual(['object/a'])
})

test('what names an entry, as far as that says where something stands', () => {
  const chain = Array.from({ length: 8 }, (_, n): GraphEntry => ({ kind: 'number', id: `n${n}`, title: '', state: 'draft', sources: [], about: [`number/n${n - 1}`] }))
  expect(namersOf(chain, ['number/n0'])).toEqual(Array.from({ length: FAR }, (_, n) => `number/n${n + 1}`))
  // in a circle
  expect(namersOf([{ ...chain[0]!, about: ['number/n1'] }, chain[1]!], ['number/n0'])).toEqual(['number/n1'])
  expect(namedIn({ from: 'object/a', to: 'object/b' })).toEqual(['object/a', 'object/b'])
})
