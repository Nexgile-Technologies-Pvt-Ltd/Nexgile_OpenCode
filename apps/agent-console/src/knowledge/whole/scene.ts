/** What is drawn of the whole graph (KNW-5): every circle with its place, its name and its colour, and every line with its words. Pure. */
import type { Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import { kindName, type Kinds, linkWords } from '../facts.ts'
import type { Circle, Line, Spot, WholePicture } from './layout.ts'

export interface SceneCircle extends Circle {
  spot: Spot
  /** `Supplier`, `Around Nordwerk`, `P-20`. */
  title: string
  /** The same in the circle itself, where there is little room. Around a thing it is the name of that. */
  short: string
  /** So many things, as one writes it. */
  number: string
  /** Which colour. Null: that of all kinds that have none of their own. */
  hue: number | null
  /** How many circles it lies in. */
  depth: number
}
export interface SceneLine extends Line {
  key: string
  a: Spot
  b: Spot
  words: string
  number: string
  /** Lines between the same two circles lie beside each other: so many steps to the side. */
  bend: number
  /** Of one that leads back to its own circle: on which side of it. An angle, away from all other lines. */
  round: number
}
export interface Scene {
  circles: SceneCircle[]
  lines: SceneLine[]
  byPlace: ReadonlyMap<string, SceneCircle>
}
export const NOTHING: Scene = { circles: [], lines: [], byPlace: new Map() }

/** Somebody points at it, or has chosen it. */
export type Mark = { is: 'circle'; place: string } | { is: 'line'; key: string }
export const isSame = (a: Mark | null, b: Mark | null): boolean => a === b || (a !== null && b !== null && (a.is === 'circle' ? b.is === 'circle' && a.place === b.place : b.is === 'line' && a.key === b.key))

/**
 * The first kinds of a base have a colour of their own, in the order in which its owner wrote them, and all others share one: with more of them nobody could tell them apart. So the colour of a
 * kind stays when a filter takes others away, and nothing is said by a colour alone: the name stands on each circle.
 */
export const HUES = 6

/** In the name of a group, two names have to fit. */
const LONGEST_IN_GROUP = 14
const shortened = (name: string): string => { const signs = [...visible(name)]; return signs.length <= LONGEST_IN_GROUP ? signs.join('') : `${signs.slice(0, LONGEST_IN_GROUP - 1).join('').trimEnd()}…` }

export function titleOf({ t }: Pick<Texts, 't'>, map: Pick<Kinds, 'kinds'>, { what, kind, thing, names }: Pick<Circle, 'what' | 'kind' | 'thing' | 'names'>): string {
  if (what === 'kind') return kindName(map, kind)
  if (what === 'thing') return visible(thing?.name ?? '')
  if (what === 'around') return t('bases.whole.around', { name: visible(thing?.name ?? '') })
  if (what === 'names' && names) return names[0] === names[1] ? shortened(names[0]) : t('bases.whole.names', { first: shortened(names[0]), last: shortened(names[1]) })
  return t('bases.whole.others')
}

export function sceneOf(texts: Texts, map: Kinds, { circles, lines }: Pick<WholePicture, 'circles' | 'lines'>, spots: ReadonlyMap<string, Spot>): Scene {
  const written = new Intl.NumberFormat(texts.language)
  const hues = new Map(map.kinds.slice(0, HUES).map(({ id }, index) => [id, index]))
  const byPlace = new Map<string, SceneCircle>()
  for (const circle of circles) {
    const spot = spots.get(circle.place)
    if (!spot) continue
    byPlace.set(circle.place, { ...circle, spot, title: titleOf(texts, map, circle), short: circle.what === 'around' ? visible(circle.thing?.name ?? '') : titleOf(texts, map, circle), number: written.format(circle.things), hue: hues.get(circle.kind) ?? null, depth: circle.inside === null ? 0 : (byPlace.get(circle.inside)?.depth ?? 0) + 1 })
  }
  const beside = new Map<string, Line[]>()
  for (const line of lines) {
    if (!byPlace.has(line.from) || !byPlace.has(line.to)) continue
    const pair = [line.from, line.to].sort().join(' ')
    beside.set(pair, [...(beside.get(pair) ?? []), line])
  }
  const drawn: SceneLine[] = []
  for (const between of beside.values()) {
    between.sort((a, b) => (a.link < b.link ? -1 : a.link > b.link ? 1 : a.from < b.from ? -1 : 1))
    between.forEach((line, i) => {
      const side = i - (between.length - 1) / 2
      drawn.push({ ...line, key: `${line.from} ${line.link} ${line.to}`, a: byPlace.get(line.from)!.spot, b: byPlace.get(line.to)!.spot, words: linkWords(map, line.link), number: written.format(line.facts), bend: line.from <= line.to ? side : -side, round: 0 })
    })
  }
  for (const line of drawn) if (line.from === line.to) line.round = freeSide(line.a, drawn.filter(({ from, to }) => from !== to && (from === line.from || to === line.from)).map(({ from, a, b }) => (from === line.from ? b : a)), drawn.filter(({ from, to, key }) => from === to && from === line.from && key < line.key).length)
  // the strongest ones first: they get their words before the others
  drawn.sort((a, b) => b.facts - a.facts)
  return { circles: [...byPlace.values()], lines: drawn, byPlace }
}

/** The middle of the widest gap between the lines of a circle, or of the next one. With no line at all: up and to the right. */
function freeSide({ x, y }: Spot, others: readonly Spot[], which: number): number {
  const angles = others.map((other) => Math.atan2(other.y - y, other.x - x)).sort((a, b) => a - b)
  if (angles.length === 0) return -Math.PI / 4 + which
  const gaps = angles.map((angle, i) => ({ angle, wide: (i + 1 < angles.length ? angles[i + 1]! : angles[0]! + Math.PI * 2) - angle })).sort((a, b) => b.wide - a.wide)
  const { angle, wide } = gaps[which % gaps.length]!
  return angle + wide / 2
}

/** What joins this circle with others, the strongest first. */
export const linesAt = ({ lines }: Scene, place: string): SceneLine[] => lines.filter(({ from, to }) => from === place || to === place)
/** The circles in which it lies, from the outermost on, and it itself. */
export function wayInto({ byPlace }: Scene, place: string | null): SceneCircle[] {
  const way: SceneCircle[] = []
  for (let circle = place === null ? undefined : byPlace.get(place); circle; circle = circle.inside === null ? undefined : byPlace.get(circle.inside)) way.unshift(circle)
  return way
}
