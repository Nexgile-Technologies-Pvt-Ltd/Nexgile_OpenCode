/** What the map shows (MAP-2): the open part, what is joined into a group, and that the picture and the list are the same. */
import { describe, expect, test } from 'bun:test'
import { BOXES_MAX, inOrder, marksOfLevel, shownMap, tiesOf, viewShowing, type ShownMap } from '../map-model'
import { arrow, box, CHECKOUT, many, mark, SHOP, system } from './a-system'

const CLOSED = { part: null, groups: [] }
const OPEN = { part: 'name:checkoutservice', groups: [] }
const names = (map: ShownMap) => inOrder(map).map((i) => (i.is === 'box' ? i.box.name : `${i.count} of ${i.key}`))
const arrows = (map: ShownMap) => map.arrows.map((a) => `${a.from}>${a.to}`.replaceAll('name:', '')).sort()

describe('the whole system', () => {
  test('has its parts from left to right and from top to bottom, and no piece', () => {
    const map = shownMap(SHOP, null, CLOSED)
    expect(names(map)).toEqual(['Customer', 'Web shop', 'Checkout service', 'Baskets and orders', 'Payment gateway', 'Card provider'])
    expect(map.part).toBeNull()
    expect(map.count).toBe(6)
    expect(arrows(map)).toEqual(['checkoutservice>basketsandorders', 'checkoutservice>cardprovider', 'checkoutservice>paymentgateway', 'customer>webshop', 'paymentgateway>cardprovider', 'webshop>checkoutservice'])
  })
  test('shows one box', () => {
    expect(names(shownMap(system([box('Only one')]), null, CLOSED))).toEqual(['Only one'])
    expect(names(shownMap(system([]), null, CLOSED))).toEqual([])
  })
  test('has the word of an arrow', () => {
    expect(shownMap(SHOP, null, CLOSED).arrows.find((a) => a.to === 'name:paymentgateway')?.word).toBe('takes the money')
  })
})

describe('an open part', () => {
  test('has its pieces inside, after it, and its arrows start at the piece they belong to', () => {
    const map = shownMap(SHOP, CHECKOUT, OPEN)
    expect(names(map)).toEqual(['Customer', 'Web shop', 'Checkout service', 'Basket merge', 'Price check', 'Clearing job', 'Orders', 'Baskets and orders', 'Payment gateway', 'Card provider'])
    // no piece takes the money, so that arrow stays at the part; the two to the store start at their pieces, and only there
    expect(arrows(map)).toEqual(['basketmerge>pricecheck', 'checkoutservice>paymentgateway', 'clearingjob>basketsandorders', 'customer>webshop', 'orders>basketsandorders', 'orders>cardprovider', 'paymentgateway>cardprovider', 'webshop>checkoutservice'])
  })
  test('is open at once, and has the arrows of the system until its own are read', () => {
    const map = shownMap(SHOP, null, OPEN)
    expect(names(map)).toHaveLength(10)
    expect(arrows(map)).toEqual(arrows(shownMap(SHOP, null, CLOSED)))
    // the level of another part is not taken for this one
    expect(arrows(shownMap(SHOP, { ...CHECKOUT, level: 'name:webshop' }, OPEN))).toEqual(arrows(map))
  })
  test('that is not there any more shows the whole system', () => {
    const map = shownMap(SHOP, null, { part: 'name:gone', groups: [] })
    expect(map.part).toBeNull()
    expect(names(map)).toHaveLength(6)
  })
  test('joins its pieces when there are more than a level shows', () => {
    const boxes = [box('Shop', { pieces: 30 }), ...Array.from({ length: 30 }, (_, i) => box(`Piece ${i}`, { kind: 'piece', level: 'piece', parent: 'name:shop', at: [0, 'middle', i] }))]
    const map = shownMap(system(boxes), null, { part: 'name:shop', groups: [] })
    const inside = map.items[0]!.is === 'box' ? map.items[0].inside! : []
    expect(inside).toHaveLength(BOXES_MAX)
    expect(inside.at(-1)).toMatchObject({ is: 'group', id: 'group:inside', count: 19, isOpen: false })
    const all = shownMap(system(boxes), null, { part: 'name:shop', groups: ['group:inside'] })
    expect(names(all)).toHaveLength(1 + 30 + 1)
  })
})

describe('what must not be touched', () => {
  const marked = { ...SHOP, marks: [mark(1, ['clearingjob']), mark(2, ['clearingjob', 'orders']), mark(3, ['webshop', 'orders']), mark(4, [])] }
  const signs = (map: ShownMap) => Object.fromEntries(inOrder(map).filter((i) => i.marks > 0).map((i) => [i.id.replace('name:', ''), i.marks]))
  test('is counted at each box; a closed part counts its pieces, one thing in two of them once', () => {
    expect(signs(shownMap(marked, null, CLOSED))).toEqual({ webshop: 1, checkoutservice: 3 })
    expect(signs(shownMap(marked, CHECKOUT, OPEN))).toEqual({ webshop: 1, clearingjob: 2, orders: 2 })
    expect(signs(shownMap(SHOP, CHECKOUT, OPEN))).toEqual({})
  })
  test('is counted at a group until its boxes are shown, and such a box is joined after the others', () => {
    const map = many(60, (i) => (i >= 50 ? { kind: 'service' } : {}))
    const last = { ...map, marks: Array.from({ length: 60 }, (_, i) => mark(i + 1, [`part${i + 1}`])) }
    expect(signs(shownMap(last, null, CLOSED))).toMatchObject({ 'group:service': 49 })
    const open = shownMap(last, null, { part: null, groups: ['group:service'] })
    expect(inOrder(open).find((i) => i.is === 'group')).toMatchObject({ marks: 0 })
    expect(signs(open)).toMatchObject({ part60: 1 })
    // the one with the fewest arrows, which would be the first to go
    const one = shownMap({ ...map, marks: [mark(1, ['part60'])] }, null, CLOSED)
    expect(names(shownMap(map, null, CLOSED))).not.toContain('Part 60')
    expect(names(one)).toContain('Part 60')
  })
  test('on a level: of the system all of it, of a part what is in it or in its pieces', () => {
    const numbers = (part: string | null) => marksOfLevel(marked, part).map((m) => m.number)
    expect(numbers(null)).toEqual([1, 2, 3, 4])
    expect(numbers('name:checkoutservice')).toEqual([1, 2, 3])
    expect(numbers('name:webshop')).toEqual([3])
    expect(numbers('name:customer')).toEqual([])
    expect(numbers('name:gone')).toEqual([])
  })
})

describe('more boxes than a level shows', () => {
  test('are joined, each kind into one box with a number, those with the fewest arrows first', () => {
    for (const count of [12, 13, 14, 60, 200]) {
      const map = shownMap(many(count), null, CLOSED)
      expect(map.items.length).toBeLessThanOrEqual(BOXES_MAX)
      const shown = map.items.reduce((sum, i) => sum + (i.is === 'group' ? i.count : 1), 0)
      expect(shown).toBe(count)
      expect(map.items.some((i) => i.is === 'group')).toBe(count > BOXES_MAX)
    }
    // the first parts have the most arrows
    expect(names(shownMap(many(60), null, CLOSED))).toContain('Part 1')
  })
  test('a group is never of one', () => {
    const map = shownMap(many(13), null, CLOSED)
    for (const item of map.items) if (item.is === 'group') expect(item.count).toBeGreaterThan(1)
  })
  test('that are all of other kinds are joined by kind', () => {
    const kinds = ['service', 'store', 'outside', 'person'] as const
    const map = shownMap(many(60, (i) => ({ kind: kinds[i % 4]! })), null, CLOSED)
    expect(map.items.length).toBeLessThanOrEqual(BOXES_MAX)
    expect(map.items.filter((i) => i.is === 'group').map((i) => i.id).sort()).toEqual(['group:outside', 'group:person', 'group:service', 'group:store'])
  })
  test('what several parts share is joined before anything that runs', () => {
    const shared = (pieces: number, all: number) => names(shownMap(many(all, (i) => (i < pieces ? { kind: 'piece' as const } : {})), null, CLOSED))
    // two of 13: all that runs is there without a press, also when the shared ones have the most arrows
    expect(shared(2, 13).toSorted()).toEqual(['2 of piece', ...Array.from({ length: 11 }, (_, i) => `Part ${i + 3}`)].toSorted())
    // four of 14: no more of them than there has to be
    expect(shared(4, 14).filter((n) => n.includes(' of '))).toEqual(['3 of piece'])
    // when they are not enough the others follow, and one alone keeps its name
    expect(shared(2, 16).filter((n) => n.includes(' of ')).toSorted()).toEqual(['2 of piece', '4 of service'])
    expect(shared(1, 13).filter((n) => n.includes(' of '))).toEqual(['2 of service'])
  })
  test('one that differs from the code, and the open part, stand alone', () => {
    const last = (i: number) => (i === 59 ? { state: 'differs' as const, differences: 2 } : i === 58 ? { pieces: 1 } : {})
    const map = shownMap(many(60, last), null, { part: 'name:part59', groups: [] })
    expect(names(map)).toEqual(expect.arrayContaining(['Part 59', 'Part 60']))
  })
  test('the arrows of a joined box go to its group, once, and without the words of one of them', () => {
    const map = many(20)
    map.arrows.push({ from: 'name:part1', to: 'name:part20', word: 'reads' }, { from: 'name:part1', to: 'name:part19', word: 'writes' })
    const shown = shownMap(map, null, CLOSED)
    const toGroup = shown.arrows.filter((a) => a.from === 'name:part1' && a.to === 'group:service')
    expect(toGroup).toEqual([{ from: 'name:part1', to: 'group:service', word: null }])
    // no arrow of a box to its own group, and none to something that is not in the picture
    const ids = new Set(inOrder(shown).map((i) => i.id))
    for (const a of shown.arrows) {
      expect(a.from).not.toBe(a.to)
      expect(ids.has(a.from) && ids.has(a.to)).toBe(true)
    }
  })
  test('an open group shows them all, and stays to be closed', () => {
    const map = shownMap(many(60), null, { part: null, groups: ['group:service'] })
    expect(map.items.filter((i) => i.is === 'box')).toHaveLength(60)
    expect(map.items.filter((i) => i.is === 'group')).toMatchObject([{ isOpen: true }])
  })
})

describe('what has to be open to show a box', () => {
  test('nothing for a part, its part for a piece, and the group of one that is joined', () => {
    expect(viewShowing(SHOP, CLOSED, 'name:webshop')).toEqual(CLOSED)
    expect(viewShowing(SHOP, CLOSED, 'name:orders')).toEqual(OPEN)
    const last = shownMap(many(60), null, CLOSED)
    const hidden = many(60).boxes.find((b) => !inOrder(last).some((i) => i.id === b.id))!
    expect(viewShowing(many(60), CLOSED, hidden.id)).toEqual({ part: null, groups: ['group:service'] })
    expect(viewShowing(SHOP, OPEN, 'name:gone')).toEqual(OPEN)
  })
})

test('the arrows of a box, with what is at their other end', () => {
  const ties = tiesOf(shownMap(SHOP, CHECKOUT, OPEN), 'name:orders')
  expect(ties.to.map((t) => t.item.id)).toEqual(['name:basketsandorders', 'name:cardprovider'])
  expect(ties.from).toEqual([])
  const two = shownMap(system([box('A'), box('B')], [arrow('a', 'b', 'mail')]), null, CLOSED)
  expect(tiesOf(two, 'name:b')).toMatchObject({ to: [], from: [{ item: { id: 'name:a' }, word: 'mail' }] })
})
