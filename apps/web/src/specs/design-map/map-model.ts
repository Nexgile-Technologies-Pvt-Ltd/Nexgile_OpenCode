/**
 * What the map of a system shows (MAP-2), made from the answers of `specs.designMap.get`: the whole system, and the part that is open. Pure. The
 * picture (`MapPicture.tsx`), the list (`MapList.tsx`) and the words for a screen reader are all made from `ShownMap`, so they cannot
 * say different things.
 *
 * - **At most `BOXES_MAX` boxes on a level.** Of more, those with the fewest arrows are joined, each kind into one box with a number
 *   ("9 more services"); a press shows them all. The same inside an open part. What several parts share goes first: what runs is seen
 *   without a press as long as there is room for it.
 * - **An open part** has its pieces inside it, and its arrows start at the piece they belong to.
 * - **Features** (DGN-4) stand on the box that they live on: on a closed part also those of its pieces, on what is joined those of all of it. While the
 *   person looks at one feature, none of its parts is joined with others.
 */
import type { DesignMap, DesignMapArrow, DesignMapBox, DesignMapFact, DesignMapKind, DesignMapPlace, DesignMapShow, MapFeature } from '@nexgile/platform-client'
import { boxesOf, featuresOn, type MapFeatureIndex } from './map-features'

export const BOXES_MAX = 12
/** What is joined first when two kinds have as many boxes. */
const FOLDED_FIRST: readonly DesignMapKind[] = ['piece', 'store', 'outside', 'job', 'service', 'application', 'person']
const BANDS: Readonly<Record<DesignMapPlace['band'], number>> = { top: 0, middle: 1, bottom: 2 }

/** What the boxes can say: what the platform answers for, and the features that live on them. */
export type MapShow = DesignMapShow | 'features'

/** The group of the pieces of the open part; a group of a level is called like its kind. */
export const INSIDE = 'inside'
export type GroupKey = DesignMapKind | typeof INSIDE
export const groupId = (key: GroupKey): string => `group:${key}`

export interface MapView {
  /** The part that is open. */
  part: string | null
  /** The groups that are open. */
  groups: readonly string[]
}

export interface ShownBox {
  is: 'box'
  id: string
  box: DesignMapBox
  place: DesignMapPlace
  /** The pieces of the open part, and what is joined of them; null while it is closed. */
  inside: ShownItem[] | null
  /** How many things of its code must not be touched (MAP-5); while it is closed, those of its pieces too. */
  marks: number
  /** Its own id, and those of its pieces that are not shown. */
  holds: readonly string[]
  /** The features on what it holds, while the map shows them. */
  features: readonly MapFeature[]
}
export interface ShownGroup {
  is: 'group'
  id: string
  key: GroupKey
  /** How many it joins. */
  count: number
  /** What it joins, while it is closed. */
  hides: readonly DesignMapBox[]
  isOpen: boolean
  place: DesignMapPlace
  /** As at a box; none while its boxes are shown. */
  marks: number
  holds: readonly string[]
  features: readonly MapFeature[]
}
export type ShownItem = ShownBox | ShownGroup

export interface ShownArrow {
  from: string
  to: string
  word: string | null
}

/** What the boxes say, and what of it could not be read. */
export interface MapAbout {
  show: MapShow
  failed: readonly DesignMapFact[]
  /** DGN-1: under the name of a box stands what the code calls it, when that is another name. */
  withCalled?: boolean
  /** DGN-4: the feature that the person looks at. */
  look?: string | null
}

export interface ShownMap {
  about: MapAbout
  /** In reading order: from left to right, in a column from top to bottom. */
  items: ShownItem[]
  /** Between two things of this picture, those inside the open part too. */
  arrows: ShownArrow[]
  /** The open part, when the map has it. */
  part: DesignMapBox | null
  /** How many parts and shared pieces the level has. */
  count: number
}

const byPlace = (a: { place: DesignMapPlace }, b: { place: DesignMapPlace }): number => a.place.column - b.place.column || BANDS[a.place.band] - BANDS[b.place.band] || a.place.row - b.place.row

/** What differs, what somebody works on, what must not be touched and what waits to be confirmed is not joined with others before the rest is. */
const weightOf = (box: DesignMapBox, arrows: ReadonlyMap<string, number>, isMarked: boolean): number => (arrows.get(box.id) ?? 0) + (box.state === 'differs' ? 2000 : 0) + (box.workCount > 0 ? 1000 : 0) + (isMarked ? 500 : 0) + (box.concludedFrom ? 250 : 0)

/** Splits the boxes of a level into those that stand alone and those that are joined, by group. */
function joined(boxes: readonly DesignMapBox[], arrows: readonly DesignMapArrow[], keep: ReadonlySet<string>, keyOf: (box: DesignMapBox) => GroupKey, isMarked: (id: string) => boolean): { alone: DesignMapBox[]; groups: Map<GroupKey, DesignMapBox[]> } {
  const groups = new Map<GroupKey, DesignMapBox[]>()
  if (boxes.length <= BOXES_MAX) return { alone: [...boxes], groups }
  const count = new Map<string, number>()
  for (const { from, to } of arrows) for (const id of [from, to]) count.set(id, (count.get(id) ?? 0) + 1)
  const alone = new Set(boxes)
  /** What can be joined of a kind, the one with the fewest arrows last. */
  const open = Map.groupBy(boxes.filter((b) => !keep.has(b.id)), keyOf)
  for (const list of open.values()) list.sort((a, b) => weightOf(b, count, isMarked(b.id)) - weightOf(a, count, isMarked(a.id)))
  const rank = (key: GroupKey) => (key === INSIDE ? 0 : FOLDED_FIRST.indexOf(key))
  while (alone.size + groups.size > BOXES_MAX) {
    // one alone would only get another name; of the others the kind with the most boxes gives some away
    const [key, list] = [...open].filter(([key, list]) => list.length >= (groups.has(key) ? 1 : 2)).sort((a, b) => Number(b[0] === 'piece') - Number(a[0] === 'piece') || b[1].length - a[1].length || rank(a[0]) - rank(b[0]))[0] ?? []
    if (key === undefined || !list) break
    const group = groups.get(key) ?? []
    for (const box of groups.has(key) ? [list.pop()!] : [list.pop()!, list.pop()!]) {
      group.push(box)
      alone.delete(box)
    }
    groups.set(key, group)
  }
  return { alone: [...alone], groups }
}

/** Where a group stands: in the column that most of its boxes are in, below the others there. */
function placeOfGroup(members: readonly DesignMapBox[], boxes: readonly DesignMapBox[]): DesignMapPlace {
  const columns = [...Map.groupBy(members, (b) => b.place.column)].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
  const column = columns[0]![0]
  const { band } = members[0]!.place
  const rows = boxes.filter((b) => b.place.column === column && b.place.band === band).map((b) => b.place.row)
  return { column, band, row: Math.max(-1, ...rows) + 1 }
}

/** The features of the project, and the one that the person looks at. */
export interface WithFeatures {
  index: MapFeatureIndex
  look: string | null
  /** Boxes that are never joined with others. */
  keep?: ReadonlySet<string>
}

export function shownMap(system: DesignMap, part: DesignMap | null, view: MapView, show: MapShow = 'state', withCalled = false, features: WithFeatures | null = null): ShownMap {
  const byId = new Map(system.boxes.map((b) => [b.id, b]))
  const open = view.part === null ? null : (byId.get(view.part) ?? null)
  const isOpen = (key: GroupKey) => view.groups.includes(groupId(key))
  const top = system.boxes.filter((b) => b.parent === null)
  const marked = new Set(system.marks.flatMap((m) => m.boxes))
  const marksIn = (ids: readonly string[]) => system.marks.filter((m) => m.boxes.some((id) => ids.includes(id))).length
  const withPieces = (ids: readonly string[]) => [...ids, ...system.boxes.flatMap((b) => (b.parent !== null && ids.includes(b.parent) ? [b.id] : []))]
  const on = (ids: readonly string[]) => (features && show === 'features' ? featuresOn(features.index, ids) : [])
  /** What is not joined: the open part, and where the feature lives that the person looks at. */
  const keep = new Set([...(open ? [open.id] : []), ...(features?.keep ?? [])])
  if (features?.look) for (const id of boxesOf(features.index, features.look)) for (const one of [id, byId.get(id)?.parent]) if (one) keep.add(one)
  /** The box that stands for another one that is joined. */
  const standsFor = new Map<string, string>()
  const itemsOf = (boxes: DesignMapBox[], arrows: readonly DesignMapArrow[], keyOf: (box: DesignMapBox) => GroupKey, inside: (box: DesignMapBox) => ShownItem[] | null): ShownItem[] => {
    const { alone, groups } = joined(boxes, arrows, keep, keyOf, (id) => marked.has(id))
    const shown = [...alone]
    const items: ShownItem[] = []
    for (const [key, members] of groups) {
      if (isOpen(key)) shown.push(...members)
      else for (const m of members) standsFor.set(m.id, groupId(key))
      const holds = isOpen(key) ? [] : withPieces(members.map((m) => m.id))
      items.push({ is: 'group', id: groupId(key), key, count: members.length, hides: isOpen(key) ? [] : members, isOpen: isOpen(key), place: placeOfGroup(members, boxes), marks: marksIn(holds), holds, features: on(holds) })
    }
    const holdsOf = (box: DesignMapBox) => (box === open ? [box.id] : withPieces([box.id]))
    return [...shown.map((box): ShownBox => ({ is: 'box', id: box.id, box, place: box.place, inside: inside(box), marks: marksIn(holdsOf(box)), holds: holdsOf(box), features: on(holdsOf(box)) })), ...items].sort(byPlace)
  }
  const isWhole = open !== null && part?.level === open.id
  const insideOf = (box: DesignMapBox): ShownItem[] | null => {
    if (box !== open) return null
    const pieces = system.boxes.filter((b) => b.parent === box.id)
    return itemsOf(pieces, part?.level === box.id ? part.arrows : [], () => INSIDE, () => null)
  }
  const items = itemsOf(top, system.arrows, (box) => box.kind, insideOf)
  const ids = new Set(items.flatMap((i) => [i.id, ...(i.is === 'box' ? (i.inside ?? []).map((p) => p.id) : [])]))

  const arrows = new Map<string, ShownArrow>()
  const add = (a: DesignMapArrow) => {
    // a piece that this answer does not know yet stands for its part
    const at = (id: string) => standsFor.get(id) ?? (ids.has(id) ? id : (byId.get(id)?.parent ?? id))
    const [from, to] = [at(a.from), at(a.to)]
    if (from === to || !ids.has(from) || !ids.has(to)) return
    if (open && ((from === open.id && byId.get(to)?.parent === open.id) || (to === open.id && byId.get(from)?.parent === open.id))) return
    const key = `${from}\n${to}`
    const known = arrows.get(key)
    // the words of one arrow are not those of all that are joined
    if (known) known.word = from === a.from && to === a.to ? a.word : null
    else arrows.set(key, { from, to, word: from === a.from && to === a.to ? a.word : null })
  }
  for (const a of system.arrows) if (!isWhole || (a.from !== open!.id && a.to !== open!.id)) add(a)
  if (isWhole) {
    const hasPieceArrow = new Set(part!.arrows.flatMap((a) => (byId.get(a.from)?.parent === open!.id ? [`> ${a.to}`] : byId.get(a.to)?.parent === open!.id ? [`< ${a.from}`] : [])))
    for (const a of part!.arrows) {
      // an arrow of the part that one of its pieces has too is drawn once, at the piece
      if ((a.from === open!.id && hasPieceArrow.has(`> ${a.to}`)) || (a.to === open!.id && hasPieceArrow.has(`< ${a.from}`))) continue
      if ([a.from, a.to].some((id) => id === open!.id || byId.get(id)?.parent === open!.id)) add(a)
    }
  }
  return { about: { show, failed: system.failed, ...(withCalled ? { withCalled } : {}), ...(features?.look ? { look: features.look } : {}) }, items, arrows: [...arrows.values()], part: open, count: top.length }
}

/** What must not be touched on a level (MAP-5): on that of an open part, at the part or one of its pieces. On the system's also what is in no box. */
export function marksOfLevel(system: DesignMap, part: string | null): DesignMap['marks'] {
  if (part === null) return system.marks
  const ids = new Set(system.boxes.flatMap((b) => (b.id === part || b.parent === part ? [b.id] : [])))
  return system.marks.filter((m) => m.boxes.some((id) => ids.has(id)))
}

/** One box by itself, for its words. */
export const itemOf = (box: DesignMapBox): ShownBox => ({ is: 'box', id: box.id, box, place: box.place, inside: null, marks: 0, holds: [box.id], features: [] })

/** Everything that can be pressed, in reading order: what is inside the open part comes after it. */
export const inOrder = (map: ShownMap): ShownItem[] => map.items.flatMap((i) => [i, ...(i.is === 'box' ? (i.inside ?? []) : [])])

/** The arrows of one thing, with the thing at their other end. */
export function tiesOf(map: ShownMap, id: string): { to: Array<{ item: ShownItem; word: string | null }>; from: Array<{ item: ShownItem; word: string | null }> } {
  const items = new Map(inOrder(map).map((i) => [i.id, i]))
  const at = (end: string, word: string | null) => {
    const item = items.get(end)
    return item ? [{ item, word }] : []
  }
  return { to: map.arrows.flatMap((a) => (a.from === id ? at(a.to, a.word) : [])), from: map.arrows.flatMap((a) => (a.to === id ? at(a.from, a.word) : [])) }
}

/** What has to be open so that a box is in the picture: its part, and the group it is joined into. */
export function viewShowing(system: DesignMap, view: MapView, id: string): MapView {
  const box = system.boxes.find((b) => b.id === id)
  if (!box) return view
  const next = { part: box.parent ?? view.part, groups: view.groups }
  if (inOrder(shownMap(system, null, next)).some((i) => i.id === id)) return next
  return { ...next, groups: [...next.groups, groupId(box.parent === null ? box.kind : INSIDE)] }
}
