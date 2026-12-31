/**
 * The picture of the map (MAP-2) before it is drawn: how large each box is with its words, what is written on which line, and where
 * everything stands. Pure, with a `Measure` for the letters, so the same picture is drawn on the page and saved as a file.
 *
 * What a box shows says its kind, not only its colour: somebody who uses the system is a pill, a store has a round foot, a system of
 * others a dashed border, a group a second border behind it. An open part holds its pieces, laid out like the map itself.
 *
 * DGN-4: the features on a box stand under its words as chips, in at most `CHIP_ROWS` rows; what has no room is one chip with a number.
 */
import { IN_PART, layoutMap, type LayoutArrow, type LayoutItem, type Point, type Rect } from './map-layout'
import type { ShownArrow, ShownItem, ShownMap } from './map-model'
import type { BoxSign } from './map-states'
import { isRightToLeft, linesOf, type Font, type Measure } from './map-text'

export const NAME: Font = { size: 14, weight: 600 }
export const LINE: Font = { size: 13, weight: 400 }
/** What the code calls it, below its name. */
export const CALLED: Font = { size: 11.5, weight: 400 }
export const STATE: Font = { size: 12.5, weight: 500 }
export const WORD: Font = { size: 12, weight: 400 }
export const CHIP: Font = { size: 11.5, weight: 500 }
export const LINE_HEIGHT = { name: 19, called: 15, line: 18, state: 18, word: 15 } as const
/** A box is as wide as its words need, between these; all of a column are as wide as the widest, so that they stand in line. */
const WIDTH = { part: [132, 188], features: [160, 228], piece: [180, 252] } as const
type Widths = readonly [least: number, most: number]
const WORD_WIDTH = 128
export const PAD = 14
/** The sign "Do not touch" before its words, and the room after it. */
export const MARK = { size: 13, gap: 5 } as const
/** A pill has less room at its corners. */
const PAD_PILL = 24
/** A chip, the room at its two ends and between two, and the dot of one with something open, with the room after it. */
export const CHIPS = { height: 20, pad: 8, gap: 5, row: 24, above: 5, dot: 5, afterDot: 4 } as const
const CHIP_ROWS = 3
const NAME_LINES = 4
const WORD_LINES = 2

/** The words of a box, as the page says them. */
export interface BoxWords {
  name: string
  /** What the code calls it, when that is another name. */
  called: string | null
  line: string | null
  state: BoxSign | null
  /** That things in its code must not be touched (MAP-5). */
  mark: string | null
  /** Its features (DGN-4), and what a chip says that stands for the ones without room. */
  chips?: ChipWords | undefined
}
export interface ChipWords {
  items: ReadonlyArray<{ id: string; words: string; isOpen: boolean }>
  /** Is among those that are shown, whatever is folded. */
  first: string | null
  more(count: number): string
}
export interface SceneChip extends Rect {
  /** The feature; null for the ones without room. */
  id: string | null
  words: string
  isOpen: boolean
}

export type BoxShape = 'person' | 'part' | 'store' | 'outside' | 'group' | 'open'

export interface SceneBox extends Rect {
  id: string
  item: ShownItem
  shape: BoxShape
  /** Inside the open part. */
  isInside: boolean
  name: string[]
  called: string[]
  line: string[]
  state: (BoxWords['state'] & { width: number }) | null
  mark: { words: string; width: number } | null
  /** From the corner of the box. */
  chips: SceneChip[]
  isRightToLeft: boolean
}
export interface SceneArrow {
  from: string
  to: string
  points: readonly Point[]
  words: (Rect & { lines: string[] }) | null
}
export interface Scene {
  width: number
  height: number
  /** An open part stands before its pieces. */
  boxes: SceneBox[]
  arrows: SceneArrow[]
}

export const shapeOf = (item: ShownItem): BoxShape => {
  if (item.is === 'group') return 'group'
  if (item.inside && item.inside.length > 0) return 'open'
  const { kind } = item.box
  return kind === 'person' || kind === 'store' || kind === 'outside' ? kind : 'part'
}
export const padOf = (shape: BoxShape): number => (shape === 'person' ? PAD_PILL : PAD)

interface Sized {
  item: ShownItem
  shape: BoxShape
  words: BoxWords
  name: string[]
  called: string[]
  line: string[]
  chips: SceneChip[]
  width: number
  height: number
  inside: { boxes: SceneBox[]; arrows: SceneArrow[]; top: number } | null
}

/**
 * The chips in a room, row under row. One that is wider than the room ends in "…". Of more than fit, the last place is for the number of the others.
 */
export function chipsIn({ items, first, more }: ChipWords, room: number, measure: Measure): SceneChip[] {
  const widthOfChip = (words: string, isOpen: boolean) => Math.min(room, Math.ceil(measure(words, CHIP)) + 2 * CHIPS.pad + (isOpen ? CHIPS.dot + CHIPS.afterDot : 0))
  const chipOf = ({ id, words, isOpen }: { id: string | null; words: string; isOpen: boolean }): SceneChip => {
    const [own = ''] = linesOf(words, room - 2 * CHIPS.pad - (isOpen ? CHIPS.dot + CHIPS.afterDot : 0), CHIP, measure, 1)
    return { id, words: own, isOpen, x: 0, y: 0, width: widthOfChip(own, isOpen), height: CHIPS.height }
  }
  /** Where they stand; null when they need more rows than there are. */
  const placed = (chips: readonly SceneChip[]): SceneChip[] | null => {
    let [x, row] = [0, 0]
    const out: SceneChip[] = []
    for (const chip of chips) {
      if (x > 0 && x + chip.width > room) [x, row] = [0, row + 1]
      if (row >= CHIP_ROWS) return null
      out.push({ ...chip, x, y: row * CHIPS.row })
      x += chip.width + CHIPS.gap
    }
    return out
  }
  // no more than this has room, however short they are
  const most = CHIP_ROWS * Math.max(1, Math.floor(room / (2 * CHIPS.pad)))
  const all = items.length <= most ? placed(items.map(chipOf)) : null
  if (all) return all
  const at = first === null ? -1 : items.findIndex((i) => i.id === first)
  for (let count = Math.min(most, items.length - 1); count > 0; count--) {
    const shown = at < count ? items.slice(0, count) : [items[at]!, ...items.slice(0, count - 1)]
    const own = placed([...shown.map(chipOf), chipOf({ id: null, words: more(items.length - count), isOpen: items.some((i) => i.isOpen && !shown.includes(i)) })])
    if (own) return own
  }
  return placed([chipOf({ id: null, words: more(items.length), isOpen: items.some((i) => i.isOpen) })]) ?? []
}
const heightOfChips = (chips: readonly SceneChip[]): number => (chips.length === 0 ? 0 : CHIPS.above + Math.max(...chips.map((c) => c.y)) + CHIPS.height)

/** How wide a box would be with each of its texts on one line. */
function widthOf(item: ShownItem, [least, most]: Widths, wordsOf: (item: ShownItem) => BoxWords, measure: Measure): number {
  const shape = shapeOf(item)
  if (shape === 'open') return least
  const { name, called, line, state, mark, chips } = wordsOf(item)
  // chips stand beside each other
  if (chips && chips.items.length > 0) return most
  const words = Math.max(measure(name, NAME), called === null ? 0 : measure(called, CALLED), line === null ? 0 : measure(line, LINE), state ? measure(state.words, STATE) : 0, mark === null ? 0 : measure(mark, STATE) + MARK.size + MARK.gap)
  return Math.min(most, Math.max(least, Math.ceil(words) + 2 * padOf(shape) + 2))
}

function sizeOf(item: ShownItem, width: number, wordsOf: (item: ShownItem) => BoxWords, arrows: readonly ShownArrow[], measure: Measure): Sized {
  const [shape, words] = [shapeOf(item), wordsOf(item)]
  const written = (room: number, beside = 0) => ({
    name: linesOf(words.name, room - beside, NAME, measure, NAME_LINES),
    called: words.called === null ? [] : linesOf(words.called, room, CALLED, measure),
    // a line is at most as long as the platform gives it: all of it is shown
    line: words.line === null ? [] : linesOf(words.line, room, LINE, measure),
  })
  const heightOf = (text: { name: string[]; called: string[]; line: string[] }) => text.name.length * LINE_HEIGHT.name + text.called.length * LINE_HEIGHT.called + text.line.length * LINE_HEIGHT.line + (words.mark === null ? 0 : LINE_HEIGHT.state)
  if (shape !== 'open') {
    const text = written(width - 2 * padOf(shape))
    const chips = words.chips ? chipsIn(words.chips, width - 2 * padOf(shape), measure) : []
    return { item, shape, words, ...text, chips, width, height: heightOf(text) + (words.state ? LINE_HEIGHT.state : 0) + heightOfChips(chips) + 2 * (PAD - 1) + (shape === 'store' ? 6 : 0), inside: null }
  }
  const pieces = item.is === 'box' ? item.inside! : []
  const ids = new Set(pieces.map((p) => p.id))
  const inner = sceneOf(pieces, arrows.filter((a) => ids.has(a.from) && ids.has(a.to)), WIDTH.piece, wordsOf, measure, true)
  const wide = inner.width + 2 * PAD
  // its state stands beside its name
  const chip = words.state ? measure(words.state.words, STATE) + 2 * 8 + 10 : 0
  const text = written(wide - 2 * PAD, chip)
  const chips = words.chips ? chipsIn(words.chips, wide - 2 * PAD, measure) : []
  const top = PAD + heightOf(text) + heightOfChips(chips) + 12
  return { item, shape, words, ...text, chips, width: wide, height: top + inner.height + PAD, inside: { boxes: inner.boxes, arrows: inner.arrows, top } }
}

function sceneOf(items: readonly ShownItem[], arrows: readonly ShownArrow[], widths: Widths, wordsOf: (item: ShownItem) => BoxWords, measure: Measure, isInside: boolean): Scene {
  const columns = new Map([...Map.groupBy(items, (i) => i.place.column)].map(([column, all]) => [column, Math.max(...all.map((i) => widthOf(i, widths, wordsOf, measure)))]))
  const sized = new Map(items.map((item) => [item.id, sizeOf(item, columns.get(item.place.column)!, wordsOf, arrows, measure)]))
  const layoutItems = [...sized.values()].map((s): LayoutItem => ({ id: s.item.id, place: s.item.place, width: s.width, height: s.height, ...(s.inside ? { inside: s.inside.boxes.map((b) => ({ id: b.id, x: PAD + b.x, y: s.inside!.top + b.y, width: b.width, height: b.height })) } : {}) }))
  const lines = new Map<string, string[]>()
  const layoutArrows = arrows.map((a): LayoutArrow => {
    if (a.word === null) return { from: a.from, to: a.to, words: null }
    const own = linesOf(a.word, WORD_WIDTH, WORD, measure, WORD_LINES)
    lines.set(`${a.from}\n${a.to}`, own)
    return { from: a.from, to: a.to, words: { width: Math.ceil(Math.max(...own.map((l) => measure(l, WORD)))) + 4, height: own.length * LINE_HEIGHT.word + 1 } }
  })
  const layout = isInside ? layoutMap(layoutItems, layoutArrows, IN_PART) : layoutMap(layoutItems, layoutArrows)
  const boxes = layout.boxes.flatMap((at): SceneBox[] => {
    const { item, shape, words, name, called, line, chips, inside } = sized.get(at.id)!
    const box: SceneBox = { id: at.id, x: at.x, y: at.y, width: at.width, height: at.height, item, shape, isInside, name, called, line, state: words.state && { ...words.state, width: Math.ceil(measure(words.state.words, STATE)) }, mark: words.mark === null ? null : { words: words.mark, width: Math.ceil(measure(words.mark, STATE)) }, chips: chipsAt(chips, at.width, shape, isRightToLeft(words.name), chipsTop({ shape, name, called, line, state: words.state, mark: words.mark })), isRightToLeft: isRightToLeft(words.name) }
    return [box, ...(inside?.boxes ?? []).map((p) => ({ ...p, x: p.x + at.x + PAD, y: p.y + at.y + inside!.top }))]
  })
  const innerArrows = layout.boxes.flatMap((at) => {
    const { inside } = sized.get(at.id)!
    const [dx, dy] = [at.x + PAD, at.y + (inside?.top ?? 0)]
    return (inside?.arrows ?? []).map((a): SceneArrow => ({ ...a, points: a.points.map(([x, y]) => [x + dx, y + dy] as const), words: a.words && { ...a.words, x: a.words.x + dx, y: a.words.y + dy } }))
  })
  // the boxes are drawn in the order in which they are read
  const order = new Map(items.map((i, at) => [i.id, at]))
  const parents = new Map(boxes.flatMap((b) => (b.item.is === 'box' ? (b.item.inside ?? []).map((p) => [p.id, b.id] as const) : [])))
  const inner = new Map(items.flatMap((i) => (i.is === 'box' ? (i.inside ?? []).map((p, at) => [p.id, at + 1] as const) : [])))
  boxes.sort((a, b) => order.get(parents.get(a.id) ?? a.id)! - order.get(parents.get(b.id) ?? b.id)! || (inner.get(a.id) ?? 0) - (inner.get(b.id) ?? 0))
  return {
    width: layout.width,
    height: layout.height,
    boxes,
    arrows: [...layout.arrows.map((a): SceneArrow => ({ ...a, words: a.words && { ...a.words, lines: lines.get(`${a.from}\n${a.to}`)! } })), ...innerArrows],
  }
}

/** Where the chips begin: under everything that a box says in words. */
function chipsTop({ shape, name, called, line, state, mark }: { shape: BoxShape; name: string[]; called: string[]; line: string[]; state: BoxWords['state']; mark: string | null }): number {
  const words = name.length * LINE_HEIGHT.name + called.length * LINE_HEIGHT.called + line.length * LINE_HEIGHT.line + (mark === null ? 0 : LINE_HEIGHT.state)
  // the state of an open part stands beside its name
  return (shape === 'open' ? PAD : PAD - 1 + (state ? LINE_HEIGHT.state : 0)) + words + CHIPS.above
}
/** The rows of the chips in a box: in a pill in the middle, else on the side where its words begin. */
function chipsAt(chips: readonly SceneChip[], width: number, shape: BoxShape, isRtl: boolean, top: number): SceneChip[] {
  const pad = padOf(shape)
  const ends = new Map<number, number>()
  for (const c of chips) ends.set(c.y, Math.max(ends.get(c.y) ?? 0, c.x + c.width))
  return chips.map((c) => ({ ...c, x: shape === 'person' ? (width - ends.get(c.y)!) / 2 + c.x : isRtl ? width - pad - c.x - c.width : pad + c.x, y: top + c.y }))
}

/** The map as it is drawn. With features, all parts are as wide as the chips want them. */
export const sceneOfMap = (map: ShownMap, wordsOf: (item: ShownItem) => BoxWords, measure: Measure): Scene => sceneOf(map.items, map.arrows, map.about.show === 'features' ? WIDTH.features : WIDTH.part, wordsOf, measure, false)

/** The outline of a box: its own corners say what it is. */
export function outlineOf({ width, height, shape }: Pick<SceneBox, 'width' | 'height' | 'shape'>): string {
  const top = shape === 'person' ? Math.min(height / 2, 30) : 10
  const foot = shape === 'person' ? top : shape === 'store' ? 26 : 10
  return `M${top} 0H${width - top}a${top} ${top} 0 0 1 ${top} ${top}V${height - foot}a${foot} ${foot} 0 0 1 ${-foot} ${foot}H${foot}a${foot} ${foot} 0 0 1 ${-foot} ${-foot}V${top}a${top} ${top} 0 0 1 ${top} ${-top}Z`
}

// ── going from box to box ───────────────────────────────────────────────────

export type MapKey = 'ArrowDown' | 'ArrowUp' | 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End'
export const isMapKey = (key: string): key is MapKey => /^(Arrow(Down|Up|Right|Left)|Home|End)$/.test(key)

/**
 * The box that a key leads to: up and down are the order in which the map is read, right and left the nearest box beside. Null at an end.
 */
export function nextBox({ boxes }: Pick<Scene, 'boxes'>, from: string, key: MapKey): string | null {
  const at = boxes.findIndex((b) => b.id === from)
  if (at < 0) return boxes[0]?.id ?? null
  if (key === 'Home') return boxes[0]!.id
  if (key === 'End') return boxes.at(-1)!.id
  if (key === 'ArrowDown' || key === 'ArrowUp') return boxes[at + (key === 'ArrowDown' ? 1 : -1)]?.id ?? null
  const here = boxes[at]!
  const side = key === 'ArrowRight' ? 1 : -1
  const [mx, my] = [here.x + here.width / 2, here.y + here.height / 2]
  /** Beside it: no part of it stands above or below this one. */
  const beside = boxes.filter((b) => (side > 0 ? b.x >= here.x + here.width : b.x + b.width <= here.x))
  const far = (b: SceneBox) => Math.abs(b.x + b.width / 2 - mx) + 2 * Math.max(0, Math.abs(b.y + b.height / 2 - my) - b.height / 2)
  return beside.toSorted((a, b) => far(a) - far(b))[0]?.id ?? null
}
