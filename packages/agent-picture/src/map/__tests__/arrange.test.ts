import { describe, expect, test } from 'bun:test'
import { arrange, BOX, CELL, type Join, type Place } from '../arrange.ts'

/** Made-up boxes: 25 of them belong to one area, most of those to one of a few that have many lines, and the areas hang together at one line each. */
function made(count: number, seed = 11): { keys: string[]; joins: Join[] } {
  let at = seed
  const next = (): number => (at = (at * 16807) % 2147483647) / 2147483647
  const keys = Array.from({ length: count }, (_, i) => `n${i}`)
  const joins = keys.slice(1).flatMap((key, i) => {
    const [own, area] = [i + 1, Math.floor((i + 1) / 25) * 25]
    const to = own === area ? Math.floor(next() * own) : area + Math.floor((own - area) * next() ** 1.6)
    return [{ from: key, to: keys[to]! }, ...(next() < 0.35 ? [{ from: key, to: keys[area + Math.floor(next() * (own - area))]! }] : [])]
  })
  return { keys, joins }
}
const star = (count: number) => ({ keys: ['a', ...Array.from({ length: count }, (_, i) => `b${i}`)], joins: Array.from({ length: count }, (_, i) => ({ from: 'a', to: `b${i}` })) })
const ring = (count: number) => ({ keys: Array.from({ length: count }, (_, i) => `r${i}`), joins: Array.from({ length: count }, (_, i) => ({ from: `r${i}`, to: `r${(i + 1) % count}` })) })
/** Two boxes that lie on each other, or so near that they touch. */
function onEachOther(places: ReadonlyMap<string, Place>): string[] {
  const all = [...places]
  return all.flatMap(([a, p], i) => all.slice(i + 1).flatMap(([b, q]) => (Math.abs(p.x - q.x) < BOX.width + 12 && Math.abs(p.y - q.y) < BOX.height + 12 ? [`${a} ${b}`] : [])))
}
const length = (places: ReadonlyMap<string, Place>, { from, to }: Join): number => Math.hypot(places.get(from)!.x - places.get(to)!.x, places.get(from)!.y - places.get(to)!.y)

describe('where the boxes stand', () => {
  test('every box has a place, and none lies on another one', () => {
    for (const { keys, joins } of [made(1), made(2), made(7), made(40), made(160), made(500), star(60), ring(30), { keys: ['a', 'b', 'c'], joins: [] }]) {
      const places = arrange(keys, joins)
      expect([...places.keys()].toSorted()).toEqual(keys.toSorted())
      expect(onEachOther(places)).toEqual([])
      for (const { x, y } of places.values()) expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true)
    }
    expect(arrange([], []).size).toBe(0)
  })
  test('the same boxes give the same picture, in whatever order they come', () => {
    const { keys, joins } = made(120)
    expect([...arrange(keys.toReversed(), joins)].toSorted()).toEqual([...arrange(keys, joins)].toSorted())
  })
  test('what belongs together stands near each other', () => {
    for (const { keys, joins } of [made(60), made(500), ring(30)]) {
      const places = arrange(keys, joins)
      const mean = joins.reduce((sum, join) => sum + length(places, join), 0) / joins.length
      expect(mean).toBeLessThan(CELL.width * 1.5)
    }
  })
  test('it has about the form of a page, not of a strip', () => {
    for (const { keys, joins } of [made(60), made(500), star(60), { keys: made(50).keys, joins: [] }]) {
      const all = [...arrange(keys, joins).values()]
      const [wide, high] = [Math.max(...all.map(({ x }) => x)) - Math.min(...all.map(({ x }) => x)) + CELL.width, Math.max(...all.map(({ y }) => y)) - Math.min(...all.map(({ y }) => y)) + CELL.height]
      expect(wide / high).toBeGreaterThan(0.6)
      expect(wide / high).toBeLessThan(4)
    }
  })
  test('a small map has no line over a box', () => {
    const chain = [['complaint', 'order'], ['complaint', 'product'], ['invoice', 'customer'], ['order', 'customer'], ['line', 'order'], ['line', 'product'], ['average', 'order'], ['days', 'complaint'], ['new', 'customer'], ['time', 'order'], ['overdue', 'invoice'], ['turnover', 'line']].map(([from, to]) => ({ from: from!, to: to! }))
    const places = arrange([...new Set(chain.flatMap(({ from, to }) => [from, to]))], chain)
    for (const { from, to } of chain) {
      const [a, b] = [places.get(from)!, places.get(to)!]
      for (const [key, { x, y }] of places) {
        if (key === from || key === to) continue
        // at no point of the line is the middle of another box so near that the line goes over it
        for (let part = 0; part <= 1; part += 0.01) expect(Math.abs(a.x + (b.x - a.x) * part - x) < BOX.width / 2 && Math.abs(a.y + (b.y - a.y) * part - y) < BOX.height / 2).toBe(false)
      }
    }
  })
  test('joins to boxes that are not there, to itself and twice change nothing that matters', () => {
    const places = arrange(['a', 'b', 'a'], [{ from: 'a', to: 'x' }, { from: 'a', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'a' }])
    expect([...places.keys()]).toEqual(['a', 'b'])
  })
  test('500 boxes are placed in the time that somebody waits for a page', () => {
    const { keys, joins } = made(500)
    const since = performance.now()
    arrange(keys, joins)
    expect(performance.now() - since).toBeLessThan(process.env.CI ? 6000 : 3000)
  })
})

describe('a picture that stays', () => {
  const { keys, joins } = made(80)
  test('what has a place keeps it, and what is new stands near what it belongs to', () => {
    const before = arrange(keys, joins)
    before.set('n7', { x: 131, y: -77 })
    const after = arrange([...keys, 'new', 'newer'], [...joins, { from: 'new', to: 'n12' }, { from: 'newer', to: 'new' }], { kept: before })
    for (const key of keys) expect(after.get(key)).toEqual(before.get(key)!)
    expect(onEachOther(new Map([...after].filter(([key]) => key !== 'n7')))).toEqual([])
    expect(length(after, { from: 'newer', to: 'new' })).toBeLessThan(CELL.width * 4)
  })
  test('a new box that nothing joins stands below the others', () => {
    const kept = arrange(keys, joins)
    expect(arrange([...keys, 'alone'], joins, { kept }).get('alone')!.y).toBeGreaterThan(Math.max(...[...kept.values()].map(({ y }) => y)))
  })
  test('what is taken out leaves its place, and comes back to a free one', () => {
    const kept = arrange(keys, joins)
    const without = arrange(keys.slice(1), joins, { kept })
    expect(without.has('n0')).toBe(false)
    expect(without.get('n1')).toEqual(kept.get('n1')!)
  })
  test('500 new boxes on a map of 500 lie on nothing', () => {
    const [half, all] = [made(500), made(1000)]
    const places = arrange(all.keys, all.joins, { kept: arrange(half.keys, half.joins) })
    expect(places.size).toBe(1000)
    expect(onEachOther(places)).toEqual([])
  })
})
