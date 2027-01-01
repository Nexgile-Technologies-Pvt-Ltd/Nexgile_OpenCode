/** What the graph of the company map needs of an entry, and nothing more: no description, no condition, no value (GRF-1, docs/cloud/company-map-graph.md). */
import type { EntryState } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import type { Keeps } from '../entry/sure.ts'

/** Kinds that stand in the graph. `thing` and `word` are new with the company map. */
export const GRAPH_KINDS = ['thing', 'object', 'link', 'number', 'word', 'rule', 'read', 'action', 'example'] as const
export type GraphKind = (typeof GRAPH_KINDS)[number]

export interface GraphField {
  /** The name of the field in the entry. */
  name: string
  title: string
  type?: string
  /** It is different in each row. */
  isKey?: true
  /** It says something about a person. */
  isPersonal?: true
}
export interface GraphEntry {
  kind: GraphKind
  id: string
  title: string
  state: EntryState
  /** `role:sales-head`. */
  owner?: string
  /** The part of the company that it belongs to. */
  area?: string
  /** The sources that it stands in, each once, the one that leads first. Empty: a person or a document has said it, or nobody knows (`placed`). */
  sources: string[]
  /** The documents, or the code, that say it. */
  papers?: string[]
  /** What people also say for it. Only to find it. */
  also?: string[]
  /** Of an object: where it stands in its source, and what is in it. */
  place?: string
  fields?: GraphField[]
  /** How many fields there are, where they were left out: a large map comes without them. */
  fieldCount?: number
  /** Of a link: the keys of what it joins (`object/order`), and on which side there are many. */
  from?: string
  to?: string
  many?: string
  /** Of a thing: the objects that it is made of. */
  parts?: string[]
  /** Of everything else: what it speaks about. */
  about?: string[]
  /** Of a number. */
  unit?: string
  /** Of a proposal: how sure a machine is of it, from 0 to 1. */
  share?: number
  /** Of a proposal: of so many keys, so many have a partner. */
  keys?: { found: number; of: number }
  /** Of what waits for a decision: why it is decided by itself, and `more` where somebody sees only a part of it. Left out: together with others, if somebody wants. */
  keeps?: Keeps | 'more' | 'yours'
  /** It counts, and somebody wants it out of the map: that waits for a yes. */
  leaving?: true
  /** It counts, and a change waits beside it. */
  proposed?: true
}

export const graphKey = ({ kind, id }: { kind: GraphKind; id: string }): string => `${kind}/${id}`

/** So many fields are enough for a box. The entry beside the graph has all of them. */
const MOST_FIELDS = 40

/** What somebody can ask. A document, a program and code say something, and nothing stands in them. */
const isSystem = (kind: unknown): boolean => kind === 'database' || kind === 'service' || kind === undefined
type Given = { kind: string; content: EntryContent; state: EntryState }
const isKind = (kind: string): kind is GraphKind => (GRAPH_KINDS as readonly string[]).includes(kind)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const texts = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).flatMap((one) => text(one) ?? [])
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])
/** What a place in an entry names: `{ thing: customer }`, `{ object: customer }` or only `customer`, which is an object. */
const named = (value: unknown): string | undefined => {
  const at = record(value)
  const [thing, number, object] = [text(at.thing), text(at.number), text(at.object) ?? text(value)]
  return thing ? `thing/${thing}` : number ? `number/${number}` : object ? `object/${object}` : undefined
}

/** Out of an entry of the map. Null: it does not stand in the graph, such as the variant of a rule. A draft may still miss anything. */
export function graphEntryOf({ kind, content, state }: Given): GraphEntry | null {
  if (!isKind(kind)) return null
  // a thing stands in the sources of its parts, whoever said so
  const parts = kind === 'thing' ? Object.entries(record(content.in)).map(([name, part]) => ({ name, source: text(record(part).source) ?? name, object: text(record(part).object) })) : []
  // the one that says which there are comes first
  parts.sort((a, b) => Number(b.name === content.leading) - Number(a.name === content.leading))
  // where it was found, and what is asked for it, which whoever writes an entry by hand says alone
  const from = list(content.source).map(record)
  const found = from.filter((source) => isSystem(source.kind)).flatMap(({ ref }) => text(ref) ?? [])
  const asked = kind === 'thing' ? [] : [content.connection, record(content.questions).connection].flatMap((connection) => text(connection) ?? [])
  const sources = [...new Set([...parts.map(({ source }) => source), ...found, ...asked])]
  const entry: GraphEntry = { kind, id: content.id, title: content.title || content.id, state, sources }
  const put = <K extends keyof GraphEntry>(key: K, value: GraphEntry[K] | undefined): void => {
    if (value !== undefined && !(Array.isArray(value) && value.length === 0)) entry[key] = value
  }
  put('papers', [...new Set(from.filter((source) => source.kind !== 'person' && !isSystem(source.kind)).flatMap(({ ref }) => text(ref) ?? []))])
  put('owner', text(content.owner))
  put('area', text(content.area))
  put('also', [...texts(content.also), ...texts(record(content.questions).also)])
  if (kind === 'object') {
    put('place', text(content.table))
    put('fields', fieldsOf(content))
  } else if (kind === 'link') {
    put('from', named(content.from))
    put('to', named(content.to))
    put('many', text(content.many))
  } else if (kind === 'thing') {
    put('parts', [...new Set(parts.flatMap(({ object }) => (object ? [`object/${object}`] : [])))])
  } else {
    put('about', aboutOf(content))
    if (kind === 'number') put('unit', text(content.unit))
  }
  return entry
}

function fieldsOf({ fields, key }: EntryContent): GraphField[] {
  const keys = new Set(texts(key))
  const all = Object.entries(record(fields)).map(([name, value]): GraphField => {
    const field = record(value)
    const type = text(field.currency) ? 'money' : (text(field.format) ?? text(field.type))
    return { name, title: text(field.title) ?? name, ...(type && { type }), ...(keys.has(name) && { isKey: true as const }), ...(field.personal === true && { isPersonal: true as const }) }
  })
  return [...all.filter(({ isKey }) => isKey), ...all.filter(({ isKey }) => !isKey)].slice(0, MOST_FIELDS)
}

/** What a number counts, a word means, a lookup reads, an action changes and a rule is about. */
function aboutOf(content: EntryContent): string[] {
  const places = [content.thing && { thing: content.thing }, content.object, ...list(content.objects), ...list(record(content.call).question), ...list(content.things).map((thing) => ({ thing })), content.number && { number: content.number }, ...list(content.numbers).map((number) => ({ number })), content.stands_for]
  return [...new Set(places.flatMap((place) => named(place) ?? []))]
}

/** Of a number that counts a number, and so on: no further than this, and a circle ends too. */
export const FAR = 4
/** The keys that an entry names. */
export const namedIn = ({ from, to, parts, about }: Pick<GraphEntry, 'from' | 'to' | 'parts' | 'about'>): string[] => [...(about ?? []), ...(parts ?? []), ...[from, to].flatMap((key) => key ?? [])]
/**
 * The same entries, each with the sources that it stands in. What only a person or a document has said stands where that stands about which it speaks: the
 * number "Turnover" in the ERP, when it counts the orders of the ERP.
 */
export function placed(entries: readonly GraphEntry[]): GraphEntry[] {
  const all = new Map(entries.map((entry) => [graphKey(entry), entry]))
  const standsIn = (entry: GraphEntry, far: number): string[] => {
    if (entry.sources.length > 0 || far === 0) return entry.sources
    return [...new Set(namedIn(entry).flatMap((key) => { const other = all.get(key); return other && other !== entry ? standsIn(other, far - 1) : [] }))]
  }
  return entries.map((entry) => { const sources = standsIn(entry, FAR); return sources === entry.sources ? entry : { ...entry, sources } })
}
