import { describe, expect, test } from 'bun:test'
import { onScreen } from '../../stage/camera.ts'
import { arrange, BOX, closedUp } from '../arrange.ts'
import { ICONS } from '../icons.ts'
import { type MapBox, type MapInput, type MapLine, type Scene, sceneOf } from '../scene.ts'
import { alongAt, cut, headOf, heightAt, isFromRight, type MapLook, type MapMarked, markAt, type Measure, portsOf, rectOf, type Shape, shapesOf, UNMARKED, wayOf, wordsOf } from '../shapes.ts'
import { freeNear } from '../map-stage.ts'
import { svgOf } from '../svg.ts'

/** About as wide as the letters of the app. */
const measure: Measure = (text, size) => [...text].length * size * 0.56
const LOOK: MapLook = { ground: '#f4f5f6', dot: '#ccc', box: '#fff', edge: '#888', text: '#111', second: '#555', accent: '#066', glow: '#cee', draft: '#a60', draftText: '#850', outdated: '#c00', outdatedText: '#a00', group: '#def', groupEdge: '#ddd', hues: ['#090'], font: 'Inter' }
const box = (key: string, more: Partial<MapBox> = {}): MapBox => ({ key, icon: 'box', title: key, under: 'ERP', state: 'plain', ...more })
const line = (from: string, to: string, word?: string, more: Partial<MapLine> = {}): MapLine => ({ key: `${from}-${to}-${word}`, from, to, ...(word !== undefined && { word }), state: 'plain', nth: 0, of: 1, ...more })
const SIZE = { width: 1090, height: 820 }

/** The example of the plan: nine boxes, and the word of each line. */
const example = (): MapInput => ({
  boxes: ['Product', 'Turnover', 'Order', 'Customer', 'Complaint', 'Open claims', 'Contract', 'Invoice'].map((key) => box(key)),
  lines: [line('Order', 'Product', 'contains'), line('Order', 'Customer', 'was placed by'), line('Order', 'Invoice', 'is billed as'), line('Invoice', 'Customer', 'goes to'), line('Complaint', 'Customer', 'comes from'), line('Contract', 'Customer', 'is signed by 0.93', { state: 'draft' }), line('Turnover', 'Order', undefined, { isQuiet: true }), line('Open claims', 'Complaint', undefined, { isQuiet: true, state: 'draft' })],
})
const german: Record<string, string> = { contains: 'enthält die Positionen', 'was placed by': 'wurde aufgegeben von', 'is billed as': 'wird abgerechnet als', 'goes to': 'geht an', 'comes from': 'kommt von', 'is signed by 0.93': 'ist unterschrieben von 0,93' }
/** Everything of it is seen. */
const fits = ({ edges: { left, right, top, bottom } }: Scene, size = SIZE): { x: number; y: number; zoom: number } => ({ x: (left + right) / 2, y: (top + bottom) / 2, zoom: Math.min((size.width - 40) / (right - left), (size.height - 80) / (bottom - top), 1.25) })
/** A company with so many boxes: most of them belong to a few large ones. */
function large(count: number): MapInput {
  let at = 11
  const next = (): number => (at = (at * 16807) % 2147483647) / 2147483647
  const near = (i: number): string => `b${Math.floor(i * next() ** 2)}`
  return { boxes: Array.from({ length: count }, (_, i) => box(`b${i}`, { title: `Business object ${i}` })), lines: Array.from({ length: count - 1 }, (_, i) => line(`b${i + 1}`, near(i + 1), 'belongs to')) }
}
interface Rect { x: number; y: number; width: number; height: number }
const isApart = (a: Rect, b: Rect): boolean => a.x >= b.x + b.width - 0.01 || b.x >= a.x + a.width - 0.01 || a.y >= b.y + b.height - 0.01 || b.y >= a.y + a.height - 0.01
const pairs = <T>(all: readonly T[]): Array<[T, T]> => all.flatMap((a, i) => all.slice(i + 1).map((b): [T, T] => [a, b]))
/** Where each text lies on the screen. */
const rectOfText = (shape: Extract<Shape, { is: 'text' }>): Rect => {
  const width = measure(shape.text, shape.size, shape.weight)
  return { x: shape.align === 'center' ? shape.x - width / 2 : shape.x, y: shape.y - shape.size / 2, width, height: shape.size }
}
const textsIn = (shapes: readonly Shape[]): Array<Extract<Shape, { is: 'text' }>> => shapes.filter((shape) => shape.is === 'text')

describe('what is seen at the first view', () => {
  for (const [name, input] of [['English', example()], ['German', { ...example(), lines: example().lines.map((one) => ({ ...one, ...(one.word && { word: german[one.word]! }) })) }]] as const) {
    test(`${name}: every word of the example is there, and no two texts lie on each other`, () => {
      const scene = sceneOf(input)
      const shapes = shapesOf(scene, fits(scene), SIZE, LOOK, UNMARKED, measure)
      const texts = textsIn(shapes)
      const all = texts.map(({ text }) => text).join(' ')
      for (const { title } of input.boxes) expect(all).toContain(title)
      for (const { word } of input.lines) if (word) for (const part of word.split(' ')) expect(all).toContain(part)
      for (const [a, b] of pairs(texts.map(rectOfText))) expect(isApart(a, b)).toBe(true)
    })
  }
  test('the same entries give the same picture, in whatever order they come', () => {
    const { boxes, lines } = example()
    const [one, other] = [sceneOf({ boxes, lines }), sceneOf({ boxes: [...boxes].reverse(), lines: [...lines].reverse() })]
    for (const { key, x, y } of one.boxes) expect(other.box.get(key)).toMatchObject({ x, y })
  })
  test('from far away the large ones have a name, and no two names lie on each other', () => {
    const scene = sceneOf(large(400))
    const camera = { ...fits(scene), zoom: 0.12 }
    const texts = textsIn(shapesOf(scene, camera, SIZE, LOOK, UNMARKED, measure))
    expect(texts.length).toBeGreaterThan(5)
    // 40 of them, some in two lines
    expect(texts.length).toBeLessThanOrEqual(80)
    expect(texts.some(({ text }) => text === 'Business object 0')).toBe(true)
    for (const [a, b] of pairs(texts.map(rectOfText))) expect(isApart(a, b)).toBe(true)
  })
  test('a box that somebody moved onto another one does not take the names of both', () => {
    const { boxes, lines } = large(12)
    const first = boxes[0]!.key
    const plain = sceneOf({ boxes, lines })
    const at = plain.boxes.find(({ key }) => key === first)!
    const other = boxes[5]!.key
    const places = new Map(plain.boxes.map(({ key, x, y }) => [key, { x, y }]))
    for (const [dx, dy] of [[0, 0], [60, 30], [0, at.height + 10], [at.width + 10, 0]] as const) {
      const scene = sceneOf({ boxes, lines, places: new Map([...places, [other, { x: at.x + dx, y: at.y + dy }]]) })
      const shapes = shapesOf(scene, { ...fits(scene), zoom: 0.3 }, { width: 20_000, height: 20_000 }, LOOK, UNMARKED, measure)
      const texts = shapes.flatMap((shape) => (shape.is === 'text' ? [shape.text] : []))
      const both = scene.boxes.filter(({ key }) => key === first || key === other).map(({ title }) => title)
      expect([dx, dy, both.some((title) => texts.some((text) => title.startsWith(text.slice(0, 5)) && text.length >= 5))]).toEqual([dx, dy, true])
    }
  })
  test('a whole map of 60 boxes has a name for nearly every box, and none lies on another box, another name or the head of a group', () => {
    const { boxes, lines } = large(60)
    const some = boxes.map((box, n) => ({ ...box, title: ['Turnover', 'Share of cancelled orders', 'Hours to close a claim', 'Customer', 'Accounts of Salesforce', 'Zahlungszielüberschreitungen'][n % 6]! }))
    for (const groups of [[], [{ key: 'group/erp', title: 'ERP', boxes: some.slice(0, 20).map(({ key }) => key) }, { key: 'group/crm', title: 'CRM', boxes: some.slice(20, 45).map(({ key }) => key) }]]) {
      const scene = sceneOf({ boxes: some, lines, groups })
      for (const zoom of [0.24, 0.3, 0.41]) {
        const camera = { ...fits(scene), zoom }
        const shapes = shapesOf(scene, camera, { width: 20_000, height: 20_000 }, LOOK, UNMARKED, measure)
        const at = shapes.findLastIndex((shape) => shape.is === 'rect' && shape.r !== 6)
        const names = shapes.slice(at + 1).flatMap((shape): Rect[] => (shape.is === 'rect' ? [shape] : []))
        expect(names.length).toBeGreaterThan(some.length * 0.9)
        for (const [a, b] of pairs(names)) expect(isApart(a, b)).toBe(true)
        const size = { width: 20_000, height: 20_000 }
        const small = scene.boxes.map((box) => rectOf(box, camera, size))
        // over its own box, and over no other one
        for (const name of names) expect(small.filter((box) => !isApart(name, box)).length).toBe(1)
        // and not out of the picture
        const [left, right] = [scene.edges.left, scene.edges.right].map((x) => onScreen(camera, size, { x, y: 0 }).x) as [number, number]
        for (const { x, width } of names) expect(x >= left - 9 && x + width <= right + 9).toBe(true)
        for (const group of scene.groups) { const head = headOf(group, camera, size); for (const name of names) expect(isApart(name, { ...head, width: 50 })).toBe(true) }
      }
    }
  })
  test('a short name lies in the frame of its box: from far away too each box is drawn once, and no text is under its name', () => {
    const scene = sceneOf({ boxes: [box('a', { title: 'Claim' }), box('b', { title: 'Share of cancelled orders' }), box('c', { title: 'Stock', state: 'draft' })], lines: [line('a', 'b'), line('b', 'c')] })
    for (const zoom of [0.22, 0.3, 0.36, 0.41]) {
      const camera = { ...fits(scene), zoom }
      for (const chosen of [null, 'a']) {
        const shapes = shapesOf(scene, camera, SIZE, LOOK, { ...UNMARKED, chosen }, measure)
        const frames = shapes.flatMap((shape): (Rect & { stroke?: string })[] => (shape.is === 'rect' && shape.fill === LOOK.box ? [shape] : []))
        expect(frames).toHaveLength(3)
        expect(textsIn(shapes).filter(({ text }) => 'Claim'.startsWith(text[0]!)).map(({ text }) => text)).toEqual(['Claim'])
        for (const key of ['a', 'b', 'c']) {
          const own = rectOf(scene.box.get(key)!, camera, SIZE)
          expect(frames.filter((one) => one.x <= own.x + 0.01 && one.y <= own.y + 0.01 && one.x + one.width >= own.x + own.width - 0.01 && one.y + one.height >= own.y + own.height - 0.01)).toHaveLength(1)
        }
        // who chose it sees that in the frame
        expect(frames.filter(({ stroke }) => stroke === LOOK.accent)).toHaveLength(chosen === null ? 0 : 1)
      }
    }
  })
  test('the name of a group lies above its boxes and on no other group, also from far away', () => {
    const { boxes, lines } = large(60)
    const scene = sceneOf({ boxes, lines, groups: [0, 1, 2, 3].map((n) => ({ key: `group/${n}`, title: `Source ${n}`, note: '15 entries', boxes: boxes.slice(n * 15, n * 15 + 15).map(({ key }) => key) })) })
    for (const zoom of [0.16, 0.2, 0.28, 0.5, 1, 2]) {
      const camera = { ...fits(scene), zoom }
      const all = scene.boxes.map((one) => rectOf(one, camera, SIZE))
      const heads = scene.groups.map((group) => headOf(group, camera, SIZE))
      for (const head of heads) expect(all.filter((one) => !isApart(one, head))).toEqual([])
      const frames = shapesOf(scene, camera, { width: 20_000, height: 20_000 }, LOOK, UNMARKED, measure).flatMap((shape): Rect[] => (shape.is === 'rect' && shape.fill === LOOK.group && shape.stroke === LOOK.groupEdge ? [shape] : []))
      expect(frames).toHaveLength(4)
      for (const [a, b] of pairs(frames)) expect(isApart(a, b)).toBe(true)
    }
  })
  test('a long name stays in the frame of its group, and a press on it means its box', () => {
    const title = 'Share of invoices paid late'
    const scene = sceneOf({ boxes: [box('a', { title }), box('b'), box('c'), box('d')], lines: [line('a', 'b'), line('b', 'c')], groups: [{ key: 'group/erp', title: 'ERP', boxes: ['a', 'b', 'c'] }, { key: 'group/crm', title: 'CRM', boxes: ['d'] }] })
    const camera = { ...fits(scene), zoom: 0.3 }
    const shapes = shapesOf(scene, camera, SIZE, LOOK, UNMARKED, measure)
    const [frame] = scene.groups
    const [left, right] = [frame!.left, frame!.left + frame!.width].map((x) => onScreen(camera, SIZE, { x, y: 0 }).x) as [number, number]
    const text = textsIn(shapes).find((one) => one.text.startsWith('Share'))!
    const rect = rectOfText(text)
    expect(rect.x >= left && rect.x + rect.width <= right).toBe(true)
    for (const x of [rect.x + 2, rect.x + rect.width - 2]) expect(markAt(scene, camera, SIZE, { x, y: text.y }, 0)).toEqual({ is: 'box', key: 'a' })
  })
  test('no word lies on a box or on another word, however near somebody is', () => {
    const scene = sceneOf(large(120))
    for (const zoom of [0.5, 0.8, 1, 1.6, 2.5]) {
      const words = wordsOf(scene, zoom, UNMARKED, measure).map(({ x, y, text, size }): Rect => {
        const [width, height] = [(Math.max(...text.map((one) => measure(one, size, 450))) + 10) / zoom, (text.length * (size + 2) + 4) / zoom]
        return { x: x - width / 2, y: y - height / 2, width, height }
      })
      expect(words.length).toBeGreaterThan(20)
      const boxes = scene.boxes.map((one): Rect => ({ x: one.x - one.width / 2, y: one.y - heightAt(one, zoom) / 2, width: one.width, height: heightAt(one, zoom) }))
      for (const word of words) for (const one of boxes) expect(isApart(word, one)).toBe(true)
      for (const [a, b] of pairs(words)) expect(isApart(a, b)).toBe(true)
    }
  })
  test('from as far away as a page without room can be, the words of what is open take no time', () => {
    // one picture of a page that gets another size: it took 15 seconds, because a word covered millions of cells
    const scene = sceneOf(large(500))
    const start = performance.now()
    for (const zoom of [1e-4, 1e-3, 0.01, 0.1]) wordsOf(scene, zoom, { ...UNMARKED, chosen: 'b0' }, measure)
    expect(performance.now() - start).toBeLessThan(500)
  })
  test('nothing that is off the screen is drawn', () => {
    const scene = sceneOf(large(400))
    const count = (camera: { x: number; y: number; zoom: number }): number => shapesOf(scene, camera, SIZE, LOOK, UNMARKED, measure).filter(({ is }) => is === 'icon').length
    const { x, y } = scene.boxes[0]!
    expect(count({ x, y, zoom: 1 })).toBeLessThan(60)
    expect(count({ x: 1e6, y: 1e6, zoom: 1 })).toBe(0)
  })
})

describe('coming closer', () => {
  const rows = Array.from({ length: 12 }, (_, i) => `Field ${i}`)
  test('a box shows its fields and says how many more there are, and touches no other one', () => {
    const scene = sceneOf({ boxes: ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => box(key, { rows })), lines: [line('a', 'b'), line('b', 'c'), line('c', 'd'), line('d', 'e'), line('e', 'f')] })
    const { x, y } = scene.box.get('a')!
    const texts = (zoom: number): string[] => textsIn(shapesOf(scene, { x, y, zoom }, SIZE, LOOK, UNMARKED, measure)).map(({ text }) => text)
    expect(texts(1).some((text) => text.startsWith('Field'))).toBe(false)
    const near = texts(2)
    expect(near).toContain('Field 0')
    const left = Number(/^\+ (\d+)$/.exec(near.find((text) => text.startsWith('+ ')) ?? '')?.[1])
    const shown = textsIn(shapesOf({ ...scene, boxes: [scene.box.get('a')!] }, { x, y, zoom: 2 }, SIZE, LOOK, UNMARKED, measure)).filter(({ text }) => text.startsWith('Field')).length
    expect(shown + left).toBe(rows.length)
    for (const zoom of [1.3, 1.6, 2, 3]) for (const [a, b] of pairs(scene.boxes.map((one) => rectOf(one, { x, y, zoom }, SIZE)))) expect(isApart(a, b)).toBe(true)
  })
  test('a box without fields stays as it is', () => {
    expect(heightAt({ height: 52, most: 96 }, 3)).toBe(52)
    expect(heightAt({ height: 52, most: 96, rows: [] }, 3)).toBe(52)
  })
})

describe('lines', () => {
  const twins = (): Scene => sceneOf({ boxes: [box('a'), box('b')], lines: [line('a', 'b', 'one', { nth: 0, of: 3 }), line('a', 'b', 'two', { nth: 1, of: 3 }), line('b', 'a', 'three', { nth: 2, of: 3 }), line('a', 'a', 'itself')] })
  test('several between the same two go apart, also when one goes back', () => {
    const scene = twins()
    const middles = scene.lines.filter(({ a, b }) => a !== b).map((one) => wayOf(one, 1)![1])
    for (const [p, q] of pairs(middles)) expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(40)
    expect(wordsOf(scene, 1, UNMARKED, measure).map(({ text }) => text.join(' ')).sort()).toEqual(['itself', 'one', 'three', 'two'])
  })
  describe('one that would go behind a box', () => {
    const places = (all: ReadonlyArray<readonly [string, number, number]>) => new Map(all.map(([key, x, y]) => [key, { x, y }]))
    /** The boxes that a line touches on its way, without its own. */
    const touched = (scene: Scene, one: Scene['lines'][number]): string[] => {
      const way = wayOf(one, 1)!
      const at = Array.from({ length: 101 }, (_, i) => alongAt(way, i / 100))
      return scene.boxes.filter((other) => other !== one.a && other !== one.b && at.some(({ x, y }) => Math.abs(x - other.x) < other.width / 2 && Math.abs(y - other.y) < other.height / 2)).map(({ key }) => key)
    }
    test.each([
      ['below each other', [['a', 0, 0], ['b', 0, 128], ['c', 0, 256]]],
      ['beside each other', [['a', 0, 0], ['b', 288, 0], ['c', 576, 0]]],
      ['on a slope', [['a', 0, 0], ['b', 288, 128], ['c', 576, 256]]],
      ['with two in the way', [['a', 0, 0], ['b', 0, 128], ['d', 0, 256], ['c', 0, 384]]],
      ['with one more on the side where it would go first', [['a', 0, 0], ['b', 0, 128], ['d', 150, 128], ['c', 0, 256]]],
    ] as const)('goes past it, and its word is seen: %s', (_, all) => {
      const scene = sceneOf({ boxes: all.map(([key]) => box(key)), lines: [line('a', 'c', 'is about')], places: places(all) })
      expect(touched(scene, scene.lines[0]!)).toEqual([])
      expect(wordsOf(scene, 1, UNMARKED, measure).map(({ text }) => text.join(' '))).toEqual(['is about'])
      // the line is where somebody presses it
      const [x, y] = [alongAt(wayOf(scene.lines[0]!, 1)!, 0.5).x, alongAt(wayOf(scene.lines[0]!, 1)!, 0.5).y]
      expect(markAt(scene, { x, y, zoom: 1 }, SIZE, { x: SIZE.width / 2, y: SIZE.height / 2 }, 2)?.key).toBe(scene.lines[0]!.key)
    })
    test('both of two go past it, and not on each other', () => {
      const all = [['a', 0, 0], ['b', 0, 128], ['c', 0, 256]] as const
      const scene = sceneOf({ boxes: all.map(([key]) => box(key)), lines: [line('a', 'c', 'one', { nth: 0, of: 2 }), line('c', 'a', 'two', { nth: 1, of: 2 })], places: places(all) })
      for (const one of scene.lines) expect(touched(scene, one)).toEqual([])
      const [one, two] = scene.lines.map((each) => alongAt(wayOf(each, 1)!, 0.5))
      expect(Math.hypot(one!.x - two!.x, one!.y - two!.y)).toBeGreaterThan(20)
    })
    test('goes to where more of the picture is, and one that has to go outside is still in the picture', () => {
      const all = [['a', 0, 0], ['b', 0, 128], ['c', 0, 256]] as const
      const draw = (more: ReadonlyArray<readonly [string, number, number]>) => {
        const scene = sceneOf({ boxes: [...all, ...more].map(([key]) => box(key)), lines: [line('a', 'c', 'is about')], places: places([...all, ...more]) })
        return { scene, x: alongAt(wayOf(scene.lines[0]!, 1)!, 0.5).x }
      }
      expect(draw([['d', 576, 0]]).x).toBeGreaterThan(84)
      expect(draw([['d', -576, 0]]).x).toBeLessThan(-84)
      const { scene, x } = draw([['d', 170, 128], ['e', 340, 128]])
      expect(x).toBeLessThan(-84)
      expect(scene.edges.left).toBeLessThan(x - 40)
    })
    test('stays straight where nothing is in the way, and where there is no room at all', () => {
      const free = sceneOf({ boxes: ['a', 'b', 'c'].map((key) => box(key)), lines: [line('a', 'c')], places: places([['a', 0, 0], ['b', 288, 128], ['c', 0, 256]]) })
      expect(free.lines[0]!.past).toBeUndefined()
      const wall = Array.from({ length: 9 }, (_, i) => [`w${i}`, (i - 4) * 160, 128] as const)
      const full = sceneOf({ boxes: ['a', 'c', ...wall.map(([key]) => key)].map((key) => box(key)), lines: [line('a', 'c')], places: places([['a', 0, 0], ['c', 0, 256], ...wall]) })
      expect(full.lines[0]!.past).toBeUndefined()
    })
  })
  test('each one ends at the border of its boxes', () => {
    const scene = sceneOf(example())
    for (const one of scene.lines) {
      const [from, , to] = wayOf(one, 1)!
      for (const [end, of] of [[from, one.a], [to, one.b]] as const) expect(Math.max(Math.abs(end.x - of.x) / (BOX.width / 2), Math.abs(end.y - of.y) / (BOX.height / 2))).toBeCloseTo(1, 5)
    }
  })
  test('what is open is drawn strongly, and its lines with it', () => {
    const scene = sceneOf(example())
    const strong = (marked: MapMarked): number => shapesOf(scene, fits(scene), SIZE, LOOK, marked, measure).filter((shape) => shape.is === 'line' && shape.stroke === LOOK.accent).length
    expect(strong(UNMARKED)).toBe(0)
    // the three approved ones; the draft keeps its own colour, or nobody would see that it is one
    expect(strong({ ...UNMARKED, chosen: 'Customer' })).toBe(3)
    expect(strong({ ...UNMARKED, chosen: 'Order-Invoice-is billed as' })).toBe(1)
  })
  test('a draft has a broken line, as a box and as a line', () => {
    const scene = sceneOf({ boxes: [box('a', { state: 'draft' }), box('b', { state: 'outdated' })], lines: [line('a', 'b', 'x', { state: 'draft' })] })
    const shapes = shapesOf(scene, fits(scene), SIZE, LOOK, UNMARKED, measure)
    expect(shapes.find((shape) => shape.is === 'line')).toMatchObject({ dash: [5, 4], stroke: LOOK.draft })
    expect(shapes.filter((shape) => shape.is === 'rect' && shape.dash !== undefined).map((shape) => (shape as { stroke: string }).stroke).sort()).toEqual([LOOK.draft, LOOK.outdated])
  })
})

describe('what lies under the mouse', () => {
  test('a box, a line beside it, the head of a group, or nothing', () => {
    const scene = sceneOf({ ...example(), groups: [{ key: 'group/one', title: 'One', boxes: ['Order', 'Product'] }, { key: 'group/two', title: 'Two', boxes: ['Customer', 'Invoice', 'Turnover', 'Complaint', 'Open claims', 'Contract'] }] })
    const camera = fits(scene)
    for (const one of scene.boxes) expect(markAt(scene, camera, SIZE, onScreen(camera, SIZE, one), 2)).toEqual({ is: 'box', key: one.key })
    for (const group of scene.groups) {
      const head = headOf(group, camera, SIZE)
      expect(markAt(scene, camera, SIZE, { x: head.x + 20, y: head.y + 10 }, 2)).toEqual({ is: 'group', key: group.key })
    }
    expect(markAt(scene, camera, SIZE, { x: 1, y: 1 }, 2)).toBeNull()
    const plain = sceneOf(example())
    const view = fits(plain)
    const way = wayOf(plain.lines.find(({ word }) => word === 'contains')!, view.zoom)!
    expect(markAt(plain, view, SIZE, onScreen(view, SIZE, way[1]), 2)).toEqual({ is: 'line', key: 'Order-Product-contains' })
  })
  test('a way is wider than the lines of what is open, and another way as long as the first one takes its place', () => {
    const scene = sceneOf(example())
    // from so far away only the words of strong lines are written
    const camera = { ...fits(scene), zoom: 0.49 }
    const at = (...keys: string[]) => {
      const shapes = shapesOf(scene, camera, SIZE, LOOK, { ...UNMARKED, chosen: 'Order', way: new Set(keys) }, measure)
      const wide = shapes.flatMap((shape) => (shape.is === 'line' ? [shape.wide] : [])).sort((a, b) => b - a)
      return { most: wide[0]!, then: wide[1]!, words: shapes.flatMap((shape) => (shape.is === 'text' ? [shape.text] : [])).join(' ') }
    }
    const line = (word: string) => scene.lines.find((one) => one.word === word)!
    const [first, second] = ['goes to', 'is signed by 0.93'].map((word) => { const { key, from, to } = line(word); return at(from, key, to) })
    expect(first!.most).toBeGreaterThan(first!.then * 1.5)
    expect([first!.words.includes('goes to'), first!.words.includes('is signed by 0.93')]).toEqual([true, false])
    expect([second!.words.includes('goes to'), second!.words.includes('is signed by 0.93')]).toEqual([false, true])
  })
  test('a finger between two boxes means the nearer one', () => {
    const scene = sceneOf({ boxes: [box('a'), box('b')], lines: [], places: new Map([['a', { x: 0, y: 0 }], ['b', { x: 0, y: 70 }]]) })
    const camera = { x: 0, y: 0, zoom: 1 }
    expect(markAt(scene, camera, SIZE, { x: SIZE.width / 2, y: SIZE.height / 2 + 33 }, 14)).toMatchObject({ key: 'a' })
    expect(markAt(scene, camera, SIZE, { x: SIZE.width / 2, y: SIZE.height / 2 + 37 }, 14)).toMatchObject({ key: 'b' })
  })
})

describe('groups', () => {
  const GROUPS = [{ key: 'group/erp', title: 'ERP', boxes: ['Order', 'Product', 'Invoice', 'Turnover'] }, { key: 'group/crm', title: 'CRM', boxes: ['Customer', 'Contract'] }, { key: 'group/help', title: 'Support', boxes: ['Complaint', 'Open claims'] }]
  test('each box stands in the frame of its group, and no two frames touch', () => {
    const scene = sceneOf({ ...example(), groups: GROUPS })
    for (const group of scene.groups) for (const key of group.boxes) {
      const { x, y } = scene.box.get(key)!
      expect(x - BOX.width / 2).toBeGreaterThan(group.left)
      expect(y - BOX.height / 2).toBeGreaterThan(group.top + 30)
      expect(x + BOX.width / 2).toBeLessThan(group.left + group.width)
      expect(y + BOX.height / 2).toBeLessThan(group.top + group.height)
    }
    for (const [a, b] of pairs(scene.groups.map(({ left: x, top: y, width, height }) => ({ x, y, width, height })))) expect(isApart(a, b)).toBe(true)
  })
  test('groups of different sizes stand so that the whole has about the form of the page', () => {
    for (const wide of [1.5, 0.6]) for (const sizes of [[29, 11, 10, 7, 7, 4], [23, 23, 12, 9], [40, 3, 3, 3, 3, 3, 3, 3], [12]]) {
      const { boxes, lines } = large(sizes.reduce((sum, size) => sum + size, 0))
      let at = 0
      const groups = sizes.map((size, n) => ({ key: `group/${n}`, title: `${n}`, boxes: boxes.slice(at, (at += size)).map(({ key }) => key) }))
      const { edges, groups: frames } = sceneOf({ boxes, lines, groups, wide })
      const [width, height] = [edges.right - edges.left, edges.bottom - edges.top]
      // of the page, as much is used as there is in the frames, without half of it left empty
      expect(frames.reduce((sum, frame) => sum + frame.width * frame.height, 0) / (Math.max(width / wide, height) ** 2 * wide)).toBeGreaterThan(0.4)
    }
  })
  test('a place in a group is counted from the group: put back there, everything stands where it stood', () => {
    const scene = sceneOf({ ...example(), groups: GROUPS })
    const again = sceneOf({ ...example(), groups: GROUPS, places: scene.places })
    for (const { key, x, y } of scene.boxes) expect(again.box.get(key)).toMatchObject({ x, y })
    for (const { key, x, y, from } of scene.boxes) expect(scene.places.get(key)).toEqual({ x: x - from.x, y: y - from.y })
  })
  test('a group that becomes larger than another one keeps its place in the order, and a new one comes last', () => {
    const scene = sceneOf({ ...example(), groups: GROUPS })
    const order = (one: Scene): string[] => [...one.groups].sort((a, b) => a.top - b.top || a.left - b.left).map(({ key }) => key)
    const more = Array.from({ length: 12 }, (_, i) => `new ${i}`)
    const bigger = sceneOf({ boxes: [...example().boxes, ...more.map((key) => box(key)), box('other')], lines: example().lines, groups: [...GROUPS.slice(0, 2), { ...GROUPS[2]!, boxes: [...GROUPS[2]!.boxes, ...more] }, { key: 'group/new', title: 'New', boxes: ['other'] }], places: scene.places })
    const before = [...scene.places].filter(([key]) => key.startsWith('group/')).sort(([, a], [, b]) => a.x - b.x).map(([key]) => key)
    const after = [...bigger.places].filter(([key]) => key.startsWith('group/')).sort(([, a], [, b]) => a.x - b.x).map(([key]) => key)
    expect(after).toEqual([...before, 'group/new'])
    expect(order(bigger)).toContain('group/new')
  })
  test('a folded one is a box that looks like a stack', () => {
    const scene = sceneOf({ boxes: [box('a'), box('group/erp', { title: 'ERP', holds: 12 })], lines: [line('a', 'group/erp', '3 links')], groups: [{ key: 'group/crm', title: 'CRM', boxes: ['a'] }] })
    expect(shapesOf(scene, fits(scene), SIZE, LOOK, UNMARKED, measure).filter((shape) => shape.is === 'rect' && shape.fill === LOOK.box)).toHaveLength(4)
  })
})

describe('places', () => {
  test('without the boxes that are left out the others close up, and stay on the same side of each other', () => {
    const { places } = sceneOf(large(200))
    const some = new Map([...places].filter((_, i) => i % 9 === 0))
    const closed = closedUp(some)
    const keys = [...some.keys()]
    for (const [a, b] of pairs(keys)) {
      const [was, is] = [[some.get(a)!, some.get(b)!], [closed.get(a)!, closed.get(b)!]] as const
      expect(Math.sign(is[0].x - is[1].x)).toBe(Math.sign(was[0].x - was[1].x))
      expect(Math.sign(is[0].y - is[1].y)).toBe(Math.sign(was[0].y - was[1].y))
      expect(Math.abs(is[0].x - is[1].x) >= BOX.width || Math.abs(is[0].y - is[1].y) >= BOX.height).toBe(true)
    }
    const wide = (of: Iterable<{ x: number }>): number => Math.max(...[...of].map(({ x }) => x)) - Math.min(...[...of].map(({ x }) => x))
    expect(wide(closed.values())).toBeLessThanOrEqual(wide(some.values()))
    expect(closedUp(new Map())).toEqual(new Map())
  })
  test('a box that somebody lets go over another one goes to the nearest free place', () => {
    const scene = sceneOf({ boxes: [box('a'), box('b')], lines: [], places: new Map([['a', { x: 0, y: 0 }], ['b', { x: 400, y: 0 }]]) })
    expect(freeNear(scene, 'a', { x: 100, y: 200 })).toEqual({ x: 100, y: 200 })
    const { x, y } = freeNear(scene, 'a', { x: 396, y: 8 })
    expect(Math.abs(x - 400) >= BOX.width || Math.abs(y) >= BOX.height).toBe(true)
    expect(Math.hypot(x - 396, y - 8)).toBeLessThan(80)
  })
  test('one box, none, and ends that are not there', () => {
    expect(sceneOf({ boxes: [], lines: [] }).boxes).toEqual([])
    const scene = sceneOf({ boxes: [box('a')], lines: [line('a', 'gone', 'x')] })
    expect(scene.lines).toEqual([])
    expect(scene.boxes).toHaveLength(1)
    expect(arrange([], [])).toEqual(new Map())
  })
})

describe('texts', () => {
  const wide = (text: string): number => [...text].length * 10
  test('what does not fit ends with "…", and no sign is cut in two', () => {
    expect(cut('Customer', 80, wide)).toBe('Customer')
    expect(cut('Customer', 50, wide)).toBe('Cust…')
    expect(cut('🥐🥨🥐🥨', 30, wide)).toBe('🥐🥨…')
    expect(cut('Customer', 5, wide)).toBe('')
    expect(cut('a b c d', 30, wide)).toBe('a…')
  })
  test('a name in Arabic or Hebrew is written from its side', () => {
    expect(['العملاء', '12 عميل', 'לקוחות', 'Kunden عميل', '123'].map(isFromRight)).toEqual([true, true, true, false, false])
  })
})

describe('the file', () => {
  const svg = (title: string): string => {
    const scene = sceneOf({ boxes: [box('a', { title, under: title }), box('b')], lines: [line('a', 'b', title)] })
    return svgOf(shapesOf(scene, fits(scene), SIZE, LOOK, UNMARKED, () => 10), SIZE, LOOK, { title, lines: [title] })
  }
  test('a name is a text in it and never a part of it', () => {
    const attack = '</text><script>alert(1)</script><a href="javascript:x">&\u0000\u0007'
    const file = svg(attack)
    expect(file).not.toContain('<script')
    expect(file).not.toContain('<a ')
    expect(file).not.toMatch(/[\u0000-\u0008]/)
    expect(file.match(/&#60;script&#62;/g)?.length).toBeGreaterThanOrEqual(4)
    expect([...file.matchAll(/<([a-z]+)/g)].map(([, tag]) => tag).filter((tag) => !['svg', 'title', 'rect', 'path', 'text'].includes(tag!))).toEqual([])
  })
  test('it holds the same words as the picture, and the lines below it', () => {
    const file = svg('Customer')
    expect(file.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1090" height="858"')).toBe(true)
    expect(file.match(/>Customer</g)).toHaveLength(5)
  })
  test('each sign begins where it stands, so that several parts can be one path', () => {
    for (const parts of Object.values(ICONS)) for (const part of parts) expect(part).toMatch(/^M-?[\d.]+ -?[\d.]+/)
  })
})

describe('a line that somebody draws (GRF-2)', () => {
  const near = { x: 0, y: 0, zoom: 1 }
  const lookingAt = (scene: Scene, key: string, zoom: number) => { const { x, y } = scene.box.get(key)!; return { x, y, zoom } }
  const round = (shapes: readonly Shape[]) => shapes.flatMap((shape) => (shape.is === 'rect' && shape.r === shape.width / 2 && shape.stroke === LOOK.accent ? [shape] : []))

  test('a box that is large enough has a beginning on each side, a small one at the two ends of its name, and a folded group none', () => {
    const scene = sceneOf(large(60))
    for (const [zoom, sides] of [[1, 4], [0.3, 2]] as const) {
      const camera = lookingAt(scene, 'b0', zoom)
      const shapes = shapesOf(scene, camera, SIZE, LOOK, { ...UNMARKED, ports: 'b0' }, measure)
      const ports = portsOf(scene, scene.box.get('b0')!, camera, SIZE)
      expect(ports).toHaveLength(sides)
      expect(round(shapes)).toHaveLength(sides)
      // none of them covers a word
      for (const { x, y, width, height } of round(shapes)) for (const text of textsIn(shapes)) expect(isApart({ x, y, width, height }, rectOfText(text))).toBe(true)
    }
    const folded = sceneOf({ boxes: [box('group/a', { holds: 4 })], lines: [] })
    expect(portsOf(folded, folded.box.get('group/a')!, near, SIZE)).toEqual([])
  })
  test('while it is drawn the line goes along, and the box that it has reached has a frame', () => {
    const scene = sceneOf(example())
    const [from, to] = [scene.box.get('Complaint')!, scene.box.get('Order')!]
    const camera = fits(scene)
    const drawnTo = (key: string | null): readonly Shape[] => shapesOf(scene, camera, SIZE, LOOK, { ...UNMARKED, ports: 'Complaint', drawn: { from, at: to, to: key } }, measure)
    const [free, there] = [drawnTo(null), drawnTo('Order')]
    const lineOf = (shapes: readonly Shape[]) => shapes.filter((shape) => shape.is === 'line').at(-1)
    expect(lineOf(free)).toMatchObject({ stroke: LOOK.accent, dash: [6, 4] })
    expect(lineOf(there)).toMatchObject({ stroke: LOOK.accent })
    expect(lineOf(there)).not.toHaveProperty('dash')
    expect(there.length).toBe(free.length + 1)
    // the beginnings of other lines are not in the way then
    expect(round(free)).toEqual([])
  })
  test('what only this person has changed has a sign that the others do not have', () => {
    const plain = sceneOf({ boxes: [box('a'), box('b')], lines: [] })
    const mine = sceneOf({ boxes: [box('a', { isMine: true }), box('b')], lines: [] })
    const count = (scene: Scene) => shapesOf(scene, fits(scene), SIZE, LOOK, UNMARKED, measure).length
    expect(count(mine)).toBe(count(plain) + 1)
  })
})
