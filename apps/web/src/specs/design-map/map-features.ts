/**
 * The features on the map of a system (DGN-4), from the answer of `specs.mapFeatures.get`: which of them stand on a box, which stand nowhere, and what is
 * strong while the person looks at one of them. Pure.
 *
 * A feature stands where its lines of code, its design or a person says. A group of features stands where those below it do, so a press on it shows
 * all of their parts.
 */
import type { MapAbout, MapFeature, MapFeatureBox } from '@nexgile/platform-client'
import type { ShownItem, ShownMap } from './map-model'
import { compareNames } from '../by-name'

export interface MapFeatureIndex {
  items: readonly MapFeature[]
  byId: ReadonlyMap<string, MapFeature>
  /** The features on a box itself, without those of its pieces. */
  on: ReadonlyMap<string, readonly MapFeature[]>
  below: ReadonlyMap<string, readonly MapFeature[]>
  /** Those that nothing places: neither they nor any of those below them stand on a box. */
  nowhere: readonly MapFeature[]
}

/** Something is left to do: a flag on its page, or a change that is planned or being worked on. */
export const hasOpen = ({ flags, work }: Pick<MapFeature, 'flags' | 'work'>): boolean => flags > 0 || work === 'planned' || work === 'doing'

const inOrder = (a: MapFeature, b: MapFeature): number => Number(hasOpen(b)) - Number(hasOpen(a)) || compareNames(a.title, b.title)

export function indexOfFeatures(items: readonly MapFeature[]): MapFeatureIndex {
  const on = new Map<string, MapFeature[]>()
  const below = new Map<string, MapFeature[]>()
  const put = (to: Map<string, MapFeature[]>, key: string, f: MapFeature) => {
    const list = to.get(key)
    if (list) list.push(f)
    else to.set(key, [f])
  }
  for (const f of items) {
    for (const { box } of f.boxes) put(on, box, f)
    if (f.parentId !== null) put(below, f.parentId, f)
  }
  const index = { items, byId: new Map(items.map((f) => [f.id, f])), on, below }
  return { ...index, nowhere: items.filter((f) => boxesOf(index, f.id).size === 0).sort(inOrder) }
}

/** A feature and everything below it. A circle in the answer ends. */
export function withBelow({ byId, below }: Pick<MapFeatureIndex, 'byId' | 'below'>, id: string): MapFeature[] {
  const found = new Map<string, MapFeature>()
  const visit = (one: string) => {
    const feature = byId.get(one)
    if (!feature || found.has(one)) return
    found.set(one, feature)
    for (const f of below.get(one) ?? []) visit(f.id)
  }
  visit(id)
  return [...found.values()]
}
/** The boxes of a feature and of everything below it. */
export const boxesOf = (index: Pick<MapFeatureIndex, 'byId' | 'below'>, id: string): Set<string> => new Set(withBelow(index, id).flatMap((f) => f.boxes.map((b) => b.box)))

/** The features on any of these boxes, those with something open first. */
export const featuresOn = ({ on }: Pick<MapFeatureIndex, 'on'>, boxes: readonly string[]): MapFeature[] => [...new Set(boxes.flatMap((id) => on.get(id) ?? []))].sort(inOrder)

/** How many stand on the map, with the groups whose features do. */
export const placedCount = ({ items, nowhere }: Pick<MapFeatureIndex, 'items' | 'nowhere'>): number => items.length - nowhere.length

/** What says that a feature lives on a box that is shown, which can stand for its pieces. */
export const placesAt = (feature: MapFeature, boxes: ReadonlySet<string>): MapFeatureBox[] => feature.boxes.filter((b) => boxes.has(b.box))

// ── looking at one feature ──────────────────────────────────────────────────

/** What stays strong while the person looks at one feature. */
export interface FeatureLook {
  id: string
  /** Boxes and groups of the picture. */
  strong: ReadonlySet<string>
  /** `from\nto` of the arrows. */
  arrows: ReadonlySet<string>
  /** At a box: the numbers of the steps of a request that it takes part in. */
  steps: ReadonlyMap<string, readonly number[]>
}
export const arrowKey = ({ from, to }: { from: string; to: string }): string => `${from}\n${to}`

/** What every box of the system is seen as: itself, the group it is joined into, or the part that it is in. */
export function shownAs(map: ShownMap): Map<string, string> {
  const as = new Map<string, string>()
  const add = (item: ShownItem) => {
    if (item.is === 'group') for (const id of item.holds) as.set(id, item.id)
    else {
      for (const id of item.holds) as.set(id, item.id)
      as.set(item.id, item.id)
      for (const one of item.inside ?? []) add(one)
    }
  }
  map.items.forEach(add)
  return as
}

export function lookAt(map: ShownMap, index: MapFeatureIndex, id: string, way: MapAbout['way'] = []): FeatureLook | null {
  if (!index.byId.has(id)) return null
  const as = shownAs(map)
  const seen = (box: string) => as.get(box) ?? null
  const steps = new Map<string, number[]>()
  way.forEach(({ boxes }, at) => {
    for (const box of new Set(boxes.map(seen))) if (box !== null) steps.set(box, [...(steps.get(box) ?? []), at + 1])
  })
  const strong = new Set([...boxesOf(index, id)].flatMap((box) => seen(box) ?? []))
  for (const box of steps.keys()) strong.add(box)
  // the part around a strong piece is there with it
  const around = new Map(map.items.flatMap((i) => (i.is === 'box' ? (i.inside ?? []).map((p) => [p.id, i.id] as const) : [])))
  for (const box of [...strong]) if (around.has(box)) strong.add(around.get(box)!)
  return { id, strong, arrows: new Set(map.arrows.filter((a) => strong.has(a.from) && strong.has(a.to)).map(arrowKey)), steps }
}
