/** Which parts of a recording are in the film, where each moment of it is, and how the browsers stand beside each other (CWK-5). */
import { describe, expect, test } from 'bun:test'
import { layoutOf, placeOf, type Box } from '../film/layout'
import { FilmClock, framesOf, withoutBlinking, type Shot } from '../film/timeline'

const shot = (at: number, look = String(at), view = 'a'): Shot => ({ at, look, view })

describe('the clock of a film', () => {
  test('where nothing changes for three seconds one is left; shorter waits stay as they were', () => {
    const clock = new FilmClock([0, 1_000, 4_000, 14_000, 14_500], 60_000)
    expect([0, 1_000, 4_000, 14_000, 14_500, 60_000].map((at) => clock.at(at))).toEqual([0, 1_000, 4_000, 5_000, 5_500, 6_500])
    expect(clock.length).toBe(6_500)
  })

  test('exactly three seconds stay, one more millisecond is cut', () => {
    expect(new FilmClock([0, 3_000], 3_000).length).toBe(3_000)
    expect(new FilmClock([0, 3_001], 3_001).length).toBe(1_000)
  })

  test('a moment within a wait that was cut lies as long before the next change as it did, never before the wait', () => {
    const clock = new FilmClock([0, 20_000, 21_000], 21_000)
    expect(clock.at(19_600)).toBe(600)
    expect(clock.at(5_000)).toBe(0)
    expect(clock.at(20_400)).toBe(1_400)
  })

  test('behind the last change the picture stands until the end, and nothing lies outside the film', () => {
    const clock = new FilmClock([0, 500], 30_000)
    expect(clock.length).toBe(1_500)
    expect(clock.at(700)).toBe(700)
    expect(clock.at(29_000)).toBe(1_500)
    expect(clock.at(99_000)).toBe(1_500)
    expect(clock.at(-50)).toBe(0)
  })

  test('a jump leads to the first change that something brought', () => {
    const clock = new FilmClock([0, 20_000, 21_000, 40_000], 41_000)
    expect(clock.jump(10_000, 20_900)).toBe(1_000)
    expect(clock.jump(20_500, 40_500)).toBe(2_000)
    // it brought none: what stood there meanwhile, not what came with the next thing
    expect(clock.jump(10_000, 12_000)).toBe(0)
    expect(clock.jump(21_100, 30_000)).toBe(clock.at(21_100))
    expect(clock.jump(40_500)).toBe(clock.at(40_500))
  })

  test('a film is never longer than three minutes, and keeps the order of its pictures', () => {
    const times = Array.from({ length: 400 }, (_, i) => i * 2_000)
    const clock = new FilmClock(times, 800_000)
    expect(clock.length).toBeLessThanOrEqual(180_000)
    expect(clock.length).toBeGreaterThan(179_000)
    const at = times.map((time) => clock.at(time))
    expect(at.every((value, i) => i === 0 || value > at[i - 1]!)).toBe(true)
  })

  test('short waits stay whole where the long ones have to give way', () => {
    const times = [0, ...Array.from({ length: 100 }, (_, i) => [i * 3_100 + 100, i * 3_100 + 3_100]).flat()]
    const clock = new FilmClock(times, times.at(-1)!)
    expect(clock.length).toBeLessThanOrEqual(180_000)
    expect(clock.at(100) - clock.at(0)).toBeCloseTo(100, 5)
  })

  test('a recording of one picture, and none at all', () => {
    expect(new FilmClock([0], 1_000).length).toBe(1_000)
    expect(new FilmClock([0], 90_000).length).toBe(1_000)
    expect(new FilmClock([], 5_000).length).toBe(0)
    expect(new FilmClock([], 5_000).at(3_000)).toBe(0)
  })
})

describe('the pictures of a film', () => {
  test('a cursor that blinks is no change: the page stands still', () => {
    const blinking = Array.from({ length: 20 }, (_, i) => shot(1_000 + i * 500, i % 2 ? 'with' : 'without'))
    const kept = withoutBlinking([shot(0, 'before'), ...blinking, shot(11_000, 'typed')])
    expect(kept.map(({ look }) => look)).toEqual(['before', 'without', 'with', 'without', 'typed'])
  })

  test('there and back once is kept, and each browser is looked at by itself', () => {
    expect(withoutBlinking([shot(0, 'list'), shot(1, 'menu'), shot(2, 'list')])).toHaveLength(3)
    const two = withoutBlinking([shot(0, 'x', 'a'), shot(1, 'x', 'b'), shot(2, 'x', 'a'), shot(3, 'y', 'b')])
    expect(two.map(({ at }) => at)).toEqual([0, 1, 3])
  })

  test('at most ten frames a second, each with the newest picture of every browser that changed', () => {
    const shots = [shot(0), shot(30), shot(60, 'phone', 'b'), shot(90), shot(140)]
    const frames = framesOf(shots, new FilmClock(shots.map(({ at }) => at), 200))
    expect(frames.map((frame) => frame.shots.map(({ at }) => at))).toEqual([[60, 90], [140]])
    expect(frames[0]!.at).toBe(90)
  })
})

describe('where the browsers stand', () => {
  const inside = (box: Box, size: { width: number; height: number }) => box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height
  const wide = { view: 'a', place: 'wide' as const, width: 1280, height: 800 }
  const phone = { view: 'a', place: 'narrow' as const, width: 370, height: 800 }

  test('a page is one of a phone by its width', () => {
    expect([320, 390, 599, 600, 768, 1280].map(placeOf)).toEqual(['narrow', 'narrow', 'narrow', 'wide', 'wide', 'wide'])
  })

  test('one browser in one size fills the film', () => {
    expect(layoutOf([wide])).toMatchObject({ width: 1280, height: 800, alone: { wide: { x: 0, y: 0, width: 1280, height: 800 } }, named: false })
    expect(layoutOf([phone])).toMatchObject({ width: 370, height: 800, alone: { narrow: { x: 0, y: 0 } } })
    // an encoder takes even sizes only
    expect(layoutOf([{ ...phone, width: 371, height: 799 }])).toMatchObject({ width: 372, height: 800 })
  })

  test('two sizes stand beside each other, as high as each other, without touching', () => {
    const { width, height, both, alone } = layoutOf([wide, phone])
    expect([width, height]).toEqual([1280, 720])
    expect(both!.wide.height).toBe(both!.narrow.height)
    expect(both!.wide.x + both!.wide.width).toBeLessThan(both!.narrow.x)
    for (const box of [both!.wide, both!.narrow, alone.wide!, alone.narrow!]) expect(inside(box, { width, height })).toBe(true)
    expect(both!.wide.width / both!.wide.height).toBeCloseTo(1.6, 1)
    expect(alone.wide!.width).toBeGreaterThan(both!.wide.width)
  })

  test('two browsers of one size have their names under their place', () => {
    const { named, alone, both, height } = layoutOf([wide, { ...wide, view: 'b' }])
    expect({ named, both }).toEqual({ named: true, both: undefined })
    expect(alone.wide!.y + alone.wide!.height).toBeLessThanOrEqual(height - 40)
  })

  test('no picture, no place', () => {
    expect(layoutOf([])).toMatchObject({ width: 1280, height: 720, alone: {} })
  })
})
