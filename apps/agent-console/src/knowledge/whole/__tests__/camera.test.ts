/** From where somebody looks at the whole graph (KNW-5): what they see, what opens when they come closer, and where the arrow keys lead. */
import { describe, expect, test } from 'bun:test'
import { type Camera, circleAt, closer, inPicture, nextIn, onScreen, onWay, openNow, opensAt, seesAll, seesAt, seesEach, seesInto } from '../camera.ts'
import { boxOf, type Spot } from '../layout.ts'

const SIZE = { width: 720, height: 560 }
const PHONE = { width: 300, height: 460 }
const spot = (x: number, y: number, r = 50): Spot => ({ x, y, r })
const placed = (place: string, at: Spot, isOpen = false, opens = true) => ({ place, spot: at, opens, isOpen })
/** Whether a circle is on the screen with all of it. */
const isSeen = (camera: Camera, size: typeof SIZE, at: Spot): boolean => {
  const { x, y } = onScreen(camera, size, at)
  const r = at.r * camera.zoom
  return x - r >= 0 && y - r >= 0 && x + r <= size.width && y + r <= size.height
}

describe('from one place to another one', () => {
  test('a point of the screen is the same point of the picture both ways', () => {
    const camera = { x: 40, y: -8, zoom: 2.5 }
    const point = onScreen(camera, SIZE, spot(100, 30))
    expect(inPicture(camera, SIZE, point)).toEqual({ x: 100, y: 30 })
  })
  test('everything is seen at first, above the buttons, and two circles alone do not fill the screen', () => {
    const spots = [spot(-400, -200, 100), spot(500, 90), spot(0, 300, 60)]
    for (const size of [SIZE, PHONE]) {
      const camera = seesAll(boxOf(spots), size)
      for (const one of spots) expect(isSeen(camera, size, one)).toBe(true)
      expect(Math.max(...spots.map((one) => onScreen(camera, size, one).y + one.r * camera.zoom))).toBeLessThanOrEqual(size.height - 60 + 1e-6)
    }
    expect(seesAll(boxOf([spot(0, 0)]), SIZE).zoom).toBe(1.25)
    expect(seesAll(boxOf([]), SIZE).zoom).toBeGreaterThan(0)
  })
  test('whoever goes into a circle opens it, on a phone too, and one thing is seen with what lies around it', () => {
    for (const size of [SIZE, PHONE]) {
      const circle = placed('pump', spot(90, 90, 3))
      expect(openNow([circle], seesInto(circle.spot, size), size)).toEqual(['pump'])
      expect(circle.spot.r * seesAt(circle.spot, size).zoom).toBeLessThanOrEqual(34)
    }
  })
  test('of a way all things are seen, and none fills the screen', () => {
    const way = [spot(-300, 0, 2), spot(10, 80, 4), spot(260, -90, 2)]
    const camera = seesEach(way, SIZE)
    for (const one of way) expect(isSeen(camera, SIZE, one)).toBe(true)
    expect(seesEach([way[0]!], SIZE)).toEqual(seesAt(way[0]!, SIZE))
    expect(Math.max(...[spot(0, 0, 1), spot(3, 0, 1)].map(({ r }) => r * seesEach([spot(0, 0, 1), spot(3, 0, 1)], SIZE).zoom))).toBeLessThanOrEqual(34)
  })
  test('what is under the mouse stays under it, and nobody comes nearer or farther than there is something to see', () => {
    const camera = { x: 10, y: 20, zoom: 1 }
    const mouse = { x: 600, y: 100 }
    const limits = { least: 0.5, most: 4 }
    const nearer = closer(camera, SIZE, 1.5, mouse, limits)
    expect(nearer.zoom).toBe(1.5)
    const [before, after] = [inPicture(camera, SIZE, mouse), inPicture(nearer, SIZE, mouse)]
    expect([after.x, after.y].map((one) => Math.round(one * 1e6) / 1e6)).toEqual([before.x, before.y])
    expect([closer(camera, SIZE, 100, mouse, limits).zoom, closer(camera, SIZE, 0.01, mouse, limits).zoom]).toEqual([4, 0.5])
    // whoever is nearer already, because a smaller circle was there before, is not thrown back
    expect(closer({ ...camera, zoom: 9 }, SIZE, 1.5, mouse, limits).zoom).toBe(9)
  })
  test('a flight begins where one is, ends where one wants to be, and comes closer evenly', () => {
    const [from, to] = [{ x: 0, y: 0, zoom: 1 }, { x: 100, y: 50, zoom: 16 }]
    expect(onWay(from, to, 0)).toEqual(from)
    expect(onWay(from, to, 1)).toBe(to)
    expect(onWay(from, to, 0.5).zoom).toBeCloseTo(4, 9)
    const steps = Array.from({ length: 11 }, (_, i) => onWay(from, to, i / 10))
    expect(steps.every(({ x, zoom }, i) => i === 0 || (x > steps[i - 1]!.x && zoom > steps[i - 1]!.zoom))).toBe(true)
    expect(onWay(from, { ...to, zoom: 1 }, 0.5)).toEqual({ x: 50, y: 25, zoom: 1 })
  })
})

describe('what is open', () => {
  const from = opensAt(SIZE)
  const at = (zoom: number, x = 0): Camera => ({ x, y: 0, zoom })
  test('is what is large enough, and it stays open until it is much smaller', () => {
    const [closed, open] = [placed('pump', spot(0, 0, 100)), placed('pump', spot(0, 0, 100), true)]
    expect([openNow([closed], at(from / 100 + 0.01), SIZE), openNow([closed], at(from / 100 - 0.01), SIZE)]).toEqual([['pump'], []])
    expect([openNow([open], at((from / 100) * 0.6), SIZE), openNow([open], at((from / 100) * 0.5), SIZE)]).toEqual([['pump'], []])
    // whoever goes back to everything sees what they saw at first
    expect([openNow([open], at((from / 100) * 0.6), SIZE, true), openNow([open], at(from / 100 + 0.01), SIZE, true)]).toEqual([[], ['pump']])
  })
  test('is not what nobody sees, nor a thing', () => {
    const far = placed('order', spot(2_000, 0, 100))
    expect(openNow([far, placed('pump.t1', spot(0, 0, 100), false, false)], at(2), SIZE)).toEqual([])
    // one that is open already may be a little beside the picture
    expect(openNow([placed('order', spot(400, 0, 100), true), placed('site', spot(-400, 0, 100))], at(2), SIZE)).toEqual(['order'])
  })
  test('is never more than the Runtime opens at once, and the largest ones come first', () => {
    const many = Array.from({ length: 90 }, (_, i) => placed(`k${i}`, spot(0, 0, 200 + i)))
    const open = openNow(many, at(1), SIZE)
    expect([open.length, open[0], open.at(-1)]).toEqual([60, 'k89', 'k30'])
  })
})

test('the innermost circle is meant, and a finger may press a little beside a small one', () => {
  const circles = [placed('pump', spot(0, 0, 100), true), placed('pump.t1', spot(10, 0, 5), false, false), placed('order', spot(300, 0))]
  const at = (x: number, slack = 0) => circleAt(circles, { x, y: 0 }, slack)?.place ?? null
  expect([at(10), at(18), at(18, 4), at(-60), at(300), at(120), at(105, 20)]).toEqual(['pump.t1', 'pump', 'pump.t1', 'pump', 'order', null, null])
})

test('an arrow key goes to the next circle in its direction, and stays where there is none', () => {
  const others = [{ place: 'right', spot: spot(100, 10) }, { place: 'far', spot: spot(300, 0) }, { place: 'up', spot: spot(5, -90) }, { place: 'aside', spot: spot(40, 95) }]
  const from = { x: 0, y: 0 }
  expect((['right', 'up', 'down', 'left'] as const).map((direction) => nextIn(direction, from, others))).toEqual(['right', 'up', 'aside', null])
  expect(nextIn('right', from, [])).toBeNull()
})
