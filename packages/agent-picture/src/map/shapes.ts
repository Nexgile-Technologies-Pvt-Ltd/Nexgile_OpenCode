/**
 * The company map as a list of shapes (GRF-1): what somebody sees from where they look at it now. The canvas of the page, the saved picture, the
 * file as SVG and the print are all made of this list, so they show the same. Pure: how wide a text is says whoever draws it.
 *
 * Coming closer: below 1 a box becomes smaller and its text with it, until only its name is left, and then only the names of the boxes with the
 * most lines, written over the picture. Above 1 the text stays, and the box has room for what is in it.
 */
import { type Camera, inPicture, onScreen, type Point, type Size } from '../stage/camera.ts'
import type { IconName } from './icons.ts'
import { BOX } from './arrange.ts'
import { ABOVE, asideOf, BETWEEN, type MapState, type Scene, type SceneBox, type SceneGroup, type SceneLine } from './scene.ts'

export type Shape =
  | { is: 'dots'; x: number; y: number; gap: number; fill: string }
  | { is: 'rect'; x: number; y: number; width: number; height: number; r: number; fill?: string; stroke?: string; wide?: number; dash?: readonly number[] }
  | { is: 'line'; points: readonly [Point, Point, Point]; stroke: string; wide: number; dash?: readonly number[] }
  | { is: 'head'; at: Point; angle: number; size: number; fill: string }
  | { is: 'text'; x: number; y: number; text: string; size: number; weight: number; fill: string; align: 'left' | 'center' }
  | { is: 'icon'; x: number; y: number; size: number; name: IconName; stroke: string }

/** The colours and letters of the page. */
export interface MapLook {
  ground: string
  dot: string
  box: string
  edge: string
  text: string
  second: string
  accent: string
  /** Around the box that is open. */
  glow: string
  draft: string
  draftText: string
  outdated: string
  outdatedText: string
  group: string
  groupEdge: string
  /** `SceneBox.hue` and `SceneGroup.hue` name one of them. */
  hues: readonly string[]
  font: string
}
export interface MapMarked {
  /** The key of a box or of a line. */
  chosen: string | null
  pointed: string | null
  /** More boxes and lines that are shown strongly, such as a way from one to another. */
  way: ReadonlySet<string>
  /** A box that somebody holds, and where. */
  held: { key: string; at: Point } | null
  /** The box from whose border somebody can draw a line to another one. */
  ports: string | null
  /** The line that somebody draws: from where, to where, and the box that it has reached. */
  drawn: { from: Point; at: Point; to: string | null } | null
}
export const UNMARKED: MapMarked = { chosen: null, pointed: null, way: new Set(), held: null, ports: null, drawn: null }
/** How wide a text is in pixels. */
export type Measure = (text: string, size: number, weight: number) => number

const TITLE = 14
const UNDER = 12
const WORD = 12
/** Of a name over the picture that would not fit otherwise. */
const SMALL = 11
/** No text is smaller than this: then it is left out. */
const LEAST = 9
/** From here on a line has its word, and below it the names of the large ones stand over the picture. */
const NEAR = 0.5
const NAMES = 0.42
/** Smaller than this, no name fits between the boxes: those of a few large ones lie over them. */
const TINY = 0.2
const FEW_NAMES = 40
/** Boxes that are nearer to each other than this were put there by somebody: the picture itself leaves more room. */
const ONTO = 24
/** From here on a box shows what is in it. */
export const OPENS = 1.25
const ROW = 17
const HEAD = 62

const edgeOf = (state: MapState, look: MapLook): string => (state === 'draft' ? look.draft : state === 'outdated' ? look.outdated : look.edge)
/** A line on the way from one box to another is this much wider: more than the lines of an open box, which are strong too. */
const ON_WAY = 2.6
const DASH: Record<MapState, readonly number[] | undefined> = { plain: undefined, draft: [5, 4], outdated: [2, 3] }

/** How high a box is from here, in units of the picture. */
export function heightAt(box: Pick<SceneBox, 'height' | 'most' | 'rows'>, zoom: number): number {
  if (zoom <= OPENS || !box.rows?.length) return box.height
  const open = Math.min((zoom - OPENS) / 0.35, 1)
  const wanted = Math.min((HEAD + box.rows.length * ROW + 10) / zoom, box.most)
  return box.height + Math.max(wanted - box.height, 0) * open
}
const spotOf = (box: SceneBox, { held }: MapMarked): Point => (held?.key === box.key ? held.at : box)

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
/** The box on the screen. */
export function rectOf(box: SceneBox, camera: Camera, size: Size, marked: MapMarked = UNMARKED): Rect {
  const { x, y } = onScreen(camera, size, spotOf(box, marked))
  const [width, height] = [box.width * camera.zoom, heightAt(box, camera.zoom) * camera.zoom]
  return { x: x - width / 2, y: y - height / 2, width, height }
}

/** How a line goes, from edge to edge: with a point that bends it when there are several between the same two, or a box is in the way. Null: the boxes lie on each other. */
export function wayOf(line: SceneLine, zoom: number, marked: MapMarked = UNMARKED): [Point, Point, Point] | null {
  const [a, b] = [spotOf(line.a, marked), spotOf(line.b, marked)]
  const [ha, hb] = [heightAt(line.a, zoom), heightAt(line.b, zoom)]
  if (line.a === line.b) {
    // to itself: a loop at the right upper corner
    const [right, top] = [a.x + line.a.width / 2, a.y - ha / 2]
    const out = 40 + line.nth * 14
    return [{ x: right - 34, y: top }, { x: right + out, y: top - out }, { x: right, y: top + Math.min(ha, 34) }]
  }
  const [x, y] = [b.x - a.x, b.y - a.y]
  const long = Math.hypot(x, y)
  if (long < 1) return null
  const aside = asideOf(line)
  const middle = { x: (a.x + b.x) / 2 - (y / long) * aside, y: (a.y + b.y) / 2 + (x / long) * aside }
  const from = leaves(a, line.a.width, ha, middle)
  const to = leaves(b, line.b.width, hb, middle)
  if ((to.x - from.x) * x + (to.y - from.y) * y <= 0) return null
  return [from, aside === 0 ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : middle, to]
}
/** Where a line to a point leaves the box. */
function leaves(box: Point, width: number, height: number, to: Point): Point {
  const [x, y] = [to.x - box.x, to.y - box.y]
  const by = Math.min(x === 0 ? Infinity : width / 2 / Math.abs(x), y === 0 ? Infinity : height / 2 / Math.abs(y), 1)
  return { x: box.x + x * by, y: box.y + y * by }
}
/** A point of the line, `part` from 0 to 1. */
export function alongAt([from, middle, to]: readonly [Point, Point, Point], part: number): Point {
  const back = 1 - part
  return { x: back * back * from.x + 2 * back * part * middle.x + part * part * to.x, y: back * back * from.y + 2 * back * part * middle.y + part * part * to.y }
}

/** Its first letter is one of a script that is written from right to left: so "…" and a number stand at the side where a reader expects them. */
export const isFromRight = (text: string): boolean => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(text)

/** As much of a text as fits, with "…" when something is left out. */
export function cut(text: string, width: number, measure: (text: string) => number): string {
  if (measure(text) <= width) return text
  const parts = [...text]
  let [least, most] = [0, parts.length]
  while (least < most) {
    const middle = Math.ceil((least + most) / 2)
    if (measure(`${parts.slice(0, middle).join('').trimEnd()}…`) <= width) least = middle
    else most = middle - 1
  }
  return least === 0 ? '' : `${parts.slice(0, least).join('').trimEnd()}…`
}
/** A text in one or two lines, broken where both are about as long. `least`: a shorter one stays as it is. */
function inTwo(word: string, least = 15): string[] {
  const parts = word.split(/\s+/)
  if (word.length <= least || parts.length === 1) return [word]
  let best = 1
  const long = (at: number): number => Math.max(parts.slice(0, at).join(' ').length, parts.slice(at).join(' ').length)
  for (let at = 2; at < parts.length; at++) if (long(at) < long(best)) best = at
  return [parts.slice(0, best).join(' '), parts.slice(best).join(' ')]
}

interface WordPlace {
  line: SceneLine
  /** The middle, in the picture. */
  x: number
  y: number
  text: string[]
  size: number
}
const isApart = (a: Rect, b: Rect): boolean => a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height
/** What is taken already, in cells, so that nobody compares everything with everything. */
class Room {
  private readonly taken = new Map<string, Rect[]>()
  constructor(private readonly cell: number) {}
  private cells({ x, y, width, height }: Rect): string[] {
    const names: string[] = []
    for (let c = Math.floor(x / this.cell); c <= Math.floor((x + width) / this.cell); c++) for (let r = Math.floor(y / this.cell); r <= Math.floor((y + height) / this.cell); r++) names.push(`${c} ${r}`)
    return names
  }
  take(rect: Rect): void {
    for (const name of this.cells(rect)) (this.taken.get(name) ?? this.taken.set(name, []).get(name)!).push(rect)
  }
  /** What lies there already. */
  over(rect: Rect): Rect[] {
    return [...new Set(this.cells(rect).flatMap((name) => this.taken.get(name) ?? []))].filter((other) => !isApart(rect, other))
  }
  /** `own`: what may lie there. */
  isFree(rect: Rect, ...own: ReadonlyArray<Rect | undefined>): boolean {
    return this.cells(rect).every((name) => (this.taken.get(name) ?? []).every((other) => own.includes(other) || isApart(rect, other)))
  }
}

/**
 * Where the words of the lines stand. None lies on a box or on another word: a word goes along its line until it is free, and is left out when it is
 * nowhere. It counts all lines and not only those on the screen, so that no word jumps while somebody moves the picture.
 */
export function wordsOf(scene: Scene, zoom: number, marked: MapMarked, measure: Measure): WordPlace[] {
  const isStrong = ({ key, from, to }: SceneLine): boolean => key === marked.chosen || from === marked.chosen || to === marked.chosen || marked.way.has(key) || key === marked.pointed
  // from far away only a few lines are left, and their word is a number
  const isNear = zoom >= NEAR || scene.isFar === true
  const size = Math.max(Math.min(WORD * zoom, WORD), 10)
  // a word has its size on the screen, so from far away it covers much of the picture: the cells grow with it, and it always lies in a few of them
  const room = new Room(160 / Math.min(zoom, 1))
  const lines = scene.lines.filter((line) => line.word && (isNear || isStrong(line)))
  if (lines.length === 0) return []
  for (const box of scene.boxes) {
    const { x, y } = spotOf(box, marked)
    const height = heightAt(box, zoom)
    room.take({ x: x - box.width / 2, y: y - height / 2, width: box.width, height })
  }
  const words: WordPlace[] = []
  for (const line of [...lines].sort((a, b) => Number(isStrong(b)) - Number(isStrong(a)))) {
    const way = wayOf(line, zoom, marked)
    if (!way) continue
    const wide = (text: string): number => measure(text, size, 450)
    const text = inTwo(line.word!).map((part) => cut(part, 170, wide))
    const [width, height] = [(Math.max(...text.map(wide)) + 10) / zoom, (text.length * (size + 2) + 4) / zoom]
    for (const part of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]) {
      const { x, y } = alongAt(way, part)
      const rect = { x: x - width / 2, y: y - height / 2, width, height }
      if (!room.isFree(rect)) continue
      room.take(rect)
      words.push({ line, x, y, text, size })
      break
    }
  }
  return words
}

interface NameText {
  text: string[]
  size: number
  width: number
  height: number
}
/** `width` and `height`: of what is seen of its box, which is never less than the box itself. */
interface NamePlace extends NameText {
  /** So far beside the middle of its box: it stays in the group of its box, and in the picture. */
  aside: number
  box: SceneBox
  /** With the room around it. */
  rect: Rect
}
/** How the name of a box can stand there: as it is, in two lines, or cut. It is the same from everywhere, so it is worked out once. */
const waysToWrite = new WeakMap<Scene, { measure: Measure; names: Map<string, NameText[]> }>()
function writtenAs(scene: Scene, title: string, measure: Measure): NameText[] {
  let known = waysToWrite.get(scene)
  if (known?.measure !== measure) waysToWrite.set(scene, (known = { measure, names: new Map() }))
  const before = known.names.get(title)
  if (before) return before
  const as = (lines: readonly string[], size: number, most: number): NameText[] => {
    const text = lines.map((line) => cut(line, most, (one) => measure(one, size, 600)))
    // two letters and "…" say nothing
    if (text.some((line, i) => line !== lines[i] && line.length < 5)) return []
    return [{ text, size, width: Math.max(...text.map((line) => measure(line, size, 600))) + 10, height: text.length * (size + 1.5) + 6 }]
  }
  const two = inTwo(title, 10)
  const ways = [...as([title], UNDER, 150), ...(two.length > 1 ? as(two, SMALL, 104) : []), ...as([title], SMALL, 78), ...as([title], SMALL, 52)]
  known.names.set(title, ways)
  return ways
}
/**
 * From far away: the names of the boxes, those with the most lines first. None lies on another name, on the head of a group or on another box, as long as the
 * boxes are not tiny: a long one is broken into two lines or cut, and is left out when there is no room for that either.
 */
function namesOf(scene: Scene, zoom: number, measure: Measure): NamePlace[] {
  const sorted = [...scene.boxes].sort((a, b) => b.lines - a.lines || (a.key < b.key ? -1 : 1)).slice(0, 400)
  const room = new Room(120)
  for (const group of scene.groups) { const { pad, letters, title, note } = headTexts(group, zoom, measure); room.take({ x: group.left * zoom, y: group.top * zoom - over(zoom), width: pad + letters + 4 + title.width + note.width, height: highOfHead(zoom) }) }
  const rects = new Map(zoom < TINY ? [] : scene.boxes.map((box) => [box.key, { x: (box.x - box.width / 2) * zoom, y: (box.y - box.height / 2) * zoom, width: box.width * zoom, height: box.height * zoom }]))
  const boxRects = new Set(rects.values())
  for (const rect of boxRects) room.take(rect)
  // somebody moved one box onto another: the name of the larger one is written all the same, or nobody knew either
  const onto = new Map(scene.boxes.flatMap(({ key }) => {
    const rect = rects.get(key)
    const near = rect ? room.over({ x: rect.x - ONTO * zoom, y: rect.y - ONTO * zoom, width: rect.width + 2 * ONTO * zoom, height: rect.height + 2 * ONTO * zoom }).filter((other) => other !== rect && boxRects.has(other)) : []
    return near.length > 0 ? [[key, near] as const] : []
  }))
  const names = new Map<string, NamePlace>()
  const frames = new Map(scene.groups.map(({ key, left, width }) => [key, { from: left * zoom + 3, to: (left + width) * zoom - 3 }]))
  const all = { from: scene.edges.left * zoom - 8, to: scene.edges.right * zoom + 8 }
  const frameOf = ({ group }: SceneBox): { from: number; to: number } => (group !== null && frames.get(group)) || all
  /** Over the middle of its box, or as far beside it as the box goes. */
  const asidesOf = (box: SceneBox, wide: number): number[] => {
    const { from, to } = frameOf(box)
    const [left, most] = [box.x * zoom - wide / 2, Math.max((wide - box.width * zoom) / 2, 0)]
    const first = Math.max(Math.min(left < from ? from - left : left + wide > to ? to - left - wide : 0, most), -most)
    return [first, ...[most, -most].filter((aside) => aside !== first && left + aside >= from && left + aside + wide <= to)]
  }
  /** The first way for which there is room. Nobody else has to go for it. */
  const write = (box: SceneBox, ways: readonly NameText[]): void => {
    const [ownBox, ownName] = [rects.get(box.key), names.get(box.key)?.rect]
    const { from, to } = frameOf(box)
    const short = ways.filter(({ width }) => width <= to - from)
    for (const way of short.length > 0 ? short : ways) for (const aside of asidesOf(box, way.width)) {
      const rect = { x: box.x * zoom + aside - way.width / 2 - 2, y: box.y * zoom - way.height / 2 - 1, width: way.width + 4, height: way.height + 2 }
      if (!room.isFree(rect, ownBox, ownName, ...(onto.get(box.key) ?? []))) continue
      room.take(rect)
      names.set(box.key, { box, rect, aside, ...way })
      return
    }
  }
  const isTiny = zoom < TINY
  // first as many as there is room for, each as short as it can be, and then the large ones as long as they can be
  if (!isTiny) for (const box of sorted) write(box, writtenAs(scene, box.title, measure).slice(-1))
  for (const box of sorted) {
    write(box, writtenAs(scene, box.title, measure))
    if (isTiny && names.size === FEW_NAMES) break
  }
  // a short name has the frame of its box, which is then seen once and not as two
  return [...names.values()].map((name) => ({ ...name, width: Math.max(name.width, name.box.width * zoom), height: Math.max(name.height, name.box.height * zoom) }))
}

/** What is worked out once for a picture that only moves. */
interface Kept {
  name: string
  way: ReadonlySet<string>
  words: WordPlace[]
  names: NamePlace[]
}
const kept = new WeakMap<Scene, Kept>()
function textsOf(scene: Scene, zoom: number, marked: MapMarked, measure: Measure): Kept {
  const name = `${zoom} ${marked.chosen} ${marked.pointed} ${marked.held ? `${marked.held.at.x} ${marked.held.at.y}` : ''}`
  const before = kept.get(scene)
  if (before?.name === name && before.way === marked.way) return before
  const now = { name, way: marked.way, words: wordsOf(scene, zoom, marked, measure), names: [...namesAt(scene, zoom, measure).values()] }
  kept.set(scene, now)
  return now
}
const keptNames = new WeakMap<Scene, { zoom: number; measure: Measure; names: ReadonlyMap<string, NamePlace> }>()
/** From so far away that a box is no more than its name: where the names stand. It does not depend on what is marked. */
function namesAt(scene: Scene, zoom: number, measure: Measure): ReadonlyMap<string, NamePlace> {
  const before = keptNames.get(scene)
  if (before?.zoom === zoom && before.measure === measure) return before.names
  const names = new Map(zoom < NAMES && !scene.isFar ? namesOf(scene, zoom, measure).map((name) => [name.box.key, name] as const) : [])
  keptNames.set(scene, { zoom, measure, names })
  return names
}
/** What is seen of a box from here, in the picture: itself, and its name where that is wider. */
export function spanOf(scene: Scene, box: SceneBox, zoom: number, measure: Measure): Rect {
  const [width, height] = [box.width, heightAt(box, zoom)]
  const name = namesAt(scene, zoom, measure).get(box.key)
  const [left, right, half] = [Math.min(-width / 2, name ? (name.aside - name.width / 2) / zoom : 0), Math.max(width / 2, name ? (name.aside + name.width / 2) / zoom : 0), Math.max(height, name ? name.height / zoom : 0) / 2]
  return { x: box.x + left, y: box.y - half, width: right - left, height: 2 * half }
}

/** Everything that is seen from here, in the order in which it lies over each other. */
export function shapesOf(scene: Scene, camera: Camera, size: Size, look: MapLook, marked: MapMarked, measure: Measure): Shape[] {
  const { zoom } = camera
  const shapes: Shape[] = []
  const isSeen = ({ x, y, width, height }: Rect): boolean => x < size.width + 20 && y < size.height + 20 && x + width > -20 && y + height > -20
  let gap = 24 * zoom
  while (gap < 16) gap *= 2
  while (gap > 40) gap /= 2
  const zero = onScreen(camera, size, { x: 0, y: 0 })
  shapes.push({ is: 'dots', x: ((zero.x % gap) + gap) % gap, y: ((zero.y % gap) + gap) % gap, gap, fill: look.dot })
  for (const group of scene.groups) shapes.push(...groupShapes(group, camera, size, look, marked, measure))
  const isStrong = ({ key, from, to }: SceneLine): boolean => key === marked.chosen || from === marked.chosen || to === marked.chosen || marked.way.has(key) || key === marked.pointed
  const strong: Shape[] = []
  for (const line of scene.lines) {
    const way = wayOf(line, zoom, marked)
    if (!way) continue
    const points = way.map((point) => onScreen(camera, size, point)) as unknown as [Point, Point, Point]
    const [left, top] = [Math.min(...points.map(({ x }) => x)), Math.min(...points.map(({ y }) => y))]
    if (!isSeen({ x: left, y: top, width: Math.max(...points.map(({ x }) => x)) - left, height: Math.max(...points.map(({ y }) => y)) - top })) continue
    const isMarked = isStrong(line)
    const stroke = line.state === 'plain' ? (isMarked ? look.accent : look.edge) : edgeOf(line.state, look)
    const to = isMarked ? strong : shapes
    const dash = DASH[line.state]
    const wide = line.count === undefined ? (line.isQuiet ? 1 : 1.5) * Math.min(Math.max(zoom, 0.45), 1.2) : 0.6 + Math.log10(line.count) * (line.word === undefined ? 0.7 : 1)
    to.push({ is: 'line', points, stroke, wide: wide * (marked.way.has(line.key) ? ON_WAY : isMarked ? 1.6 : 1), ...(dash && { dash }) })
    if (!line.isQuiet && zoom >= 0.35) to.push({ is: 'head', at: points[2], angle: Math.atan2(points[2].y - points[1].y, points[2].x - points[1].x), size: 7 * Math.min(Math.max(zoom, 0.6), 1.2), fill: stroke })
  }
  shapes.push(...strong)
  const { words, names } = textsOf(scene, zoom, marked, measure)
  for (const { line, x, y, text, size: letters } of words) {
    const at = onScreen(camera, size, { x, y })
    const width = Math.max(...text.map((one) => measure(one, letters, 450))) + 8
    const height = text.length * (letters + 2) + 2
    const rect = { x: at.x - width / 2, y: at.y - height / 2, width, height }
    if (!isSeen(rect)) continue
    const isInGroup = scene.groups.some((group) => x > group.left && y > group.top && x < group.left + group.width && y < group.top + group.height)
    shapes.push({ is: 'rect', ...rect, r: Math.min(height / 2, 8), fill: isInGroup ? look.group : look.ground })
    const fill = line.state === 'draft' ? look.draftText : line.state === 'outdated' ? look.outdatedText : isStrong(line) ? look.accent : look.second
    text.forEach((one, i) => shapes.push({ is: 'text', x: at.x, y: rect.y + 1 + (i + 0.5) * (letters + 2), text: one, size: letters, weight: 450, fill, align: 'center' }))
  }
  const last: Shape[] = []
  const add = (box: SceneBox, some: readonly Shape[]): void => { (box.key === marked.chosen || box.key === marked.held?.key ? last : shapes).push(...some) }
  const named = new Set(names.map(({ box }) => box))
  for (const box of scene.boxes) {
    const rect = rectOf(box, camera, size, marked)
    if (named.has(box) || !isSeen(rect)) continue
    add(box, scene.isFar && box.holds !== undefined ? farShapes(box, rect, look, marked, measure) : boxShapes(box, rect, zoom, look, marked, measure))
  }
  // those with a name over them come last: it is wider than some of them
  for (const name of names) {
    const { x, y } = onScreen(camera, size, spotOf(name.box, marked))
    const rect = { x: x + name.aside - name.width / 2, y: y - name.height / 2, width: name.width, height: name.height }
    if (isSeen(rect)) add(name.box, boxShapes(name.box, rect, zoom, look, marked, measure, name))
  }
  shapes.push(...last)
  return [...shapes, ...drawnShapes(scene, camera, size, look, marked)]
}

const PORT = 5
/** What is seen of a box on the screen: from far away only its name. Null: there was no room for it. */
function seenOf(scene: Scene, box: SceneBox, camera: Camera, size: Size): Rect | null {
  if (camera.zoom >= NAMES) return rectOf(box, camera, size)
  const name = keptNames.get(scene)?.names.get(box.key)
  if (!name) return null
  const { x, y } = onScreen(camera, size, box)
  return { x: x + name.aside - name.width / 2, y: y - name.height / 2, width: name.width, height: name.height }
}
/** Where a line can begin at this box: in the middle of each side, and of a small one at its two ends, where they cover no word. */
export function portsOf(scene: Scene, box: SceneBox, camera: Camera, size: Size): Point[] {
  const rect = box.holds === undefined ? seenOf(scene, box, camera, size) : null
  if (!rect) return []
  const [left, right, top, bottom, x, y] = [rect.x, rect.x + rect.width, rect.y, rect.y + rect.height, rect.x + rect.width / 2, rect.y + rect.height / 2]
  return [{ x: right, y }, { x: left, y }, ...(rect.height < 8 * PORT ? [] : [{ x, y: top }, { x, y: bottom }])].map((at) => inPicture(camera, size, at))
}
/** The beginnings of a line that is not there yet, and the line that somebody draws. */
function drawnShapes(scene: Scene, camera: Camera, size: Size, look: MapLook, { ports, drawn, held }: MapMarked): Shape[] {
  const shapes: Shape[] = []
  const box = drawn === null && held === null && ports !== null ? scene.box.get(ports) : undefined
  const r = camera.zoom < NAMES ? PORT - 1 : PORT
  for (const port of box ? portsOf(scene, box, camera, size) : []) {
    const { x, y } = onScreen(camera, size, port)
    shapes.push({ is: 'rect', x: x - r, y: y - r, width: 2 * r, height: 2 * r, r, fill: look.box, stroke: look.accent, wide: 2 })
  }
  if (drawn === null) return shapes
  const target = drawn.to === null ? undefined : scene.box.get(drawn.to)
  const seen = target && (seenOf(scene, target, camera, size) ?? rectOf(target, camera, size))
  if (seen) { const { x, y, width, height } = seen; shapes.push({ is: 'rect', x: x - 3, y: y - 3, width: width + 6, height: height + 6, r: 13, stroke: look.accent, wide: 2 }) }
  const [a, b] = [onScreen(camera, size, drawn.from), onScreen(camera, size, drawn.at)]
  shapes.push({ is: 'line', points: [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b], stroke: look.accent, wide: 2, ...(!target && { dash: [6, 4] }) })
  return [...shapes, { is: 'head', at: b, angle: Math.atan2(b.y - a.y, b.x - a.x), size: 9, fill: look.accent }]
}

/** The name of a group is never smaller than it can be read. From far away the frame grows upwards for it, into what is free between two groups, so that it lies on no box. */
const HEAD_LEAST = 20
const highOfHead = (zoom: number): number => Math.max(40 * zoom, HEAD_LEAST)
/** From there a box has its name over it, which is higher than the box is. */
const HALF_NAME = 12
const over = (zoom: number): number => Math.min(Math.max(HEAD_LEAST + HALF_NAME - (ABOVE + BOX.height / 2) * zoom, 0), BETWEEN * zoom * 0.8)
/** The strip with the name of a group, on the screen: a press there folds the group. */
export function headOf(group: SceneGroup, camera: Camera, size: Size): Rect {
  const { x, y } = onScreen(camera, size, { x: group.left, y: group.top })
  return { x, y: y - over(camera.zoom), width: group.width * camera.zoom, height: highOfHead(camera.zoom) }
}
/** What stands in the head of a group from here. */
function headTexts(group: SceneGroup, zoom: number, measure: Measure): { pad: number; letters: number; title: { text: string; width: number }; note: { text: string; width: number } } {
  const letters = Math.max(Math.min(15 * zoom, 15), 11)
  const pad = Math.max(16 * Math.min(zoom, 1), 6)
  const width = group.width * zoom
  const text = cut(group.title, width - 2 * pad - letters - 6, (one) => measure(one, letters, 600))
  const title = { text, width: measure(text, letters, 600) }
  const note = group.note ?? ''
  const noteWide = note ? measure(note, letters, 400) + 10 : 0
  const hasNote = note !== '' && pad * 2 + letters + 6 + title.width + noteWide <= width
  return { pad, letters, title, note: hasNote ? { text: note, width: noteWide } : { text: '', width: 0 } }
}
function groupShapes(group: SceneGroup, camera: Camera, size: Size, look: MapLook, marked: MapMarked, measure: Measure): Shape[] {
  const { x, y, width, height: head } = headOf(group, camera, size)
  const near = Math.min(camera.zoom, 1)
  const { pad, letters, title, note } = headTexts(group, camera.zoom, measure)
  const isLit = marked.pointed === group.key
  const middle = y + head / 2 + 2 * near
  const hue = group.hue === undefined ? undefined : look.hues[group.hue]
  return [
    { is: 'rect', x, y, width, height: group.height * camera.zoom + over(camera.zoom), r: Math.max(18 * near, 4), fill: look.group, stroke: isLit ? look.accent : look.groupEdge, wide: 1 },
    ...(hue ? [{ is: 'rect', x: x + 1, y: middle - letters / 2 - 2, width: 3, height: letters + 4, r: 1.5, fill: hue } as const] : []),
    { is: 'icon', x: x + pad - 2, y: middle - letters / 2 - 1, size: letters + 2, name: 'fold', stroke: isLit ? look.accent : look.second },
    { is: 'text', x: x + pad + letters + 4, y: middle, text: title.text, size: letters, weight: 600, fill: look.text, align: 'left' },
    ...(note.text ? [{ is: 'text', x: x + pad + letters + 4 + title.width + 10, y: middle, text: note.text, size: letters, weight: 400, fill: look.second, align: 'left' } as const] : []),
  ]
}

/** One that stands for many: its name in the middle, and under it how many there are. */
function farShapes(box: SceneBox, rect: Rect, look: MapLook, marked: MapMarked, measure: Measure): Shape[] {
  const isChosen = box.key === marked.chosen
  const isLit = isChosen || box.key === marked.pointed || marked.way.has(box.key)
  // a whole group says its name louder than a neighbourhood
  const size = Math.max(Math.min(rect.height * 0.2, rect.width * 0.09, rect.width > 260 ? 18 : 14), SMALL)
  const r = Math.min(14, rect.height / 4)
  const shapes: Shape[] = []
  if (isChosen) shapes.push({ is: 'rect', x: rect.x - 3, y: rect.y - 3, width: rect.width + 6, height: rect.height + 6, r: r + 3, stroke: look.glow, wide: 4 })
  shapes.push({ is: 'rect', ...rect, r, fill: look.box, stroke: isLit ? look.accent : look.edge, wide: isLit ? 1.8 : 1 })
  const hue = box.hue === undefined ? undefined : look.hues[box.hue]
  if (hue) shapes.push({ is: 'rect', x: rect.x + 1, y: rect.y + r, width: 4, height: Math.max(rect.height - 2 * r, 4), r: 2, fill: hue })
  const room = rect.width - 20
  const under = Math.max(size * 0.8, 10)
  const title = inTwo(box.title, 12).map((part) => cut(part, room, (one) => measure(one, size, 600)))
  const lines = rect.height >= title.length * size * 1.2 + under + 8 ? title : [cut(box.title, room, (one) => measure(one, size, 600))]
  const hasUnder = rect.height >= lines.length * size * 1.2 + under + 6
  const high = lines.length * size * 1.2 + (hasUnder ? under * 1.3 : 0)
  const [x, top] = [rect.x + rect.width / 2, rect.y + (rect.height - high) / 2]
  lines.forEach((text, i) => text && shapes.push({ is: 'text', x, y: top + (i + 0.5) * size * 1.2, text, size, weight: 600, fill: look.text, align: 'center' }))
  if (hasUnder) shapes.push({ is: 'text', x, y: top + lines.length * size * 1.2 + under * 0.65, text: cut(box.under, room, (one) => measure(one, under, 400)), size: under, weight: 400, fill: look.second, align: 'center' })
  return shapes
}

/** `name`: from far away a box is no more than that, in the middle of `rect`. */
function boxShapes(box: SceneBox, rect: Rect, zoom: number, look: MapLook, marked: MapMarked, measure: Measure, name?: NameText): Shape[] {
  const isChosen = box.key === marked.chosen
  const isLit = isChosen || box.key === marked.pointed || marked.way.has(box.key) || box.key === marked.held?.key
  const scale = Math.min(Math.max(zoom, 0.3), 1)
  const r = name ? 6 : 10 * scale
  const stroke = isLit ? look.accent : edgeOf(box.state, look)
  const dash = DASH[box.state]
  const shapes: Shape[] = []
  if (isChosen) shapes.push({ is: 'rect', x: rect.x - 3, y: rect.y - 3, width: rect.width + 6, height: rect.height + 6, r: r + 3, stroke: look.glow, wide: 4 })
  // a folded group looks like a stack
  if (box.holds !== undefined) for (const by of [6, 3]) shapes.push({ is: 'rect', x: rect.x + by * scale, y: rect.y + by * scale, width: rect.width, height: rect.height, r, fill: look.box, stroke, wide: 1 })
  shapes.push({ is: 'rect', ...rect, r, fill: look.box, stroke, wide: isLit ? 1.8 : name ? 1 : 1.3 * Math.max(scale, 0.6), ...(dash && { dash: dash.map((part) => (name ? part / 2 + 1 : part * Math.max(scale, 0.5))) }) })
  const hue = box.hue === undefined ? undefined : look.hues[box.hue]
  const strip = Math.max(4 * scale, 2)
  if (hue) shapes.push({ is: 'rect', x: rect.x + 1, y: rect.y + Math.min(r, rect.height / 4), width: strip, height: rect.height - 2 * Math.min(r, rect.height / 4), r: strip / 2, fill: hue })
  const dot = 11 * Math.max(scale, 0.6)
  if (box.isMine) shapes.push({ is: 'rect', x: rect.x + rect.width - dot * 0.6, y: rect.y - dot * 0.4, width: dot, height: dot, r: dot / 2, fill: look.accent, stroke: look.box, wide: 2 })
  if (name) {
    const high = name.size + 1.5
    const [x, top] = [rect.x + rect.width / 2, rect.y + (rect.height - name.text.length * high) / 2]
    name.text.forEach((line, i) => shapes.push({ is: 'text', x, y: top + (i + 0.5) * high, text: line, size: name.size, weight: 600, fill: look.text, align: 'center' }))
    return shapes
  }
  const pad = 11 * Math.min(zoom, 1.1)
  const title = zoom >= 0.8 ? TITLE * Math.min(zoom, 1.1) : Math.min(Math.max(TITLE * zoom, 11), rect.height * 0.56)
  if (title < LEAST) return shapes
  const under = Math.max(UNDER * Math.min(zoom, 1.05), 10)
  const hasUnder = box.under !== '' && box.height * zoom >= title + under + 10
  const icon = title + 1
  const hasIcon = rect.width > 100
  const room = rect.width - 2 * pad - (hasIcon ? icon + 6 : 0)
  // a box that has become higher keeps its head above
  const head = Math.min(rect.height, box.height * Math.min(zoom, OPENS))
  const middle = rect.y + head / 2
  const y = hasUnder ? middle - under * 0.62 : middle
  const x = rect.x + pad
  if (hasIcon) shapes.push({ is: 'icon', x, y: y - icon / 2, size: icon, name: box.icon, stroke: look.accent })
  const called = cut(box.title, room, (one) => measure(one, title, 600))
  if (called) shapes.push({ is: 'text', x: x + (hasIcon ? icon + 6 : 0), y, text: called, size: title, weight: 600, fill: look.text, align: 'left' })
  if (hasUnder) shapes.push({ is: 'text', x, y: middle + title * 0.66, text: cut(box.under, rect.width - 2 * pad, (one) => measure(one, under, 400)), size: under, weight: 400, fill: look.second, align: 'left' })
  const rows = box.rows ?? []
  const fits = Math.floor((rect.height - head - 8) / ROW)
  if (fits <= 0 || rows.length === 0) return shapes
  const shown = rows.length > fits ? [...rows.slice(0, fits - 1), `+ ${rows.length - fits + 1}`] : rows
  shown.forEach((row, i) => shapes.push({ is: 'text', x, y: rect.y + head + 4 + (i + 0.5) * ROW, text: cut(row, rect.width - 2 * pad, (one) => measure(one, UNDER, 400)), size: UNDER, weight: 400, fill: look.second, align: 'left' }))
  return shapes
}

// --- What lies under a point ------------------------------------------------------------------------------------------------------------------

/** `far`: it stands for many, and a press on it comes closer. */
export type MapMark = { is: 'box'; key: string } | { is: 'far'; key: string } | { is: 'line'; key: string } | { is: 'group'; key: string }
export const isSameMark = (a: MapMark | null, b: MapMark | null): boolean => a?.is === b?.is && a?.key === b?.key

/** `slack`: so many pixels beside it still mean it. */
export function markAt(scene: Scene, camera: Camera, size: Size, at: Point, slack: number): MapMark | null {
  const point = inPicture(camera, size, at)
  const wide = slack / camera.zoom
  // the smallest distance counts, so that a finger between two boxes means the nearer one
  let best: { mark: MapMark; far: number } | null = null
  const names = camera.zoom < NAMES ? (kept.get(scene)?.names ?? []) : []
  for (const { box, aside, width, height } of names) {
    const { x, y } = onScreen(camera, size, box)
    if (Math.abs(at.x - x - aside) <= width / 2 && Math.abs(at.y - y) <= height / 2) return { is: 'box', key: box.key }
  }
  for (const box of scene.boxes) {
    const height = heightAt(box, camera.zoom)
    const far = Math.max(Math.abs(point.x - box.x) - box.width / 2, Math.abs(point.y - box.y) - height / 2, 0)
    if (far <= wide && (!best || far < best.far)) best = { mark: { is: scene.isFar && box.holds !== undefined ? 'far' : 'box', key: box.key }, far }
  }
  if (best) return best.mark
  const near = (slack + 4) / camera.zoom
  for (const line of scene.lines) {
    if (line.isQuiet || line.count !== undefined) continue
    const way = wayOf(line, camera.zoom)
    if (!way) continue
    if (point.x < Math.min(way[0].x, way[1].x, way[2].x) - near || point.x > Math.max(way[0].x, way[1].x, way[2].x) + near || point.y < Math.min(way[0].y, way[1].y, way[2].y) - near || point.y > Math.max(way[0].y, way[1].y, way[2].y) + near) continue
    let before = way[0]
    for (let i = 1; i <= 12; i++) {
      const next = alongAt(way, i / 12)
      const far = fromPiece(point, before, next)
      if (far <= near && (!best || far < best.far)) best = { mark: { is: 'line', key: line.key }, far }
      before = next
    }
  }
  if (best) return best.mark
  const group = scene.groups.find((one) => {
    const head = headOf(one, camera, size)
    return at.x >= head.x && at.x <= head.x + head.width && at.y >= head.y && at.y <= head.y + head.height
  })
  return group ? { is: 'group', key: group.key } : null
}
function fromPiece(point: Point, from: Point, to: Point): number {
  const [x, y] = [to.x - from.x, to.y - from.y]
  const part = Math.min(Math.max(((point.x - from.x) * x + (point.y - from.y) * y) / (x * x + y * y || 1), 0), 1)
  return Math.hypot(point.x - from.x - part * x, point.y - from.y - part * y)
}
