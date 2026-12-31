/** What is drawn of the whole graph (KNW-5): names, colours, lines beside each other, and where one is. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../../i18n/all.ts'
import { type Circle, type Line, placesOf, placesOfKinds } from '../layout.ts'
import { HUES, isSame, linesAt, sceneOf, titleOf, wayInto } from '../scene.ts'
import { aboutOf } from '../words.ts'
import { kindOf, lineOf, MAP, thingOf } from './given.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const sceneFor = (circles: Circle[], lines: Line[] = [], texts = en) => sceneOf(texts, MAP, { circles, lines }, placesOf(circles, placesOfKinds(circles.filter(({ inside }) => inside === null), lines)))
const groupOf = (what: Circle['what'], more: Partial<Circle>): Circle => ({ ...kindOf('supplier', 40), place: 'supplier.g1', inside: 'supplier', what, ...more })

describe('a circle', () => {
  test('is named by what is in it', () => {
    const northwind = { id: '7', name: 'Northwind lamps' }
    const names = (first: string, last: string) => groupOf('names', { names: [first, last] })
    const all = [kindOf('pump', 412), thingOf('pump', '4', 'P-104'), groupOf('around', { thing: northwind } as Partial<Circle>), names('Aalen', 'Bergmann'), names('Order 8817', 'Order 8817'), names('A very long name of a supplier', 'Berg'), groupOf('rest', {})]
    expect(all.map((circle) => titleOf(en, MAP, circle))).toEqual(['Pump', 'P-104', 'Around Northwind lamps', 'Aalen – Bergmann', 'Order 8817', 'A very long n… – Berg', 'The others'])
    expect(titleOf(de, MAP, all[2]!)).toBe('Um Northwind lamps')
  })
  test('shows letters that cannot be seen, and a kind that nobody has any more by its number', () => {
    expect(titleOf(en, MAP, thingOf('pump', '4', 'P\u202e104'))).not.toContain('\u202e')
    expect(titleOf(en, MAP, kindOf('gone', 1))).toBe('gone')
  })
  test('has the colour of its kind, the same one with a filter too, and from the seventh kind on all share one', () => {
    const all = sceneFor(MAP.kinds.map(({ id }) => kindOf(id, 5)))
    expect(all.circles.map(({ hue }) => hue)).toEqual([0, 1, 2, 3, 4, 5, null, null])
    expect(HUES).toBe(6)
    expect(sceneFor([kindOf('supplier', 5)]).circles[0]!.hue).toBe(2)
    expect(sceneFor([kindOf('supplier', 5, { isOpen: true }), { ...thingOf('supplier', '1') }]).circles.map(({ hue, depth }) => [hue, depth])).toEqual([[2, 0], [2, 1]])
  })
  test('says how much is in it as somebody reads it out', () => {
    const [english, german] = [en, de].map((texts) => sceneFor([kindOf('order', 1_840, { facts: 10_678 })], [], texts))
    expect([english!.circles[0]!.number, german!.circles[0]!.number]).toEqual(['1,840', '1.840'])
    expect(aboutOf(en, MAP, english!.circles[0]!)).toEqual(['Order', '1,840 things', '10,678 facts'])
    expect(aboutOf(en, MAP, sceneFor([kindOf('pump', 1, { isOpen: true }), thingOf('pump', '1')]).circles[1]!)).toEqual(['P-1', 'Pump', '1 fact'])
  })
})

describe('a line', () => {
  const kinds = [kindOf('order', 9), kindOf('pump', 5), kindOf('supplier', 3)]
  test('lies beside the others between the same two circles, whichever way they go', () => {
    const { lines } = sceneFor(kinds, [lineOf('order', 'waits', 'pump', 9), lineOf('order', 'asks', 'pump', 8), lineOf('pump', 'back', 'order', 7), lineOf('supplier', 'delivers', 'pump', 6)])
    // seen from the same end, no two of them have the same place
    const between = lines.filter(({ link }) => link !== 'delivers').map(({ from, bend }) => (from === 'order' ? bend : -bend))
    expect(between.sort()).toEqual([-1, 0, 1])
    expect(lines.find(({ link }) => link === 'delivers')!.bend).toBeCloseTo(0, 9)
  })
  test('gets its words before the weaker ones, and none stands there without both of its ends', () => {
    const { lines } = sceneFor(kinds, [lineOf('supplier', 'delivers', 'pump', 6), lineOf('order', 'waits', 'pump', 1_102), lineOf('order', 'waits', 'gone', 5)])
    expect(lines.map(({ words, number }) => `${words} ${number}`)).toEqual(['waits for 1,102', 'delivers 6'])
  })
  test('back to its own circle lies where no other line is', () => {
    const { lines, byPlace } = sceneFor(kinds, [lineOf('pump', 'replaces', 'pump', 4), lineOf('order', 'waits', 'pump', 9)])
    const own = lines.find(({ link }) => link === 'replaces')!
    const [pump, order] = [byPlace.get('pump')!.spot, byPlace.get('order')!.spot]
    const other = Math.atan2(order.y - pump.y, order.x - pump.x)
    expect(Math.cos(own.round - other)).toBeCloseTo(-1, 6)
  })
  test('says from what to what', () => {
    const scene = sceneFor(kinds, [lineOf('order', 'waits', 'pump', 1_102)])
    expect(aboutOf(en, MAP, scene.lines[0]!, scene)).toEqual(['Order waits for Pump', '1,102 facts'])
    expect([linesAt(scene, 'pump').length, linesAt(scene, 'supplier').length]).toEqual([1, 0])
  })
})

test('the way into a circle names each one around it', () => {
  const scene = sceneFor([kindOf('supplier', 40, { isOpen: true }), groupOf('around', { thing: { id: '7', name: 'Northwind lamps' }, isOpen: true } as Partial<Circle>), thingOf('supplier.g1', '7')])
  expect(wayInto(scene, 'supplier.g1.t7').map(({ place }) => place)).toEqual(['supplier', 'supplier.g1', 'supplier.g1.t7'])
  expect([wayInto(scene, null), wayInto(scene, 'gone')]).toEqual([[], []])
})

test('two marks are the same when they are at the same circle or line', () => {
  const circle = { is: 'circle', place: 'pump' } as const
  expect([isSame(circle, { ...circle }), isSame(circle, { is: 'circle', place: 'order' }), isSame(circle, { is: 'line', key: 'pump' }), isSame(null, circle), isSame(null, null), isSame({ is: 'line', key: 'a' }, { is: 'line', key: 'a' })]).toEqual([true, false, false, false, true, true])
})
