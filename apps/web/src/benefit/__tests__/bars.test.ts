/** CTL-11: where the bars of a chart stand. */
import { describe, expect, test } from 'bun:test'
import { barPath, barPlaces, namesShown, scaleOf } from '../bars'

describe('the scale', () => {
  test('goes from 0 to a round number that holds the largest value, in whole steps', () => {
    expect(scaleOf(0)).toEqual({ to: 1, ticks: [0, 1] })
    expect(scaleOf(1)).toEqual({ to: 1, ticks: [0, 1] })
    expect(scaleOf(3)).toEqual({ to: 3, ticks: [0, 1, 2, 3] })
    expect(scaleOf(64)).toEqual({ to: 80, ticks: [0, 20, 40, 60, 80] })
    expect(scaleOf(80)).toEqual({ to: 80, ticks: [0, 20, 40, 60, 80] })
    expect(scaleOf(81)).toEqual({ to: 100, ticks: [0, 50, 100] })
    expect(scaleOf(1_234_567).to).toBe(1_500_000)
  })
  test('for every value: whole steps, two to six lines, and never lower than the value', () => {
    for (let n = 1; n < 5_000; n += 7) {
      const { to, ticks } = scaleOf(n)
      expect(to).toBeGreaterThanOrEqual(n)
      expect(to).toBeLessThan(n * 2 + 2)
      expect(ticks.every(Number.isInteger)).toBe(true)
      expect(ticks.length).toBeGreaterThanOrEqual(2)
      expect(ticks.length).toBeLessThanOrEqual(6)
    }
  })
})

describe('the bars', () => {
  test.each([1, 2, 13, 53, 92, 366])('%s of them stand side by side in their room, none over another', (count) => {
    const places = barPlaces(count, 40, 500)
    expect(places).toHaveLength(count)
    expect(places[0]!.x).toBeGreaterThanOrEqual(40)
    expect(places.at(-1)!.x + places.at(-1)!.width).toBeLessThanOrEqual(540.001)
    for (let at = 1; at < count; at++) expect(places[at]!.x).toBeGreaterThan(places[at - 1]!.x + places[at - 1]!.width)
    expect(places.every(({ width }) => width > 0 && width <= 48)).toBe(true)
  })
  test('there is room between two of a usual number, and none is made for nothing', () => {
    const [a, b] = barPlaces(13, 0, 500)
    expect(b!.x - a!.x - a!.width).toBeGreaterThanOrEqual(2)
    expect(barPlaces(0, 0, 500)).toEqual([])
  })
  test('names stand under as many bars as have room, always under the last one', () => {
    expect([...namesShown(5, 60, 2)]).toEqual([0, 1, 2, 3, 4])
    expect([...namesShown(6, 12, 2)]).toEqual([1, 3, 5])
    expect([...namesShown(1, 1, 20)]).toEqual([0])
    for (const count of [1, 13, 92]) expect(namesShown(count, 5, 2).has(count - 1)).toBe(true)
  })
  test('only the upper end is round, and a low one is not rounder than it is high', () => {
    const place = { x: 10, width: 20 }
    expect(barPath(place, 50, 100, false)).toBe('M10 100V50H30V100Z')
    expect(barPath(place, 50, 100, true)).toBe('M10 100V54Q10 50 14 50H26Q30 50 30 54V100Z')
    expect(barPath(place, 99, 100, true)).toBe('M10 100V100Q10 99 11 99H29Q30 99 30 100V100Z')
    expect(barPath({ x: 0, width: 2 }, 50, 100, true)).toContain('Q0 50 1 50')
  })
})
