/**
 * From entries to what is drawn of them (GRF-1): the graph that the filters leave, its groups, and where everything stands. All entries get their place first,
 * and a part of them only closes up: so what is left of a picture that somebody knows stands as they know it.
 */
import { useMemo, useRef } from 'react'
import type { TFunction } from 'i18next'
import { FIRST_KINDS, type Folded, foldedOf, type Graph, type GraphBox, type GraphEntry, type GraphGroup, type GraphLine, graphKey, graphOf, groupsOf } from '@nexgile/agent-ontology/graph'
import { closedUp, type MapBox, type MapInput, type MapLine, NOTHING, type Place, type Scene, sceneOf } from '@nexgile/agent-picture/map'
import { filterOf, isFiltered, type Wanted } from './address'
import { huesOf } from './areas'
import type { MapAnswer, MapView, Places } from './source'
import { among, groupWord, KIND_SIGN, kindWord, nameOf, type Names, sourceWord, wordOf } from './words'

export interface Shown {
  /** Everything that the filters leave. The list shows this too. */
  graph: Graph
  /** The same with folded groups as one box each. */
  folded: Folded
  scene: Scene
  /** Places that nobody has kept yet, as they would be with everything shown. */
  fresh: Places
}

/** Where the boxes of a page stood last, for whoever may not keep them: a new entry does not throw the others around. A place counts in its group only. */
type Known = Record<MapView, Map<string, { place: Place; within: string | undefined }>>

/** What the person who looks at it has changed: only they see it. `places`: where they put their own new boxes. */
export interface Own { keys: ReadonlySet<string>; places: Readonly<Partial<Record<MapView, Places>>> }
const NOTHING_OWN: Own = { keys: new Set(), places: {} }

/** `isDrawn`: false where nobody looks at the picture, and then nobody waits until it is worked out where everything stands. */
export function useShown(t: TFunction, answer: MapAnswer, wanted: Wanted, wide: number, own: Own = NOTHING_OWN, isDrawn = true): Shown {
  const { entries, places, names } = answer
  const { by, isApart } = wanted
  const view: MapView = by ?? 'none'
  const known = useRef<Known>({ none: new Map(), source: new Map(), area: new Map(), owner: new Map() })
  const kinds = [...new Set([...FIRST_KINDS, ...wanted.kinds])].sort().join(',')
  const hues = useMemo(() => huesOf(entries), [entries])
  const all = useMemo(() => {
    const graph = graphOf(entries, { kinds: kinds.split(',') as GraphEntry['kind'][], isApart })
    return { graph, groups: by ? groupsOf(graph, by) : [] }
  }, [entries, kinds, isApart, by])
  const base = useMemo(() => {
    if (!isDrawn) return { scene: NOTHING, fresh: new Map<string, Place>() }
    const within = new Map(all.groups.flatMap(({ name, boxes }) => boxes.map(({ key }) => [key, name] as const)))
    const before = new Map([...[...known.current[view]].flatMap(([key, one]) => (one.within === within.get(key) ? [[key, one.place] as const] : [])), ...(own.places[view] ?? []), ...places[view]])
    const scene = sceneOf({ ...inputOf(t, foldedOf(all.graph, all.groups, []), { by, names, mine: own.keys, hues }), places: before, wide })
    known.current[view] = new Map([...before, ...scene.places].map(([key, place]) => [key, { place, within: within.get(key) }]))
    return { scene, fresh: new Map([...scene.places].filter(([key]) => !places[view].has(key))) }
  }, [all, places, view, by, wide, t, names, own, hues, isDrawn])
  return useMemo(() => {
    const isPart = isFiltered(wanted)
    const graph = isPart ? graphOf(entries, filterOf(wanted)) : all.graph
    const there = new Map(graph.boxes.map((box) => [box.key, box]))
    const groups = isPart ? all.groups.flatMap((group): GraphGroup[] => { const boxes = group.boxes.flatMap(({ key }) => there.get(key) ?? []); return boxes.length > 0 ? [{ ...group, boxes }] : [] }) : all.groups
    const folded = foldedOf(graph, groups, by ? wanted.folded : [])
    if (!isDrawn || (!isPart && !folded.groups.some(({ isFolded }) => isFolded))) return { graph, folded, ...base }
    const stands = base.scene.places
    const kept = isPart ? closedPlaces(stands, by ? folded.groups.map(({ boxes }) => boxes) : [graph.boxes]) : stands
    return { graph, folded, scene: sceneOf({ ...inputOf(t, folded, { by, names, mine: own.keys, hues }), places: new Map([...stands, ...kept]), wide }), fresh: base.fresh }
  }, [base, all, wanted, by, entries, names, wide, t, own, hues, isDrawn])
}
function closedPlaces(places: Places, groups: ReadonlyArray<readonly GraphBox[]>): Places {
  return new Map(groups.flatMap((boxes) => [...closedUp(new Map(boxes.flatMap(({ key }) => (places.has(key) ? [[key, places.get(key)!] as const] : []))))]))
}

// --- The words in the picture -----------------------------------------------------------------------------------------------------------------

/** That something goes out is a proposal too. */
const stateOf = (state: GraphEntry['state'], of?: GraphEntry): MapBox['state'] => (state === 'approved' ? (of?.leaving ? 'draft' : 'plain') : state === 'outdated' ? 'outdated' : 'draft')
/** The second line of a box: where it stands. A number says its unit, and what comes from nowhere says what it is. */
export function underOf(t: TFunction, { kind, entry, sources }: GraphBox, names?: Names): string {
  const from = sources.map((source) => among(sourceWord(source, names))).join(' · ')
  if (kind === 'number') return [kindWord(t, kind), entry.unit && nameOf({ title: entry.unit, id: entry.unit })].filter(Boolean).join(', ')
  if (kind !== 'thing' && kind !== 'object') return kindWord(t, kind)
  const fields = entry.fieldCount ?? entry.fields?.length ?? 0
  return [from || kindWord(t, kind), kind === 'object' && fields > 0 && t('companyMap.graph.fieldCount', { count: fields })].filter(Boolean).join(', ')
}
/** What stands in a box for whoever comes near: the parts of a thing, or the fields of an object. */
function rowsOf(t: TFunction, { kind, entry, parts }: Pick<GraphBox, 'kind' | 'entry' | 'parts'>, names: Names | undefined): string[] | undefined {
  if (kind === 'thing') return parts.map((part) => [nameOf(part), ...part.sources.map((source) => sourceWord(source, names))].map(among).join(', '))
  return entry.fields?.map(({ title, name, isKey }) => `${isKey ? `${t('companyMap.graph.beside.key')}: ` : ''}${nameOf({ title, id: name })}`)
}
/** The same for the boxes of a large map, whose entries came without it. */
export const rowsIn = (t: TFunction, details: ReadonlyMap<string, GraphEntry>): ReadonlyMap<string, readonly string[]> =>
  new Map([...details].flatMap(([key, entry]) => { const rows = entry.kind === 'object' ? rowsOf(t, { kind: 'object', entry, parts: [] }, undefined) : undefined; return rows?.length ? [[key, rows]] : [] }))

interface Look { by: Wanted['by']; names: Names | undefined; mine: ReadonlySet<string>; hues: ReadonlyMap<string, number> }
function boxOf(t: TFunction, box: GraphBox, { names, mine, hues }: Look): MapBox {
  const { key, kind, entry, parts, state } = box
  const rows = rowsOf(t, box, names)
  const hue = hues.get(entry.area ?? '')
  return {
    key, icon: KIND_SIGN[kind], title: nameOf(entry), under: underOf(t, box, names), state: stateOf(state, entry), ...(rows && rows.length > 0 && { rows }), ...([key, ...parts.map(graphKey)].some((one) => mine.has(one)) && { isMine: true }),
    ...(hue !== undefined && { hue }),
  }
}
const lineOf = (t: TFunction, { count, ...line }: GraphLine & { count: number }): MapLine => {
  const word = count > 1 ? t('companyMap.graph.lineCount', { count }) : wordOf(line)
  return { key: line.key, from: line.from, to: line.to, ...(word !== undefined && { word }), state: stateOf(line.state, line.entry), ...(line.kind !== 'link' && { isQuiet: true }), nth: line.nth, of: line.of }
}
function inputOf(t: TFunction, { boxes, groups, lines }: Folded, look: Look): MapInput {
  const { by, names, hues } = look
  const named = groups.map(({ key, name, boxes: inside, isFolded, count }) => {
    const hue = by === 'area' ? hues.get(name) : undefined
    return { key, isFolded, title: groupWord(t, by!, name, names), note: t('companyMap.facts.entries', { count }), boxes: inside.map((box) => box.key), ...(hue !== undefined && { hue }) }
  })
  const folded = named.filter(({ isFolded }) => isFolded).map(({ key, title, note, hue, boxes: { length } }): MapBox => ({ key, icon: 'layers', title, under: note, state: 'plain', holds: length, ...(hue !== undefined && { hue }) }))
  return {
    boxes: [...boxes.map((box) => boxOf(t, box, look)), ...folded], lines: lines.map((line) => lineOf(t, line)), groups: named.filter(({ isFolded }) => !isFolded),
    words: { more: (count) => t('companyMap.graph.far.more', { count }), lines: (count) => t('companyMap.graph.lineCount', { count }) },
  }
}

// --- Where an entry is ------------------------------------------------------------------------------------------------------------------------

export interface At {
  entry: GraphEntry
  /** The box or the line in which it stands, or null: the filters leave it out. */
  key: string | null
  box?: GraphBox
  line?: GraphLine
}
/** An object can stand in the box of its thing. */
export function whereIs(entries: readonly GraphEntry[], { boxes, lines }: Graph, key: string, details?: ReadonlyMap<string, GraphEntry>): At | null {
  const short = entries.find((one) => graphKey(one) === key)
  if (!short) return null
  const more = details?.get(key)
  const entry = more ? { ...Object.fromEntries((['fields', 'also', 'papers', 'place'] as const).flatMap((name) => (more[name] === undefined ? [] : [[name, more[name]]]))), ...short } : short
  const line = entry.kind === 'link' ? lines.find((one) => one.key === key) : undefined
  const box = boxes.find((one) => one.key === key || one.parts.some((part) => graphKey(part) === key))
  return { entry, key: line?.key ?? box?.key ?? null, ...(box && { box }), ...(line && { line }) }
}
