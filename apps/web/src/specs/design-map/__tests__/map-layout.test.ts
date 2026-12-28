/** Where the boxes, the arrows and their words stand on the map of a system (MAP-2): for 5, 12, 60 and 200 parts, with one open. */
import { describe, expect, test } from 'bun:test'
import type { DesignMapPlace } from '@nexgile/platform-client'
import { crosses, headOf, layoutMap, overlaps, pathOf, sampled, WIDEST, type LayoutArrow, type LayoutItem, type MapLayout, type Point } from '../map-layout'

type Kind = 'person' | 'runs' | 'below'
const BAND = { person: 'top', runs: 'middle', below: 'bottom' } as const

/** A made-up system of `count` boxes, with arrows and words as real ones have them; one box is open and has pieces. */
function system(count: number, seed: number): { items: LayoutItem[]; arrows: LayoutArrow[] } {
  let state = seed
  const random = (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return (state >> 8) % below
  }
  const columns = Math.max(2, Math.min(9, Math.round(Math.sqrt(count) / 1.4) + random(2)))
  const rows = new Map<string, number>()
  const items = Array.from({ length: count }, (_, i): LayoutItem & { kind: Kind } => {
    const kind: Kind = i === 0 ? 'runs' : (['person', 'runs', 'runs', 'runs', 'below', 'below'] as const)[random(6)]!
    const column = i === 0 ? 0 : random(columns)
    const key = `${column} ${kind}`
    const row = rows.get(key) ?? 0
    rows.set(key, row + 1)
    const isOpen = i === 1
    const pieces = isOpen ? 1 + random(5) : 0
    return {
      id: `b${i}`,
      kind,
      place: { column, band: BAND[kind], row } satisfies DesignMapPlace,
      width: isOpen ? 300 : 180,
      height: isOpen ? 64 + pieces * 76 : 58 + random(3) * 18,
      ...(isOpen ? { inside: Array.from({ length: pieces }, (_, p) => ({ id: `p${p}`, x: 16, y: 60 + p * 76, width: 268, height: 62 })) } : {}),
    }
  })
  const arrows: LayoutArrow[] = []
  const know = new Set<string>()
  const add = (from: string, to: string) => {
    if (from === to || know.has(`${from} ${to}`)) return
    know.add(`${from} ${to}`)
    arrows.push({ from, to, words: random(3) === 0 ? null : { width: 40 + random(90), height: 16 } })
  }
  for (let i = 1; i < count; i++) {
    add(`b${random(i)}`, `b${i}`)
    if (random(3) === 0) add(`b${i}`, `b${random(count)}`)
  }
  for (const p of items[1]?.inside ?? []) if (random(2) === 0) add(p.id, `b${random(count)}`)
  return { items, arrows }
}

const holderOf = (items: readonly LayoutItem[]) => new Map(items.flatMap((i) => [[i.id, i.id] as const, ...(i.inside ?? []).map((p) => [p.id, i.id] as const)]))
const boxesOnEachOther = ({ boxes }: MapLayout): string[] => boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b) => (overlaps(a, b) ? [`${a.id} and ${b.id}`] : [])))
const pieces = (points: readonly Point[]) => points.slice(1).map((p, i) => [points[i]!, p] as const)
/** Arrows that touch a box which is none of their two ends. */
function throughBoxes(layout: MapLayout, items: readonly LayoutItem[]): string[] {
  const holder = holderOf(items)
  return layout.arrows.flatMap((a) => {
    const line = pieces(sampled(a.points))
    return layout.boxes.flatMap((b) => (b.id !== holder.get(a.from) && b.id !== holder.get(a.to) && line.some(([p, q]) => crosses(p, q, b)) ? [`${a.from} to ${a.to} through ${b.id}`] : []))
  })
}
/** Words that cover a box, other words or an arrow, or stand outside the picture. */
function coveredWords(layout: MapLayout): string[] {
  const words = layout.arrows.flatMap((a) => (a.words ? [{ of: `${a.from} to ${a.to}`, at: a.words }] : []))
  return words.flatMap(({ of, at }, i) => [
    ...layout.boxes.flatMap((b) => (overlaps(at, b) ? [`${of} on ${b.id}`] : [])),
    ...words.slice(i + 1).flatMap((w) => (overlaps(at, w.at) ? [`${of} on the words of ${w.of}`] : [])),
    ...layout.arrows.flatMap((a) => (pieces(sampled(a.points)).some(([p, q]) => crosses(p, q, at)) ? [`${of} on ${a.from} to ${a.to}`] : [])),
    ...(at.x < 0 || at.y < 0 || at.x + at.width > layout.width || at.y + at.height > layout.height ? [`${of} outside`] : []),
  ])
}

const item = (id: string, column: number, band: DesignMapPlace['band'] = 'middle', row = 0, height = 80): LayoutItem => ({ id, place: { column, band, row }, width: 180, height })
const arrow = (from: string, to: string, width = 0): LayoutArrow => ({ from, to, words: width > 0 ? { width, height: 16 } : null })
const at = (layout: MapLayout, id: string) => layout.boxes.find((b) => b.id === id)!
const line = (layout: MapLayout, from: string, to: string) => layout.arrows.find((a) => a.from === from && a.to === to)!

describe('the map of a system', () => {
  for (const count of [5, 12, 60, 200])
    test(`${count} parts: no box, no words and no arrow covers another one`, () => {
      let [words, shown, ms] = [0, 0, 0]
      for (let seed = 1; seed <= 25; seed++) {
        const { items, arrows } = system(count, seed)
        const t0 = performance.now()
        const layout = layoutMap(items, arrows)
        ms = Math.max(ms, performance.now() - t0)
        expect({ seed, boxes: boxesOnEachOther(layout), through: throughBoxes(layout, items), words: coveredWords(layout) }).toEqual({ seed, boxes: [], through: [], words: [] })
        expect(layout.boxes).toHaveLength(count)
        const holder = holderOf(items)
        expect(layout.arrows).toHaveLength(arrows.filter((a) => holder.get(a.from) !== holder.get(a.to)).length)
        for (const b of [...layout.boxes, ...layout.inside]) expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= layout.width && b.y + b.height <= layout.height).toBe(true)
        for (const a of layout.arrows) for (const [x, y] of a.points) expect({ seed, a: `${a.from} ${a.to}`, isIn: x >= 0 && y >= 0 && x <= layout.width && y <= layout.height }).toEqual({ seed, a: `${a.from} ${a.to}`, isIn: true })
        words += layout.arrows.filter((a) => arrows.some((b) => b.words && b.from === a.from && b.to === a.to)).length
        shown += layout.arrows.filter((a) => a.words).length
      }
      console.log(`${count} parts: words of ${shown} of ${words} arrows shown, slowest ${ms.toFixed(0)} ms`)
      // what a level shows has nearly all of its words in the picture; the box and the list say the others
      if (count <= 12) expect(shown / words).toBeGreaterThan(0.85)
    }, 60_000)

  test('what runs stands on one line, people above it and stores below', () => {
    const layout = layoutMap([item('customer', 0, 'top'), item('shop', 0), item('checkout', 1, 'middle', 0, 380), item('payment', 2), item('store', 1, 'bottom'), item('cards', 2, 'bottom')], [arrow('customer', 'shop'), arrow('shop', 'checkout'), arrow('checkout', 'payment'), arrow('checkout', 'store'), arrow('checkout', 'cards'), arrow('payment', 'cards')])
    const middle = (id: string) => at(layout, id).y + at(layout, id).height / 2
    expect(middle('shop')).toBe(middle('checkout'))
    expect(middle('payment')).toBe(middle('checkout'))
    expect(at(layout, 'customer').y + 80).toBeLessThan(at(layout, 'shop').y)
    expect(at(layout, 'store').y).toBeGreaterThan(at(layout, 'checkout').y + 380)
    // between two on one height a line is straight, and so it is between two that stand under each other
    for (const [from, to] of [['shop', 'checkout'], ['checkout', 'payment'], ['customer', 'shop'], ['payment', 'cards'], ['checkout', 'store']] as const) expect({ from, to, points: line(layout, from, to).points.length }).toEqual({ from, to, points: 2 })
    expect(line(layout, 'customer', 'shop').points.map(([x]) => x)).toEqual([at(layout, 'shop').x + 90, at(layout, 'shop').x + 90])
  })
  test('an arrow ends at the edge of its box, with its head to it', () => {
    const layout = layoutMap([item('a', 0), item('b', 1)], [arrow('a', 'b', 60)])
    const [[ax, ay], [bx, by]] = line(layout, 'a', 'b').points as [Point, Point]
    expect([ax, ay]).toEqual([at(layout, 'a').x + 180, at(layout, 'a').y + 40])
    expect([bx, by]).toEqual([at(layout, 'b').x, ay])
    expect(line(layout, 'a', 'b').words).not.toBeNull()
    // the point of the head is the end of the line, and its two other corners lie before it
    const corners = [...headOf([[0, 0], [100, 0]]).matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
    expect(corners).toContainEqual([100, 0])
    expect(Math.max(...corners.filter(([, y]) => y !== 0).map(([x]) => x!))).toBeLessThan(100)
  })
  test('two that use each other have two arrows', () => {
    const layout = layoutMap([item('a', 0), item('b', 1)], [arrow('a', 'b'), arrow('b', 'a')])
    expect(layout.arrows).toHaveLength(2)
    expect(line(layout, 'a', 'b').points[0]![1]).not.toBe(line(layout, 'b', 'a').points.at(-1)![1])
  })
  test('one box, none, and boxes without an arrow', () => {
    expect(layoutMap([], [])).toMatchObject({ boxes: [], arrows: [] })
    const one = layoutMap([item('a', 0)], [])
    expect(one.boxes).toMatchObject([{ id: 'a', x: 24, y: 24, width: 180, height: 80 }])
    expect(boxesOnEachOther(layoutMap(Array.from({ length: 40 }, (_, i) => item(`b${i}`, 0, 'middle', i)), []))).toEqual([])
  })
  test('is not made of one long column', () => {
    const layout = layoutMap(Array.from({ length: 60 }, (_, i) => item(`b${i}`, 0, 'middle', i)), [])
    expect(layout.height / layout.width).toBeLessThan(WIDEST)
    expect(layout.width / layout.height).toBeLessThanOrEqual(WIDEST + 0.3)
  })
  test('a line is a path that a browser can draw', () => {
    expect(pathOf([[0, 0], [100, 0]])).toMatch(/^M ?0[ ,]0 ?[LH]/)
    expect(pathOf([[0, 0], [50, 40], [100, 40]])).not.toContain('NaN')
  })
})
