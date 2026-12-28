/** Where the boxes and the lines of a map of connections stand (LNK-2): for 10, 60 and 200 connections, folded and unfolded. */
import { describe, expect, test } from 'bun:test'
import { CONNECTION_KINDS, type ConnectionKind } from '@nexgile/platform-client'
import { BOX_HEIGHT, BOX_WIDTH, COLUMN_OF, hits, KIND_ORDER, layoutMap, linePath, MAP_MARGIN, nextBox, pairs, type MapKey, type MapLayout, type MapThing, type MapTie } from '../map-layout'

/** A made-up map: the start, `count` things of kinds that belong around it, and ties as an answer has them. */
function world(count: number, startKind: ConnectionKind = 'criterion', seed = 1): { things: MapThing[]; ties: MapTie[]; start: string } {
  let state = seed
  const random = (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return (state >> 8) % below
  }
  const start = `${startKind}:start`
  const things: MapThing[] = [{ id: start, kind: startKind }]
  const ties: MapTie[] = []
  const kinds = CONNECTION_KINDS.filter((kind) => kind !== startKind)
  for (let i = 0; i < count; i++) {
    const kind = kinds[random(kinds.length)]!
    things.push({ id: `${kind}:${i}`, kind })
    ties.push(random(4) === 0 ? { from: things[random(things.length - 1)]!.id, to: `${kind}:${i}` } : { from: start, to: `${kind}:${i}` })
    // the work on a design, the code of a test: a thing may hang on two others
    if (random(3) === 0) ties.push({ from: `${kind}:${i}`, to: things[random(things.length - 1)]!.id })
  }
  return { things, ties, start }
}

const overlaps = (layout: MapLayout): string[] =>
  layout.boxes.flatMap((a, i) => layout.boxes.slice(i + 1).flatMap((b) => (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height ? [`${a.id} and ${b.id}`] : [])))
const throughBoxes = (layout: MapLayout): string[] => layout.lines.filter((line) => hits(line.points, layout.boxes, line)).map((line) => `${line.from} to ${line.to}`)

/** Lines that lie on each other for more than a point and have no box in common. */
function onEachOther(layout: MapLayout): string[] {
  const pieces = layout.lines.flatMap((line) => pairs(line.points).map(([a, b]) => ({ line, isFlat: a[1] === b[1], at: a[1] === b[1] ? a[1] : a[0], from: a[1] === b[1] ? Math.min(a[0], b[0]) : Math.min(a[1], b[1]), to: a[1] === b[1] ? Math.max(a[0], b[0]) : Math.max(a[1], b[1]) })))
  return pieces.flatMap((p, i) =>
    pieces.slice(i + 1).flatMap((q) => {
      const common = [p.line.from, p.line.to].some((id) => id === q.line.from || id === q.line.to)
      return !common && p.isFlat === q.isFlat && p.at === q.at && Math.min(p.to, q.to) - Math.max(p.from, q.from) > 1 ? [`${p.line.from}-${p.line.to} on ${q.line.from}-${q.line.to}`] : []
    }))
}

describe('the boxes', () => {
  for (const count of [0, 1, 6, 10, 60, 200]) {
    for (const width of [320, 448, 616, 900]) {
      test(`${count} connections at ${width} px: no two boxes overlap and no line runs through a box`, () => {
        for (const kind of ['criterion', 'spec', 'design', 'test', 'knowledge', 'theme', 'work_item', 'code'] as const) {
          for (const seed of [1, 7]) {
            const layout = layoutMap({ ...world(count, kind, seed), width })
            expect(layout.boxes).toHaveLength(count + 1)
            expect(overlaps(layout)).toEqual([])
            expect(throughBoxes(layout)).toEqual([])
            for (const b of layout.boxes) {
              expect(b.x).toBeGreaterThanOrEqual(MAP_MARGIN)
              expect(b.x + b.width).toBeLessThanOrEqual(layout.width - MAP_MARGIN)
              expect(b.y + b.height).toBeLessThanOrEqual(layout.height - MAP_MARGIN)
              expect(b.width).toBeGreaterThanOrEqual(BOX_WIDTH.min)
            }
          }
        }
      })
    }
  }

  test('each kind has its column, and stands there in the order of the work', () => {
    const layout = layoutMap({ ...world(200), width: 616 })
    for (const column of [0, 1, 2] as const) {
      const boxes = layout.boxes.filter((b) => b.column === column)
      expect(new Set(boxes.map((b) => b.x)).size).toBe(1)
      expect(boxes.every((b) => COLUMN_OF[b.kind] === column)).toBe(true)
      expect(boxes.map((b) => KIND_ORDER.indexOf(b.kind))).toEqual(boxes.map((b) => KIND_ORDER.indexOf(b.kind)).sort((x, y) => x - y))
    }
  })

  test('the map of the drawing: the meeting above, the theme below it, design, work and pull request under the requirement, tests and code beside them', () => {
    const things = (['criterion', 'knowledge', 'theme', 'design', 'work_item', 'pull_request', 'test', 'code'] as const).map((kind) => ({ id: kind, kind }))
    const layout = layoutMap({
      things,
      ties: [
        { from: 'criterion', to: 'knowledge' }, { from: 'criterion', to: 'theme' }, { from: 'criterion', to: 'design' }, { from: 'design', to: 'work_item' },
        { from: 'work_item', to: 'pull_request' }, { from: 'criterion', to: 'test' }, { from: 'test', to: 'code' },
      ],
      start: 'criterion',
      width: 616,
    })
    const at = Object.fromEntries(layout.boxes.map((b) => [b.id, b]))
    expect(at.knowledge!.y).toBeLessThan(at.criterion!.y)
    expect(at.theme!.y).toBeGreaterThan(at.criterion!.y + BOX_HEIGHT)
    expect([at.design!.y, at.work_item!.y, at.pull_request!.y]).toEqual([1, 2, 3].map((n) => at.criterion!.y + n * 100))
    expect(at.test!.y).toBe(at.design!.y)
    expect(at.code!.y).toBe(at.work_item!.y)
    // straight down, or with one bend: no line of it needs more
    expect(Object.fromEntries(layout.lines.map((l) => [`${l.from} ${l.to}`, l.points.length - 2]))).toEqual({
      'criterion knowledge': 1, 'criterion theme': 1, 'criterion design': 0, 'design work_item': 0, 'work_item pull_request': 0, 'criterion test': 1, 'test code': 0,
    })
    expect(layout.width).toBeLessThanOrEqual(616)
  })

  test('nothing jumps: a new thing of another column leaves every box where it was, a new one at the end of its kind moves only what is below', () => {
    const { things, ties, start } = world(10)
    const before = layoutMap({ things: [...things, { id: 'knowledge:x', kind: 'knowledge' }], ties, start, width: 616 })
    const after = layoutMap({ things: [...things, { id: 'knowledge:x', kind: 'knowledge' }, { id: 'test:new', kind: 'test' }], ties: [...ties, { from: start, to: 'test:new' }], start, width: 616 })
    const at = new Map(after.boxes.map((b) => [b.id, b]))
    const isBelow = (id: string) => at.get(id)!.column === 2 && at.get(id)!.y > at.get('test:new')!.y
    expect(before.boxes.filter((b) => !isBelow(b.id)).map((b) => [b.id, b.x, b.y])).toEqual(before.boxes.filter((b) => !isBelow(b.id)).map((b) => [b.id, at.get(b.id)!.x, at.get(b.id)!.y]))
  })

  test('no box stands beside the thing itself', () => {
    for (const kind of ['criterion', 'knowledge', 'test'] as const) {
      const layout = layoutMap({ ...world(60, kind), width: 616 })
      const start = layout.boxes.find((b) => b.id === `${kind}:start`)!
      expect(layout.boxes.filter((b) => b !== start && b.y < start.y + start.height && start.y < b.y + b.height)).toEqual([])
    }
  })
})

describe('the lines', () => {
  test('each pair of boxes has one line, from the edge of one to the edge of the other', () => {
    const { things, ties, start } = world(60)
    const layout = layoutMap({ things, ties: [...ties, ...ties.map(({ from, to }) => ({ from: to, to: from })), { from: start, to: 'code:gone' }, { from: start, to: start }], start, width: 616 })
    const wanted = new Set(ties.filter((t) => t.from !== t.to).map((t) => [t.from, t.to].sort().join(' ')))
    expect(layout.lines.map((l) => [l.from, l.to].sort().join(' ')).sort()).toEqual([...wanted].sort())
    const at = new Map(layout.boxes.map((b) => [b.id, b]))
    for (const line of layout.lines) {
      const ends = [line.points[0]!, line.points.at(-1)!]
      for (const id of [line.from, line.to]) {
        const b = at.get(id)!
        expect(ends.some(([x, y]) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height && (x === b.x || x === b.x + b.width || y === b.y || y === b.y + b.height))).toBe(true)
      }
      for (const [a, b] of pairs(line.points)) expect(a[0] === b[0] || a[1] === b[1]).toBe(true)
      expect(line.points.length).toBeLessThanOrEqual(6)
    }
  })

  test('two lines that have no box in common never lie on each other', () => {
    for (const count of [6, 10, 60]) for (const kind of ['criterion', 'spec', 'test', 'knowledge'] as const) for (const seed of [1, 2, 3]) expect(onEachOther(layoutMap({ ...world(count, kind, seed), width: 616 }))).toEqual([])
    // seldom enough that it takes many maps to meet one where a line has to go another way
    for (let seed = 1; seed <= 150; seed++) expect(onEachOther(layoutMap({ ...world(14, 'work_item', seed), width: 616 }))).toEqual([])
  })

  test('a line is drawn with round bends, and with none where it is straight', () => {
    expect(linePath([[0, 0], [0, 20]])).toBe('M0 0L0 20')
    expect(linePath([[0, 0], [20, 0], [20, 20]])).toBe('M0 0L15 0Q20 0 20 5L20 20')
    // a short piece has room for a small bend only
    expect(linePath([[0, 0], [4, 0], [4, 20]])).toBe('M0 0L2 0Q4 0 4 5L4 20')
  })
})

describe('the arrow keys', () => {
  const reach = (layout: MapLayout, start: string): Set<string> => {
    const seen = new Set([start])
    const todo = [start]
    for (let id = todo.pop(); id !== undefined; id = todo.pop())
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const) {
        const next = nextBox(layout, id, key)
        if (next !== null && !seen.has(next)) todo.push(next), seen.add(next)
      }
    return seen
  }
  test('every box can be reached from the start', () => {
    for (const count of [0, 1, 10, 60, 200]) for (const kind of ['criterion', 'test', 'theme'] as const) {
      const layout = layoutMap({ ...world(count, kind), width: 616 })
      expect(reach(layout, `${kind}:start`).size).toBe(count + 1)
    }
  })
  test('left and right go along a line, up and down through the column, and stop at the edge', () => {
    const things: MapThing[] = [{ id: 's', kind: 'criterion' }, { id: 'd', kind: 'design' }, { id: 't1', kind: 'test' }, { id: 't2', kind: 'test' }, { id: 'k', kind: 'knowledge' }]
    const layout = layoutMap({ things, ties: [{ from: 's', to: 'd' }, { from: 'd', to: 't2' }, { from: 's', to: 't1' }], start: 's', width: 616 })
    const go = (from: string, key: MapKey) => nextBox(layout, from, key)
    expect(go('d', 'ArrowRight')).toBe('t2')
    expect(go('s', 'ArrowRight')).toBe('t1')
    expect(go('t2', 'ArrowLeft')).toBe('d')
    // no line goes there: the nearest one
    expect(go('s', 'ArrowLeft')).toBe('k')
    expect(go('k', 'ArrowLeft')).toBeNull()
    expect(go('t1', 'ArrowRight')).toBeNull()
    expect([go('s', 'ArrowDown'), go('d', 'ArrowUp'), go('d', 'ArrowDown'), go('s', 'ArrowUp')]).toEqual(['d', 's', null, null])
    expect([go('t1', 'End'), go('t2', 'End'), go('t2', 'Home'), go('t1', 'Home')]).toEqual(['t2', null, 't1', null])
    // the box that had the focus is gone
    expect(go('gone', 'ArrowDown')).toBe('k')
  })
})
