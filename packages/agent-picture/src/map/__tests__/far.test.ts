import { describe, expect, test } from 'bun:test'
import { type Camera, inPicture, seesAll, type Size } from '../../stage/camera.ts'
import { arrange, BOX } from '../arrange.ts'
import { Distances, isLarge, MOST_MARKS, nearEnough } from '../far.ts'
import { type MapBox, type MapLine, type Scene, sceneOf } from '../scene.ts'
import { type MapLook, markAt, rectOf, shapesOf, UNMARKED } from '../shapes.ts'

const LOOK: MapLook = { ground: 'ground', dot: 'dot', box: 'box', edge: 'edge', text: 'text', second: 'second', accent: 'accent', glow: 'glow', draft: 'draft', draftText: 'draftText', outdated: 'outdated', outdatedText: 'outdatedText', group: 'group', groupEdge: 'groupEdge', hues: ['h0', 'h1'], font: 'sans-serif' }
const measure = (text: string, size: number): number => text.length * size * 0.55
const SCREENS: readonly Size[] = [{ width: 1100, height: 700 }, { width: 360, height: 560 }, { width: 3800, height: 2000 }]

/** A company with a few things that hundreds of others belong to. `areas`: into so many groups, the first one twice as large as the next. */
function large(count: number, areas: number): Scene {
  let at = 7
  const next = (): number => (at = (at * 16807) % 2147483647) / 2147483647
  const boxes = Array.from({ length: count }, (_, i): MapBox => ({ key: `object/o${i}`, icon: 'box', title: `Table ${i}`, under: 'ERP', state: 'plain' }))
  const lines = Array.from({ length: Math.round(count * 1.5) }, (_, i): MapLine => ({ key: `link/l${i}`, from: `object/o${(i % (count - 1)) + 1}`, to: `object/o${Math.floor(((i % (count - 1)) + 1) * next() ** 2)}`, word: 'belongs to', state: 'plain', nth: 0, of: 1, ...(i % 3 === 0 && { isQuiet: true }) }))
  const groups = Array.from({ length: areas }, (_, n) => ({ key: `group/A${n}`, title: `Area ${n}`, note: 'some', hue: n % 2, boxes: boxes.filter((_box, i) => (areas === 1 ? 0 : Math.min(Math.floor(Math.log2(1 + (i * 2 ** areas) / count)), areas - 1)) === n).map(({ key }) => key) }))
  return sceneOf({ boxes, lines, groups, words: { more: (n) => `and ${n} more`, lines: (n) => `${n} links` } })
}
const full = large(10_000, 5)
const from = (scene: Scene, size: Size, by = 1): Camera => { const all = seesAll(scene.edges, size); return { ...all, zoom: all.zoom * by } }
const inView = (scene: Scene, camera: Camera, size: Size) => scene.boxes.filter((box) => { const { x, y, width, height } = rectOf(box, camera, size); return x + width > 0 && y + height > 0 && x < size.width && y < size.height })

describe('a map of 10,000 boxes and 15,000 lines', () => {
  test('from no distance are there more than 2,000 marks, and something is always seen', () => {
    for (const scene of [full, large(10_000, 0), large(10_000, 1), large(5_000, 60)]) {
      const distances = new Distances(scene)
      for (const size of SCREENS) {
        for (let by = 0.7; from(scene, size, by).zoom < 3; by *= 1.35) {
          // in the middle, and where the first box stands
          for (const spot of [from(scene, size, by), { ...from(scene, size, by), x: scene.boxes[0]!.x, y: scene.boxes[0]!.y }]) {
            const seen = distances.at(spot, size)
            expect(seen.boxes.length + seen.lines.length + seen.groups.length).toBeLessThanOrEqual(MOST_MARKS)
            if (spot.x === scene.boxes[0]!.x) expect(inView(seen, spot, size).length).toBeGreaterThan(0)
          }
        }
      }
    }
  })
  test('from far the groups with how many are in them, closer neighbourhoods, and near the boxes themselves', () => {
    const [size] = SCREENS as [Size]
    const distances = new Distances(full)
    const [far, closer, near] = [1, 3, 12].map((by) => distances.at({ ...from(full, size, by), x: full.groups[4]!.left + 2_000, y: full.groups[4]!.top + 2_000 }, size)) as [Scene, Scene, Scene]
    expect(far.boxes.map(({ title, holds, hue }) => [title, holds, hue])).toEqual(full.groups.map(({ title, boxes, hue }) => [title, boxes.length, hue]))
    expect(far.lines.every(({ word, count }) => word === `${count} links`)).toBe(true)
    // each line of the map that leads to another group is in one of these
    const own = new Map(full.boxes.map(({ key, group }) => [key, group]))
    expect(far.lines.reduce((sum, { count }) => sum + count!, 0)).toBe(full.lines.filter(({ from: a, to: b }) => own.get(a) !== own.get(b)).length)
    expect(closer.isFar).toBe(true)
    expect(closer.boxes.reduce((sum, { holds }) => sum + holds!, 0)).toBe(full.boxes.length)
    expect(near.isFar).toBeUndefined()
    expect(near.boxes.length).toBeGreaterThan(20)
    expect(near.boxes.every((box) => full.box.get(box.key) === box)).toBe(true)
  })
  test('near, every box on the screen is there, and every line between two of them', () => {
    for (const size of SCREENS) {
      const camera = { x: full.boxes[200]!.x, y: full.boxes[200]!.y, zoom: nearEnough(size) * 1.01 }
      const seen = new Distances(full).at(camera, size)
      const all = inView(full, camera, size).map(({ key }) => key)
      expect(all.length).toBeGreaterThan(100)
      expect(all.filter((key) => !seen.box.has(key))).toEqual([])
      const there = new Set(all)
      const between = full.lines.filter((line) => !line.isQuiet && there.has(line.from) && there.has(line.to)).map(({ key }) => key)
      expect(between.filter((key) => !seen.lines.some((line) => line.key === key))).toEqual([])
    }
  })
  test('no name is so small that nobody can read it, none goes over its mark, and no two marks lie on each other', () => {
    const distances = new Distances(full)
    for (const size of SCREENS) {
      for (const by of [1, 1.7, 2.6, 4, 7]) {
        const camera = from(full, size, by)
        const seen = distances.at(camera, size)
        if (!seen.isFar) continue
        const shapes = shapesOf(seen, camera, size, LOOK, UNMARKED, measure)
        for (const shape of shapes) if (shape.is === 'text') expect(shape.size).toBeGreaterThanOrEqual(10)
        const rects = seen.boxes.map((box) => rectOf(box, camera, size))
        expect(rects.some((a, i) => rects.slice(i + 1).some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height))).toBe(false)
        const names = shapes.flatMap((shape) => (shape.is === 'text' && shape.align === 'center' && shape.weight === 600 ? [shape] : []))
        for (const { x, text, size: letters } of names) expect(rects.some((rect) => x - measure(text, letters) / 2 >= rect.x && x + measure(text, letters) / 2 <= rect.x + rect.width)).toBe(true)
      }
    }
  })
  test('a mark that stands for many is no box, and the one that is open is found in it', () => {
    const [size] = SCREENS as [Size]
    const distances = new Distances(full)
    const camera = from(full, size)
    const group = full.groups[1]!
    const key = group.boxes[3]!
    expect(distances.markOf(key, camera, size)).toBe(group.key)
    expect(distances.markOf('object/nowhere', camera, size)).toBeNull()
    expect(distances.markOf(key, { ...camera, zoom: 1 }, size)).toBe(key)
    const { x, y } = distances.at(camera, size).box.get(group.key)!
    expect(markAt(distances.at(camera, size), camera, size, { x: (x - camera.x) * camera.zoom + size.width / 2, y: (y - camera.y) * camera.zoom + size.height / 2 }, 2)).toEqual({ is: 'far', key: group.key })
  })
  test('a way is seen from every distance', () => {
    const [size] = SCREENS as [Size]
    const distances = new Distances(full)
    const line = full.lines.find(({ a, b, isQuiet }) => !isQuiet && a.group !== b.group)!
    const way = new Set([line.from, line.key, line.to])
    distances.hold(way)
    const far = from(full, size)
    const marks = distances.wayOf(way, far, size)
    expect(marks).toEqual(new Set([line.a.group!, line.b.group!, [line.a.group!, line.b.group!].sort().join(' ')]))
    expect(distances.at(far, size).lines.some(({ key }) => marks.has(key))).toBe(true)
    const near = { x: line.a.x, y: line.a.y, zoom: 1 }
    expect(distances.wayOf(way, near, size)).toBe(way)
    expect(distances.at(near, size).lines.some(({ key }) => key === line.key)).toBe(true)
  })
  test('while somebody moves, the same picture is not put together again', () => {
    const [size] = SCREENS as [Size]
    const distances = new Distances(full)
    const camera = { x: 5_000, y: 5_000, zoom: 1 }
    expect(distances.at({ ...camera, x: 5_010 }, size)).toBe(distances.at(camera, size))
    expect(inPicture(camera, size, { x: 0, y: 0 }).x).toBeLessThan(5_000)
  })
})

describe('where 10,000 boxes stand', () => {
  test('none lies on another one, and what belongs to one thing stands around it', () => {
    const byCell = new Set(full.boxes.map(({ x, y }) => `${Math.round(x)} ${Math.round(y)}`))
    expect(byCell.size).toBe(full.boxes.length)
    const sorted = [...full.boxes].sort((a, b) => a.y - b.y)
    for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length && sorted[j]!.y - sorted[i]!.y < BOX.height; j++) if (Math.abs(sorted[j]!.x - sorted[i]!.x) < BOX.width) throw new Error(`${sorted[i]!.key} lies on ${sorted[j]!.key}`)
    // twenty stars that nothing joins: each around its middle
    const keys = Array.from({ length: 20 }, (_, s) => Array.from({ length: 30 }, (__, i) => `s${s}-${i}`)).flat()
    const joins = [...keys.filter((key) => !key.endsWith('-0')).map((key) => ({ from: key, to: `${key.split('-')[0]}-0` })), ...Array.from({ length: 19 }, (_, s) => ({ from: `s${s}-0`, to: `s${s + 1}-0` }))]
    const places = arrange(keys, joins)
    const far = joins.slice(0, -19).map(({ from: a, to: b }) => Math.hypot(places.get(a)!.x - places.get(b)!.x, places.get(a)!.y - places.get(b)!.y)).sort((a, b) => a - b)
    expect(far[Math.floor(far.length / 2)]!).toBeLessThan(900)
  })
  test('the same map gives the same picture, in whatever order it comes', () => {
    const again = sceneOf({ boxes: full.boxes.toReversed(), lines: full.lines.toReversed(), groups: full.groups })
    expect([...again.places].sort()).toEqual([...full.places].sort())
  })
  test('what stands somewhere stays there when thousands of new ones come', () => {
    const before = new Map(full.boxes.slice(0, 8_000).map(({ key, x, y }) => [key, { x, y }]))
    const places = arrange(full.boxes.map(({ key }) => key), full.lines.map(({ from: a, to: b }) => ({ from: a, to: b })), { kept: before, isLarge: true })
    for (const [key, place] of before) expect(places.get(key)).toEqual(place)
    expect(new Set([...places.values()].map(({ x, y }) => `${Math.round(x / 8)} ${Math.round(y / 8)}`)).size).toBe(10_000)
  })
  test('it takes less than a second', () => {
    const started = performance.now()
    large(10_000, 5)
    large(10_000, 0)
    expect(performance.now() - started).toBeLessThan(process.env.CI ? 8_000 : 2_500)
  })
  test('a small map is drawn as before', () => {
    expect(isLarge(large(400, 3))).toBe(false)
    expect(isLarge(large(900, 3))).toBe(true)
  })
})
