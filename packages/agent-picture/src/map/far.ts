/**
 * A picture with thousands of boxes, from where somebody looks at it now (GRF-5): from far away its groups with how many are in them, closer neighbourhoods, each with the name of the box that
 * has the most lines, and near enough the boxes themselves. Each time it is a small scene like any other one, of what is on the screen and a little around it, so drawing it and finding
 * what lies under a point take as long as in a small map. Never more than `MOST_MARKS` are in one. Pure.
 */
import { type Camera, type Edges, inPicture, type Size } from '../stage/camera.ts'
import { BOX, CELL, QUARTER } from './arrange.ts'
import { ABOVE, LARGE, PAD, type Scene, type SceneBox, type SceneGroup, type SceneLine } from './scene.ts'

/** Boxes, groups and lines together. */
export const MOST_MARKS = 2_000
const MOST_GROUPS = 100
const MOST_BOXES = 1_100
const MOST_LINES = MOST_MARKS - MOST_BOXES - MOST_GROUPS
/** More lines than these between neighbourhoods say nothing. */
const FAR_LINES = 120
/** Boxes are shown as soon as so many cells of the grid fit on the screen, and no box is narrower than a few pixels. */
const CELLS = 1_000
const LEAST_ZOOM = 0.12
/** A neighbourhood, and how wide it is on the screen at least: then its name can be read. */
const WIDE = QUARTER.columns * CELL.width
const HIGH = QUARTER.rows * CELL.height
const READ = 110
/** A group that fills so much of the screen is looked into. */
const FILLS = 0.75

export const isLarge = ({ boxes, lines, groups }: Pick<Scene, 'boxes' | 'lines' | 'groups'>): boolean => boxes.length > LARGE || boxes.length + lines.length + groups.length > MOST_MARKS
/** From here on the boxes themselves are seen. */
export const nearEnough = ({ width, height }: Size): number => Math.max(Math.sqrt((width * height) / (CELL.width * CELL.height * CELLS)), LEAST_ZOOM)

/** One distance: in which mark each box is, and the scene of these marks. */
interface Level {
  scene: Scene
  /** The key of a box, and that of its mark. */
  of: ReadonlyMap<string, string>
}

export class Distances {
  private readonly levels = new Map<string, Level>()
  private readonly cells = new Map<string, SceneBox[]>()
  private readonly linesAt = new Map<string, SceneLine[]>()
  private readonly parts = new Map<string, Scene>()
  private readonly widest: number
  /** Boxes and lines of a way that somebody has asked for: they are never the ones for which there is no room. */
  private held: ReadonlySet<string> = new Set()
  private wayBefore: { way: ReadonlySet<string>; level: Level; marks: ReadonlySet<string> } | null = null

  constructor(private readonly scene: Scene) {
    for (const box of scene.boxes) put(this.cells, cellOf(box.x, box.y), box)
    for (const line of scene.lines) for (const key of new Set([line.from, line.to])) put(this.linesAt, key, line)
    this.widest = Math.max(0, ...scene.groups.map(({ width }) => width))
  }

  hold(way: ReadonlySet<string>): void {
    if (way === this.held || (way.size === 0 && this.held.size === 0)) return
    this.held = way
    this.parts.clear()
  }
  /** What is seen from here. The same object as long as nothing else has to be drawn. */
  at(camera: Camera, size: Size): Scene {
    const level = this.levelAt(camera, size)
    return level === null ? this.near(camera, size) : level.scene
  }
  /** Null: the boxes themselves. */
  private levelAt({ zoom }: Camera, size: Size): Level | null {
    if (zoom >= nearEnough(size)) return null
    let by = 1
    while (WIDE * by * zoom < READ) by *= 2
    if (by > 1 && this.scene.groups.length > 1 && this.widest * zoom < FILLS * size.width) return this.level('groups', () => this.byGroups())
    return this.level(`${by}`, () => this.byQuarters(by))
  }
  private level(name: string, make: () => Level): Level {
    const there = this.levels.get(name)
    if (there) return there
    const made = make()
    this.levels.set(name, made)
    return made
  }

  /** The mark that stands for a box or for a line from here. The same key when the boxes themselves are seen. */
  markOf(key: string | null, camera: Camera, size: Size): string | null {
    const level = this.levelAt(camera, size)
    return key === null || level === null || level.scene.box.has(key) ? key : (level.of.get(key) ?? null)
  }
  /** The marks and the lines between them on which this way goes. */
  wayOf(way: ReadonlySet<string>, camera: Camera, size: Size): ReadonlySet<string> {
    const level = this.levelAt(camera, size)
    if (level === null || way.size === 0) return way
    if (this.wayBefore?.way === way && this.wayBefore.level === level) return this.wayBefore.marks
    const marks = new Set([...way].flatMap((key) => level.of.get(key) ?? []))
    for (const { key, from, to } of this.scene.lines) if (way.has(key)) marks.add(pairOf(level.of.get(from)!, level.of.get(to)!))
    this.wayBefore = { way, level, marks }
    return marks
  }

  // --- Near: the boxes on the screen, and the lines that end at one of them ------------------------------------------------------------------------

  private near(camera: Camera, size: Size): Scene {
    const [from, to] = [inPicture(camera, size, { x: 0, y: 0 }), inPicture(camera, size, { x: size.width, y: size.height })]
    // what is a little beside the screen is there too, so that it is not put together anew for each step
    const [c0, c1] = [Math.floor((from.x - BOX.width) / WIDE), Math.floor((to.x + BOX.width) / WIDE)]
    const [r0, r1] = [Math.floor((from.y - BOX.height) / HIGH), Math.floor((to.y + BOX.height) / HIGH)]
    const name = `${c0} ${c1} ${r0} ${r1}`
    const there = this.parts.get(name)
    if (there) return there
    let boxes: SceneBox[] = []
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) boxes.push(...(this.cells.get(`${c} ${r}`) ?? []))
    // somebody has put them nearer to each other than they stand by themselves: those in the middle of the screen count
    if (boxes.length > MOST_BOXES) boxes = boxes.sort((a, b) => Math.hypot(a.x - camera.x, a.y - camera.y) - Math.hypot(b.x - camera.x, b.y - camera.y)).slice(0, MOST_BOXES)
    boxes.sort((a, b) => (a.key < b.key ? -1 : 1))
    const box = new Map(boxes.map((one) => [one.key, one]))
    const rank = ({ key, from: a, to: b, isQuiet }: SceneLine): number => (this.held.has(key) ? 0 : (box.has(a) && box.has(b) ? 1 : 3) + (isQuiet ? 1 : 0))
    const lines = [...new Set(boxes.flatMap(({ key }) => this.linesAt.get(key) ?? []))].sort((a, b) => rank(a) - rank(b) || (a.key < b.key ? -1 : 1)).slice(0, MOST_LINES)
    const edges = { left: c0 * WIDE, right: (c1 + 1) * WIDE, top: r0 * HIGH, bottom: (r1 + 1) * HIGH }
    const groups = this.scene.groups.filter((group) => isOn(group, edges)).slice(0, MOST_GROUPS)
    const part: Scene = { ...this.scene, boxes, lines, groups, box }
    if (this.parts.size >= 8) this.parts.delete(this.parts.keys().next().value!)
    this.parts.set(name, part)
    return part
  }

  // --- Far: one mark for many boxes ------------------------------------------------------------------------------------------------------------

  private byGroups(): Level {
    const marks: SceneBox[] = this.scene.groups.map((group) => farMark(group.key, group.title, group.note ?? '', group.boxes.length, apart(group), group.hue))
    const grouped = new Map(this.scene.groups.flatMap(({ key, boxes }) => boxes.map((box) => [box, key] as const)))
    // a box in no group stands for itself
    const alone = this.scene.boxes.filter(({ key }) => !grouped.has(key)).slice(0, MOST_BOXES - marks.length)
    for (const { key } of alone) grouped.set(key, key)
    return this.made([...marks.slice(0, MOST_GROUPS), ...alone], grouped, [], true)
  }
  /** Each group in tiles of its own, `by` neighbourhoods wide and high. */
  private byQuarters(by: number): Level {
    const [wide, high] = [WIDE * by, HIGH * by]
    const { left, top, right, bottom } = this.scene.edges
    const ground: Ground = { left, top, width: right - left, height: bottom - top }
    const grounds = new Map(this.scene.groups.map((group): [string, Ground] => [group.key, { left: group.left + PAD, top: group.top + ABOVE, width: group.width - 2 * PAD, height: group.height - ABOVE - PAD }]))
    const tiles = new Map<string, { boxes: SceneBox[]; c: number; r: number; on: Ground }>()
    const of = new Map<string, string>()
    for (const box of this.scene.boxes) {
      const on = (box.group === null ? undefined : grounds.get(box.group)) ?? ground
      // what is less than half a one at the end belongs to the one before it
      const [c, r] = [nth(box.x - on.left, wide, on.width), nth(box.y - on.top, high, on.height)]
      const key = `quarter/${by}/${c}/${r}/${box.group ?? ''}`
      const tile = tiles.get(key) ?? { boxes: [], c, r, on }
      tile.boxes.push(box)
      tiles.set(key, tile)
      of.set(box.key, key)
    }
    const marks = [...tiles].sort(([, a], [, b]) => b.boxes.length - a.boxes.length).slice(0, MOST_BOXES).map(([key, { boxes, c, r, on }]) => {
      const first = boxes.reduce((best, box) => (box.lines > best.lines ? box : best))
      const [x, y] = [side(c, wide, on.width), side(r, high, on.height)]
      const under = boxes.length > 1 ? (this.scene.words?.more(boxes.length - 1) ?? `+ ${boxes.length - 1}`) : first.under
      return farMark(key, first.title, under, boxes.length, { left: on.left + x.from, top: on.top + y.from, width: x.long, height: y.long }, boxes.every(({ hue }) => hue === first.hue) ? first.hue : undefined)
    })
    return this.made(marks, of, this.scene.groups, false)
  }
  private made(boxes: SceneBox[], of: Map<string, string>, groups: SceneGroup[], isCounted: boolean): Level {
    const box = new Map(boxes.map((one) => [one.key, one]))
    const counts = new Map<string, { a: SceneBox; b: SceneBox; count: number }>()
    for (const { from, to } of this.scene.lines) {
      const [a, b] = [box.get(of.get(from) ?? ''), box.get(of.get(to) ?? '')]
      if (!a || !b || a === b) continue
      const key = pairOf(a.key, b.key)
      const there = counts.get(key)
      if (there) there.count++
      else counts.set(key, { a, b, count: 1 })
    }
    for (const { a, b, count } of counts.values()) { a.lines += count; b.lines += count }
    const lines = [...counts].sort(([a, one], [b, other]) => other.count - one.count || (a < b ? -1 : 1)).slice(0, FAR_LINES).map(([key, { a, b, count }]): SceneLine => ({
      key, from: a.key, to: b.key, a, b, state: 'plain', isQuiet: true, nth: 0, of: 1, count, ...(isCounted && { word: this.scene.words?.lines(count) ?? String(count) }),
    }))
    return { of, scene: { ...this.scene, boxes, lines, groups, box, isFar: true } }
  }
}

interface Ground { left: number; top: number; width: number; height: number }
const sides = (long: number, all: number): number => Math.max(Math.round(all / long), 1)
const nth = (at: number, long: number, all: number): number => Math.min(Math.max(Math.floor(at / long), 0), sides(long, all) - 1)
/** From where to where a tile goes, with a little room before the next one. */
function side(at: number, long: number, all: number): { from: number; long: number } {
  const isLast = at === sides(long, all) - 1
  return { from: at * long, long: isLast ? Math.max(all - at * long, 0) : long * 0.9 }
}
/** From far away the room between two groups is too narrow for what is said of the lines between them. */
function apart({ left, top, width, height }: Ground): Ground {
  const by = Math.min(width, height) * 0.05
  return { left: left + by, top: top + by, width: width - 2 * by, height: height - 2 * by }
}
const put = <T>(to: Map<string, T[]>, key: string, value: T): void => void (to.get(key)?.push(value) ?? to.set(key, [value]))
const cellOf = (x: number, y: number): string => `${Math.floor(x / WIDE)} ${Math.floor(y / HIGH)}`
const pairOf = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`)
const isOn = ({ left, top, width, height }: SceneGroup, edges: Edges): boolean => left < edges.right && left + width > edges.left && top < edges.bottom && top + height > edges.top
function farMark(key: string, title: string, under: string, holds: number, { left, top, width, height }: { left: number; top: number; width: number; height: number }, hue: number | undefined): SceneBox {
  return { key, icon: 'layers', title, under, state: 'plain', holds, x: left + width / 2, y: top + height / 2, width, height, most: height, lines: 0, group: null, from: { x: 0, y: 0 }, ...(hue !== undefined && { hue }) }
}
