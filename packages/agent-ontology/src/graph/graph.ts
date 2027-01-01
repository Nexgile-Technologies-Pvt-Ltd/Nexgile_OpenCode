/**
 * The company map as boxes and lines (GRF-1). Everything that shows it asks this: the picture, the list beside it, the saved file and the print,
 * so all of them show the same. Pure.
 */
import type { EntryState } from '@nexgile/agent-spec/schema'
import { GRAPH_KINDS, type GraphEntry, graphKey, type GraphKind } from './entry.ts'
import { aloneIn } from './way.ts'

/** What stands in the picture as a box. A link is a line. */
export type BoxKind = Exclude<GraphKind, 'link'>
export interface GraphBox {
  key: string
  kind: BoxKind
  title: string
  state: EntryState
  entry: GraphEntry
  /** Of a thing: the objects of its sources, which stand in its box and not beside it. */
  parts: GraphEntry[]
  /** The sources of the entry and of its parts. */
  sources: string[]
}
/** `link`: an entry of its own, with its word. `about`: a number, a word or something else speaks about the other one. `part`: an object is one part of a thing. */
export type LineKind = 'link' | 'about' | 'part'
export interface GraphLine {
  key: string
  kind: LineKind
  from: string
  to: string
  /** Of a link: its word, such as "was ordered by". */
  word?: string
  state: EntryState
  entry?: GraphEntry
  many?: string
  /** The how manieth it is between the same two boxes, and how many there are: so they do not lie on each other. */
  nth: number
  of: number
}
export interface Graph {
  boxes: GraphBox[]
  lines: GraphLine[]
}

/** What people decide on first, so it stands for itself: numbers, words, things and objects. The rest is shown when somebody asks for it. */
export const FIRST_KINDS: readonly GraphKind[] = ['thing', 'object', 'link', 'number', 'word']
export type GroupBy = 'source' | 'area' | 'owner'
export interface GraphFilter {
  /** Left out: `FIRST_KINDS`. */
  kinds?: readonly GraphKind[]
  states?: readonly EntryState[]
  source?: string
  /** An empty text means: those without one. The same for `source` and `owner`. */
  area?: string
  owner?: string
  /** The objects of a thing stand beside it, each in its own box. */
  isApart?: boolean
  /** Only what stands alone in the whole map, whatever else is left out. */
  isAlone?: boolean
}

/** In the order of their keys, so that the same entries give the same graph. */
const byKey = <T extends { key: string }>(a: T, b: T): number => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
const has = (values: readonly string[], asked: string | undefined): boolean => asked === undefined || (asked === '' ? values.length === 0 : values.includes(asked))

/** The boxes and lines of these entries. A line stands there only when both of its ends do: nothing ends in the empty. */
export function graphOf(entries: readonly GraphEntry[], filter: GraphFilter = {}): Graph {
  const kinds = new Set(filter.kinds ?? FIRST_KINDS)
  const all = new Map(entries.map((entry) => [graphKey(entry), entry]))
  const home = filter.isApart ? new Map<string, string>() : homesOf(entries, kinds, all)
  const alone = filter.isAlone ? aloneIn(graphOf(entries, { kinds: GRAPH_KINDS, isApart: filter.isApart ?? false })) : null
  const boxes = new Map<string, GraphBox>()
  for (const [key, entry] of all) {
    if (entry.kind === 'link' || !kinds.has(entry.kind) || home.has(key) || alone?.has(key) === false) continue
    const parts = entry.kind === 'thing' ? (entry.parts ?? []).flatMap((part) => (home.get(part) === key ? [all.get(part)!] : [])) : []
    const sources = [...new Set([...entry.sources, ...parts.flatMap((part) => part.sources)])]
    if (filter.states && ![entry, ...parts].some(({ state }) => filter.states!.includes(state))) continue
    if (!has(sources, filter.source) || !has(entry.area ? [entry.area] : [], filter.area) || !has(entry.owner ? [entry.owner] : [], filter.owner)) continue
    boxes.set(key, { key, kind: entry.kind, title: entry.title, state: entry.state, entry, parts, sources })
  }
  const lines: GraphLine[] = []
  const join = (line: Omit<GraphLine, 'nth' | 'of'>): void => {
    const [from, to] = [home.get(line.from) ?? line.from, home.get(line.to) ?? line.to]
    if (boxes.has(from) && boxes.has(to)) lines.push({ ...line, from, to, nth: 0, of: 1 })
  }
  for (const [key, entry] of all) {
    if (entry.kind === 'link') {
      if (kinds.has('link') && entry.from && entry.to && (!filter.states || filter.states.includes(entry.state))) join({ key, kind: 'link', from: entry.from, to: entry.to, word: entry.title, state: entry.state, entry, ...(entry.many && { many: entry.many }) })
      continue
    }
    // an object that stands in the box of its thing has no line of its own to it
    for (const about of entry.about ?? []) join({ key: `${key} > ${about}`, kind: 'about', from: key, to: about, state: entry.state })
    for (const part of entry.parts ?? []) if (home.get(part) !== key) join({ key: `${key} > ${part}`, kind: 'part', from: key, to: part, state: entry.state })
  }
  return { boxes: [...boxes.values()].sort(byKey), lines: numbered(lines.sort(byKey)) }
}

/** In which thing an object stands. An object that two things claim is in neither: it stands by itself, with a line to both. */
function homesOf(entries: readonly GraphEntry[], kinds: ReadonlySet<GraphKind>, all: ReadonlyMap<string, GraphEntry>): Map<string, string> {
  const homes = new Map<string, string>()
  if (!kinds.has('thing')) return homes
  const claimed = new Set<string>()
  for (const entry of entries) {
    for (const part of entry.kind === 'thing' ? (entry.parts ?? []) : []) {
      if (all.get(part)?.kind !== 'object') continue
      if (homes.has(part)) claimed.add(part)
      homes.set(part, graphKey(entry))
    }
  }
  for (const part of claimed) homes.delete(part)
  return homes
}

function numbered(lines: GraphLine[]): GraphLine[] {
  const between = Map.groupBy(lines, ({ from, to }) => (from < to ? `${from} ${to}` : `${to} ${from}`))
  for (const same of between.values()) same.forEach((line, nth) => Object.assign(line, { nth, of: same.length }))
  return lines
}

/** How many entries this graph shows: boxes, the parts inside them, and links. */
export const entriesIn = ({ boxes, lines }: Graph): number => boxes.reduce((sum, { parts }) => sum + 1 + parts.length, 0) + lines.filter(({ kind }) => kind === 'link').length

// --- Groups -------------------------------------------------------------------------------------------------------------------------------------

export interface GraphGroup {
  /** What they have in common: the name of a source, of an area or of a role. Empty: they have none. */
  name: string
  boxes: GraphBox[]
}
/** In which group a box stands. What stands in several sources is in the group of the first one, which is the one that leads: so it stays there, whatever is shown beside it. */
export function groupOf({ entry, sources }: Pick<GraphBox, 'entry' | 'sources'>, by: GroupBy): string {
  return (by === 'area' ? entry.area : by === 'owner' ? entry.owner : sources[0]) ?? ''
}
export function groupsOf({ boxes }: Graph, by: GroupBy): GraphGroup[] {
  const own = new Map(boxes.map((box) => [box.key, groupOf(box, by)]))
  return [...Map.groupBy(boxes, (box) => own.get(box.key)!)].map(([name, inside]) => ({ name, boxes: inside })).sort((a, b) => Number(a.name === '') - Number(b.name === '') || b.boxes.length - a.boxes.length || (a.name < b.name ? -1 : 1))
}

// --- Finding, and what belongs to a box ----------------------------------------------------------------------------------------------------------

const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').replaceAll('ß', 'ss')
/** Whether an entry has these letters anywhere, as `findIn` reads them. For whoever has all of what is in it. */
export const hasWords = (query: string): ((entry: GraphEntry) => boolean) => {
  const asked = plain(query.trim())
  return (entry) => asked !== '' && fits(entry, asked) > 0
}
/** How well an entry fits what somebody typed. 0: not at all. */
function fits(entry: GraphEntry, asked: string): number {
  const title = plain(entry.title)
  if (title === asked) return 5
  if (title.startsWith(asked)) return 4
  if (title.split(/[\s\-_/.]+/).some((word) => word.startsWith(asked))) return 3
  if (title.includes(asked)) return 2
  return [entry.id, ...(entry.also ?? []), entry.place ?? '', ...(entry.fields ?? []).map((field) => field.title)].some((text) => plain(text).includes(asked)) ? 1 : 0
}
export interface Found {
  /** The box or the line that somebody is led to. */
  key: string
  entry: GraphEntry
  /** Of a link: what it joins. */
  line?: GraphLine
  /** Of a part: the thing in whose box it stands. */
  box?: GraphBox
}
/** Everything in the picture that fits these letters, the best first. `also`: keys of entries that fit because of something in them that the picture does not have. */
export function findIn({ boxes, lines }: Graph, query: string, also?: ReadonlySet<string>): Found[] {
  const asked = plain(query.trim())
  if (asked === '') return []
  const all: Found[] = [
    ...boxes.flatMap((box): Found[] => [{ key: box.key, entry: box.entry }, ...box.parts.map((part) => ({ key: box.key, entry: part, box }))]),
    ...lines.flatMap((line): Found[] => (line.entry ? [{ key: line.key, entry: line.entry, line }] : [])),
  ]
  return all
    .map((found) => ({ found, how: fits(found.entry, asked) || Number(also?.has(graphKey(found.entry)) ?? false) }))
    .filter(({ how }) => how > 0)
    .sort((a, b) => b.how - a.how || Number(a.found.line !== undefined) - Number(b.found.line !== undefined) || a.found.entry.title.length - b.found.entry.title.length || (a.found.entry.title < b.found.entry.title ? -1 : 1))
    .map(({ found }) => found)
}

/** The lines at a box, and the box at the other end of each. */
export function linesAt({ boxes, lines }: Graph, key: string): Array<{ line: GraphLine; other: GraphBox; isOut: boolean }> {
  const byKeys = new Map(boxes.map((box) => [box.key, box]))
  return lines.flatMap((line) => (line.from === key || line.to === key ? [{ line, other: byKeys.get(line.from === key ? line.to : line.from)!, isOut: line.from === key }] : []))
}
