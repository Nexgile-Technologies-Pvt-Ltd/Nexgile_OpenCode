/** The boxes of the map with their words (MAP-2): what is written on them, how large they are, and the way from one to the next. */
import { describe, expect, test } from 'bun:test'
import { box, CHECKOUT, mark, SHOP, system } from './a-system'
import { overlaps, type Rect } from '../map-layout'
import { shownMap, type ShownItem } from '../map-model'
import { CALLED, LINE, LINE_HEIGHT, NAME, nextBox, outlineOf, padOf, sceneOfMap, MARK, STATE, type BoxWords, type Scene } from '../map-scene'
import { estimate, isRightToLeft, linesOf } from '../map-text'

const signOf = (item: ShownItem) => (item.marks === 0 ? null : item.marks === 1 ? 'Do not touch' : `Do not touch: ${item.marks} things`)
const wordsOf = (item: ShownItem): BoxWords => (item.is === 'group' ? { name: `${item.count} more`, called: null, line: null, state: null, mark: signOf(item) } : { mark: signOf(item), name: item.box.name, called: item.box.component, line: item.box.line, state: item.box.state === 'differs' ? { is: 'differs', words: '1 difference' } : item.box.state === 'matches' ? { is: 'matches', words: 'Matches the code' } : null })
const sceneOf = (map = SHOP, part: string | null = null) => sceneOfMap(shownMap(map, part ? CHECKOUT : null, { part, groups: [] }), wordsOf, estimate)
const boxOf = (scene: Scene, id: string) => scene.boxes.find((b) => b.id === `name:${id}`)!
const holds = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height

describe('the words of a box', () => {
  test('are never cut: a name of 60 characters, one long word, a line of 160, Arabic', () => {
    const names = ['The service that takes care of the baskets of all customers', 'Rechtsschutzversicherungsgesellschaftenverwaltungsdatenbank', 'خدمة سلة التسوق وحساب الأسعار والطلبات لجميع العملاء']
    const line = 'It joins the baskets of a customer at sign-in, compares each price with that of today, and makes the order once, also when the network goes away in between them.'
    const scene = sceneOf(system(names.map((name, i) => box(name, { line, at: [i, 'middle'] }))))
    expect(scene.boxes).toHaveLength(3)
    for (const [i, b] of scene.boxes.entries()) {
      expect(b.name.join('').replaceAll(' ', '')).toBe(names[i]!.replaceAll(' ', ''))
      expect(b.line.join(' ')).toBe(line)
      const room = b.width - 2 * padOf(b.shape)
      for (const text of b.name) expect(estimate(text, NAME)).toBeLessThanOrEqual(room)
      for (const text of b.line) expect(estimate(text, LINE)).toBeLessThanOrEqual(room)
    }
    expect(scene.boxes.map((b) => b.isRightToLeft)).toEqual([false, false, true])
  })
  test('a box without a line is lower, and never empty', () => {
    const scene = sceneOf(system([box('With', { line: 'Something' }), box('Without', { at: [1, 'middle'] })]))
    const [tall, low] = [boxOf(scene, 'with'), boxOf(scene, 'without')]
    expect(low.line).toEqual([])
    expect(low.height).toBeLessThan(tall.height)
    expect(low.height).toBeGreaterThan(30)
  })
  test('what the code calls it stands between its name and its line, and is never cut', () => {
    const long = 'OrderingAndFulfilmentBackendForPartners'
    const scene = sceneOf(system([box('Ordering', { line: 'Takes the order' }), box('Catalog', { line: 'Takes the order', component: 'CatalogApi', at: [1, 'middle'] }), box('Basket', { component: long, at: [2, 'middle'] })]))
    const [plain, called, wide] = [boxOf(scene, 'ordering'), boxOf(scene, 'catalog'), boxOf(scene, 'basket')]
    expect([plain.called, called.called, wide.called.join('')]).toEqual([[], ['CatalogApi'], long])
    expect(called.height).toBe(plain.height + LINE_HEIGHT.called)
    for (const text of wide.called) expect(estimate(text, CALLED)).toBeLessThanOrEqual(wide.width - 2 * padOf(wide.shape))
  })
  test('what is known of the code has a line of its own', () => {
    const scene = sceneOf(system([box('Known', { state: 'matches' }), box('Other', { at: [1, 'middle'] })]))
    expect(boxOf(scene, 'known').height).toBeGreaterThanOrEqual(boxOf(scene, 'other').height + STATE.size)
  })
  test('the sign "Do not touch" has a line of its own, below what is known of the code, and room for its words', () => {
    const scene = sceneOf(system([box('Known', { state: 'matches' }), box('Kept', { state: 'matches', at: [1, 'middle'] }), box('Many', { at: [2, 'middle'] })], [], { marks: [mark(1, ['kept']), mark(2, ['many']), mark(3, ['many'])] }))
    const [known, kept, many] = [boxOf(scene, 'known'), boxOf(scene, 'kept'), boxOf(scene, 'many')]
    expect([known.mark, kept.mark?.words, many.mark?.words]).toEqual([null, 'Do not touch', 'Do not touch: 2 things'])
    expect(kept.height).toBe(known.height + LINE_HEIGHT.state)
    for (const b of [kept, many]) expect(b.mark!.width + MARK.size + MARK.gap).toBeLessThanOrEqual(b.width - 2 * padOf(b.shape))
  })
  test('an open part has the sign for its own code only, above its pieces', () => {
    const [plain, marked] = [[], [mark(1, ['checkoutservice']), mark(2, ['clearingjob'])]].map((marks) => sceneOf({ ...SHOP, marks }, 'name:checkoutservice'))
    expect(boxOf(marked!, 'checkoutservice').mark?.words).toBe('Do not touch')
    expect(boxOf(marked!, 'clearingjob').mark?.words).toBe('Do not touch')
    const above = (scene: Scene) => boxOf(scene, 'basketmerge').y - boxOf(scene, 'checkoutservice').y
    expect(above(marked!)).toBe(above(plain!) + LINE_HEIGHT.state)
  })
  test('text is written from the right only when its first letter is', () => {
    expect(isRightToLeft('12 — سلة')).toBe(true)
    expect(isRightToLeft('Shop سلة')).toBe(false)
    expect(isRightToLeft('2026')).toBe(false)
  })
  test('lines end where they have no room, and say so', () => {
    expect(linesOf('one two three four five', 60, NAME, estimate, 2)).toHaveLength(2)
    expect(linesOf('one two three four five', 60, NAME, estimate, 2).at(-1)).toEndWith('…')
    expect(linesOf('one', 60, NAME, estimate)).toEqual(['one'])
  })
})

describe('the picture of the shop', () => {
  test('says the kind of each box by its shape', () => {
    const shape = (id: string) => boxOf(sceneOf(SHOP, 'name:checkoutservice'), id).shape
    expect([shape('customer'), shape('webshop'), shape('basketsandorders'), shape('cardprovider'), shape('checkoutservice'), shape('orders')]).toEqual(['person', 'part', 'store', 'outside', 'open', 'part'])
    // a pill, and a round foot
    expect(outlineOf({ width: 180, height: 60, shape: 'person' })).toContain('a30 30')
    expect(outlineOf({ width: 180, height: 80, shape: 'store' })).toContain('a26 26')
  })
  test('an open part holds its pieces, with its own words above them', () => {
    const scene = sceneOf(SHOP, 'name:checkoutservice')
    const part = boxOf(scene, 'checkoutservice')
    const pieces = ['basketmerge', 'pricecheck', 'clearingjob', 'orders'].map((id) => boxOf(scene, id))
    for (const p of pieces) {
      expect(holds(part, p)).toBe(true)
      expect(p.y).toBeGreaterThan(part.y + 40)
      expect(p.isInside).toBe(true)
    }
    const outside = scene.boxes.filter((b) => !b.isInside)
    for (const [i, a] of outside.entries()) for (const b of outside.slice(i + 1)) expect(overlaps(a, b)).toBe(false)
    for (const [i, a] of pieces.entries()) for (const b of pieces.slice(i + 1)) expect(overlaps(a, b)).toBe(false)
    // an arrow between two pieces stays inside
    const inner = scene.arrows.find((a) => a.from === 'name:basketmerge')!
    for (const [x, y] of inner.points) expect(holds(part, { x, y, width: 0, height: 0 })).toBe(true)
  })
  test('everything is inside the picture', () => {
    const scene = sceneOf(SHOP, 'name:checkoutservice')
    const all: Rect = { x: 0, y: 0, width: scene.width, height: scene.height }
    for (const b of scene.boxes) expect(holds(all, b)).toBe(true)
    for (const a of scene.arrows) if (a.words) expect(holds(all, a.words)).toBe(true)
  })
})

describe('the way from box to box', () => {
  const scene = sceneOf(SHOP, 'name:checkoutservice')
  const go = (from: string, key: Parameters<typeof nextBox>[2]) => nextBox(scene, `name:${from}`, key)?.replace('name:', '') ?? null
  test('down and up go in the order in which the map is read', () => {
    const order: string[] = ['customer']
    for (let next = go('customer', 'ArrowDown'); next !== null; next = go(next, 'ArrowDown')) order.push(next)
    expect(order).toEqual(scene.boxes.map((b) => b.id.replace('name:', '')))
    expect(order.slice(0, 5)).toEqual(['customer', 'webshop', 'checkoutservice', 'basketmerge', 'pricecheck'])
    expect(go('webshop', 'ArrowUp')).toBe('customer')
    expect(go('customer', 'ArrowUp')).toBeNull()
    expect([go('orders', 'Home'), go('customer', 'End')]).toEqual(['customer', 'cardprovider'])
  })
  test('right and left go to the nearest beside, and nowhere at an edge', () => {
    expect(go('paymentgateway', 'ArrowLeft')).not.toBeNull()
    expect(go('paymentgateway', 'ArrowRight')).toBeNull()
    expect(go('customer', 'ArrowLeft')).toBeNull()
    expect(nextBox(scene, 'name:gone', 'ArrowDown')).toBe('name:customer')
    // of two in the same column the one at its own height, not the first
    const pair = sceneOf(system([box('Above', { kind: 'person', at: [0, 'top'] }), box('Beside', { at: [0, 'middle'] }), box('Here', { at: [1, 'middle'] })]))
    expect(nextBox(pair, 'name:here', 'ArrowLeft')).toBe('name:beside')
  })
})
