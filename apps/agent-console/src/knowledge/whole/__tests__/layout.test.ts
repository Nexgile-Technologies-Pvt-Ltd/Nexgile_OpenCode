/** Where the circles of the whole graph lie (KNW-5): none on another one, all inside of theirs, and the same every time. */
import { describe, expect, test } from 'bun:test'
import { boxOf, type Circle, type Line, packed, placesOf, placesOfKinds, type Spot } from '../layout.ts'
import { dice, kindOf, lineOf, thingOf } from './given.ts'

/** How far two circles are inside each other. Below zero: so much is between them. */
function overlapOf(all: readonly Spot[]): number {
  let most = -Infinity
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) most = Math.max(most, a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y))
  return most
}
const madeUp = (kinds: number, links: number, seed: number): { circles: Circle[]; lines: Line[] } => {
  const roll = dice(seed)
  const circles = Array.from({ length: kinds }, (_, i) => kindOf(`k${i}`, Math.ceil(10 ** (roll() * 4))))
  const one = (): string => `k${Math.floor(roll() * kinds)}`
  return { circles, lines: Array.from({ length: links }, (_, i) => lineOf(one(), `l${i}`, one(), Math.ceil(roll() * 5_000))) }
}

describe('the kinds', () => {
  test('stand apart from each other with room for a line, whatever joins them', () => {
    for (const [kinds, links] of [[2, 1], [5, 4], [9, 12], [12, 30], [40, 60], [40, 0]] as const) {
      const { circles, lines } = madeUp(kinds, links, kinds * 7 + links)
      const spots = placesOfKinds(circles, lines, 1.5)
      expect([kinds, spots.size]).toEqual([kinds, kinds])
      expect(overlapOf([...spots.values()])).toBeLessThan(-25)
    }
  })
  test('are as large as the number of their things says, and the smallest one still has room for its name', () => {
    const spots = placesOfKinds([kindOf('order', 1_840), kindOf('pump', 920), kindOf('person', 28), kindOf('country', 1)], [])
    const [order, pump, person, country] = ['order', 'pump', 'person', 'country'].map((place) => spots.get(place)!.r)
    expect(order!).toBe(100)
    // half as many things are half of the area
    expect((pump! / order!) ** 2).toBeCloseTo(0.5, 5)
    expect([person, country]).toEqual([50, 50])
  })
  test('lie where they lay before, and in the middle of the picture', () => {
    const { circles, lines } = madeUp(9, 12, 3)
    const spots = placesOfKinds(circles, lines, 1.25)
    expect([...placesOfKinds(circles, lines, 1.25)]).toEqual([...spots])
    const { left, top, right, bottom } = boxOf(spots.values())
    expect([left + right, top + bottom].map((sum) => Math.abs(sum) < 1e-6)).toEqual([true, true])
  })
  test('fill a wide place in its width and a narrow one in its height', () => {
    const { circles, lines } = madeUp(9, 12, 5)
    const shape = (wide: number): number => { const { left, top, right, bottom } = boxOf(placesOfKinds(circles, lines, wide).values()); return (right - left) / (bottom - top) }
    expect(shape(2.5)).toBeGreaterThan(1.3)
    expect(shape(0.5)).toBeLessThan(0.85)
  })
  test('of a chain leave no line that goes through another circle', () => {
    const circles = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => kindOf(id, 100))
    const lines = ['ab', 'bc', 'cd', 'de', 'ef'].map(([from, to]) => lineOf(from!, 'l', to!, 10))
    const spots = placesOfKinds(circles, lines)
    for (const { from, to } of lines) {
      const [a, b] = [spots.get(from)!, spots.get(to)!]
      for (const { place } of circles) {
        if (place === from || place === to) continue
        const c = spots.get(place)!
        const part = Math.min(1, Math.max(0, ((c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y)) / Math.hypot(b.x - a.x, b.y - a.y) ** 2))
        expect(Math.hypot(c.x - a.x - (b.x - a.x) * part, c.y - a.y - (b.y - a.y) * part)).toBeGreaterThan(c.r)
      }
    }
  })
  test('can be one alone or none, and a line to one that is not there does no harm', () => {
    expect(placesOfKinds([], []).size).toBe(0)
    expect(placesOfKinds([kindOf('pump', 3)], [lineOf('pump', 'l', 'gone')]).get('pump')).toEqual({ x: 0, y: 0, r: 100 })
  })
  test('of the largest map that a base can have are there in less than half a second', () => {
    const { circles, lines } = madeUp(40, 60, 11)
    const since = performance.now()
    placesOfKinds(circles, lines, 1.5)
    expect(performance.now() - since).toBeLessThan(500)
  })
})

describe('what is inside', () => {
  test('lies side by side in a circle, for one, a few and very many, of whatever size', () => {
    const roll = dice(9)
    for (const weights of [[1], [1, 1], [5, 1, 1, 1], Array.from({ length: 60 }, () => 1), Array.from({ length: 60 }, () => Math.ceil(roll() * 300)), Array.from({ length: 1_500 }, () => 1 + Math.floor(roll() * 9))]) {
      const spots = packed(weights)
      expect(spots).toHaveLength(weights.length)
      expect(Math.max(...spots.map(({ x, y, r }) => Math.hypot(x, y) + r))).toBeLessThanOrEqual(1)
      // a hair is nothing that anybody sees
      expect(overlapOf(spots)).toBeLessThan(0.2 * Math.max(...spots.map(({ r }) => r)))
    }
  })
  test('has the areas of its numbers, in the order in which it came', () => {
    const [small, large, middle] = packed([1, 9, 4])
    expect([large!.r / small!.r, middle!.r / small!.r].map((times) => Math.round(times * 100) / 100)).toEqual([3, 2])
    expect(packed([])).toEqual([])
  })
  test('is in the circle to which it belongs, to any depth, and nothing is there without its circle', () => {
    const kinds = new Map([['pump', { x: 300, y: -40, r: 80 }], ['order', { x: 0, y: 0, r: 100 }]])
    const circles = [
      kindOf('pump', 12, { isOpen: true }), { ...kindOf('pump', 9), place: 'pump.a4', inside: 'pump', what: 'around', isOpen: true } as Circle, thingOf('pump', '1'), thingOf('pump', '2', 'P-2', 400), thingOf('pump.a4', '5'), thingOf('pump.a4', '6'), kindOf('order', 3), thingOf('gone', '9'),
    ]
    const spots = placesOf(circles, kinds)
    expect([...spots.keys()].sort()).toEqual(['order', 'pump', 'pump.a4', 'pump.a4.t5', 'pump.a4.t6', 'pump.t1', 'pump.t2'])
    for (const { place, inside } of circles) {
      const [spot, outer] = [spots.get(place), inside === null ? undefined : spots.get(inside)]
      if (spot && outer) expect(Math.hypot(spot.x - outer.x, spot.y - outer.y) + spot.r).toBeLessThan(outer.r)
    }
    // a thing with four hundred facts does not make a dot of the one beside it
    expect(spots.get('pump.t2')!.r / spots.get('pump.t1')!.r).toBeCloseTo(3, 5)
  })
  test('is not reckoned again when only something else has changed', () => {
    const known = new Map<string, Spot[]>()
    const kinds = new Map([['pump', { x: 0, y: 0, r: 80 }]])
    const circles = [kindOf('pump', 2, { isOpen: true }), thingOf('pump', '1'), thingOf('pump', '2')]
    const before = placesOf(circles, kinds, known)
    const [own] = known.values()
    expect([...placesOf([...circles], new Map([['pump', { x: 50, y: 0, r: 80 }]]), known).values()].map(({ x }) => x)).toEqual([...before.values()].map(({ x }) => x + 50))
    expect([known.size, [...known.values()][0] === own]).toEqual([1, true])
  })
})
