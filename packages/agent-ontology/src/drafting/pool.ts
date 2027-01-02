/**
 * DRF-1 (#2446): everything that was found in the sources of one draft, and what was decided about it: what may be written now, what waits for an answer of a person, and what stays out. It
 * makes the drafts for the map. Each of them was found by a program that looked at the data: a model gives words, and leaves things out, and nothing that it says comes in without being tried.
 *
 * Drafts come in groups that belong together (`Part`): a thing with its tables, what belongs to one area, and the rest of each source. Whoever decides on the groups in their order never
 * meets an entry whose other end is not decided yet.
 */
import { draftsAcross, type AcrossFind, type DraftedSource, type NotDrafted } from '../across/drafts.ts'
import type { LinkProposal } from '../across/links-across.ts'
import type { Proposals, ThingProposal } from '../across/propose.ts'
import type { ModelSays } from '../across/with-model.ts'
import { type BusinessMap, entryKey, type MapEntry } from '../entry/entry.ts'
import { originOf } from '../entry/merge.ts'
import { placeOf, type TableDescription, tableKey } from '../from-sql/describe.ts'
import type { OpenQuestion, TableLink } from '../from-sql/links.ts'
import type { TableMeaning } from '../from-sql/objects.ts'
import { findsInside, objectsIn } from './finds.ts'
import type { DraftSource, Inside } from './inside.ts'
import type { WhyLeftOut } from './worth.ts'

/** A table of a source: `crm public.accounts`. The key of a source has no space in it. */
export type Ref = string
export const refOf = (connection: string, place: string): Ref => `${connection} ${place}`
export const partsOfRef = (ref: Ref): { connection: string; place: string } => ({ connection: ref.slice(0, ref.indexOf(' ')), place: ref.slice(ref.indexOf(' ') + 1) })

/** Something that nobody could find out, in words. */
export interface Note { text: string; source: string | null; of: string | null }
/** What was decided since the programs looked. Plain JSON: keep it to go on after a break. */
export interface Decisions {
  /** Tables that nobody proposes. `same_as`: a person said that the other one counts, or said nothing and the other one looks better. */
  out: Record<Ref, { why: 'agent' | 'same_as'; said?: string; instead?: string }>
  /** Tables that programs had left out, and that somebody wants to see. */
  brought: Ref[]
  areas: Record<Ref, string>
  /** What a model calls a thing, and what it says about its parts. By the table that leads. */
  things: Record<Ref, { title?: string; said?: Record<Ref, ModelSays> }>
  /** Links that were tried later and hold, by their source. */
  inside: Record<string, TableLink[]>
  across: LinkProposal[]
  /** Links that were tried later, with those that do not hold. */
  tried: number
  notes: Note[]
  model: { model: string; prompt: string } | null
  /** Names and numbers that a model made up, links that cannot be, and texts that nobody can use. Nothing of them was written. */
  thrown: { invented: number; impossible: number; unusable: number }
}
export const noDecisions = (): Decisions => ({
  out: {}, brought: [], areas: {}, things: {}, inside: {}, across: [], tried: 0, notes: [], model: null, thrown: { invented: 0, impossible: 0, unusable: 0 },
})

export interface Part {
  /** `thing crm public.accounts`, `area Finance`, `source erp` */
  id: string
  kind: 'thing' | 'area' | 'source'
  title: string
  /** They are decided on in this order. */
  place: number
}
export interface PooledFind { find: AcrossFind & { area?: string }; part: Part }
export interface Selection {
  tables: readonly Ref[]
  /** Things by the table that leads. One of which a part waits or stays out comes later, or not. */
  things?: readonly Ref[] | 'all'
  /** What a model said about these tables. */
  meanings?: ReadonlyMap<Ref, TableMeaning>
}
/** `agent`: an agent left it out, in its words. `person`: somebody took it out of the map. */
export interface PooledOut { connection: string; table: string; why: WhyLeftOut | 'agent' | 'person'; instead?: string; said?: string }
export type TableState = 'free' | 'in_map' | 'waits' | 'out' | 'not_looked'

const AREA_PLACE = 10_000
const SOURCE_PLACE = 100_000

export class Pool {
  readonly sources: ReadonlyMap<string, DraftSource>
  private readonly byName: ReadonlyMap<string, string>
  private readonly tablesOf = new Map<string, Map<string, TableDescription>>()
  /** The objects of the map, by the tables that they are. */
  private inMap = new Map<Ref, string>()

  /** `waits`: tables about which a person was asked. `language`: in which the map is written. */
  constructor(
    sources: readonly DraftSource[], readonly insides: ReadonlyMap<string, Inside>, readonly proposals: Pick<Proposals, 'things' | 'links' | 'notLooked' | 'tried'>, readonly decisions: Decisions, readonly waits: ReadonlySet<Ref>, private map: BusinessMap, private readonly language = 'en',
  ) {
    this.sources = new Map(sources.map((source) => [source.connection, source]))
    this.byName = new Map(sources.map(({ name, connection }) => [name, connection]))
    for (const [connection, { drafts }] of insides) this.tablesOf.set(connection, new Map(drafts.tables.map((table) => [placeOf(table), table])))
    this.knows(map)
  }

  /** The map as it is now. */
  knows(map: BusinessMap): void {
    this.map = map
    this.inMap = new Map([...this.insides].flatMap(([connection, { drafts }]) => [...objectsIn(map, connection, drafts.tables)].map(([place, { id }]) => [refOf(connection, place), id] as const)))
  }
  connectionOf = (name: string): string => this.byName.get(name)!
  refIn = ({ source, table }: { source: string; table: TableDescription }): Ref => refOf(this.connectionOf(source), placeOf(table))
  table(ref: Ref): TableDescription | undefined {
    const { connection, place } = partsOfRef(ref)
    return this.tablesOf.get(connection)?.get(place)
  }

  /** What the programs left out of each source, with what was decided since. */
  get leftOut(): PooledOut[] {
    const all: PooledOut[] = Object.entries(this.decisions.out).map(([ref, { why, said, instead }]) => { const { connection, place } = partsOfRef(ref); return { connection, table: place, why, ...(instead !== undefined && { instead }), ...(said !== undefined && { said }) } })
    for (const ref of this.takenOut()) { const { connection, place } = partsOfRef(ref); all.push({ connection, table: place, why: 'person' }) }
    const decided = new Set(all.map(({ connection, table }) => refOf(connection, table)))
    for (const [connection, { leftOut }] of this.insides) for (const one of leftOut) if (!decided.has(refOf(connection, one.table))) all.push({ ...one, connection })
    return all.sort((a, b) => (a.connection === b.connection ? (a.table < b.table ? -1 : 1) : a.connection < b.connection ? -1 : 1))
  }
  /** Tables that a person took out of the map. They are not proposed again. */
  private takenOut(): Ref[] {
    const origins = new Set(this.map.removed.flatMap(({ origin }) => origin ?? []))
    if (origins.size === 0) return []
    return [...this.tablesOf].flatMap(([connection, tables]) => [...tables.keys()].filter((place) => !this.inMap.has(refOf(connection, place)) && origins.has(originOf('object', { source: { kind: 'database', ref: connection, place } }) ?? '')).map((place) => refOf(connection, place)))
  }
  private isOut(ref: Ref): boolean {
    const { connection, place } = partsOfRef(ref)
    return ref in this.decisions.out || (this.insides.get(connection)?.leftOut.some(({ table, why }) => table === place && why === 'same_as') ?? false)
  }
  stateOf(ref: Ref): TableState {
    if (this.inMap.has(ref)) return 'in_map'
    if (!this.table(ref)) return 'not_looked'
    return this.waits.has(ref) ? 'waits' : this.isOut(ref) || this.takenOut().includes(ref) ? 'out' : 'free'
  }
  /** What can be written now. */
  get free(): Ref[] {
    const gone = new Set(this.takenOut())
    return [...this.tablesOf].flatMap(([connection, tables]) => [...tables.keys()].map((place) => refOf(connection, place))).filter((ref) => !this.inMap.has(ref) && !this.waits.has(ref) && !this.isOut(ref) && !gone.has(ref))
  }
  /** Links inside of a source that hold, with those that were tried later, and with those that could lead to two tables of which one is out now. */
  linksIn(connection: string): TableLink[] {
    return [...(this.insides.get(connection)?.drafts.links ?? []), ...this.doubts(connection).flatMap(({ links }) => (links.length === 1 ? links : [])), ...(this.decisions.inside[connection] ?? [])]
  }
  /** Columns that could lead to several tables, with the links that are left of them. Those about which a person was asked are among them: their answer says it. */
  doubts(connection: string): { question: OpenQuestion; links: TableLink[] }[] {
    return (this.insides.get(connection)?.drafts.questions ?? []).flatMap((question) => (question.code === 'two_targets' && question.links ? [{ question, links: question.links.filter(({ to }) => !this.isOut(refOf(connection, placeOf(to)))) }] : []))
  }
  get linksAcross(): LinkProposal[] { return [...this.proposals.links, ...this.decisions.across] }

  /** What several sources know, without the tables that are out. A thing goes with its leading part, because the keys of the others were tried against those of that one. */
  get things(): readonly ThingProposal[] {
    const gone = JSON.stringify([Object.keys(this.decisions.out), this.decisions.things])
    if (this.cut?.gone !== gone) this.cut = {
      gone,
      things: this.proposals.things.flatMap((thing) => {
        const words = this.decisions.things[this.leadOf(thing)]
        // two systems can count different things with the same numbers, such as a parcel that came back and the money that was paid back for it. Names and comments say it, and no number does
        const parts = thing.parts.filter((part) => !this.isOut(this.refIn(part)) && words?.said?.[this.refIn(part)]?.same !== 'no')
        if (parts.length < 2 || parts[0] !== thing.parts[0]) return []
        const sources = new Set(parts.map(({ source }) => source))
        return [{
          ...thing, ...(words?.title !== undefined && { title: words.title }), parts: parts.map((part) => { const said = words?.said?.[this.refIn(part)]; return said ? { ...part, said } : part }),
          fields: thing.fields.flatMap((field) => { const columns = field.columns.filter(({ source }) => sources.has(source)); return columns.length < 2 ? [] : [{ ...field, columns }] }),
        }]
      }),
    }
    return this.cut.things
  }
  private cut: { gone: string; things: ThingProposal[] } | null = null
  leadOf = ({ parts }: Pick<ThingProposal, 'parts'>): Ref => this.refIn(parts[0]!)
  thing(lead: Ref): ThingProposal | undefined { return this.things.find((thing) => this.leadOf(thing) === lead) }
  /** The thing that this table is a part of. */
  thingWith(ref: Ref): ThingProposal | undefined { return this.things.find(({ parts }) => parts.some((part) => this.refIn(part) === ref)) }
  /** Whether each of its tables can be in the map now. */
  isWhole = ({ parts }: Pick<ThingProposal, 'parts'>): boolean => parts.every((part) => { const state = this.stateOf(this.refIn(part)); return state === 'free' || state === 'in_map' })

  partOf(ref: Ref): Part {
    const at = this.things.findIndex(({ parts }) => parts.some((part) => this.refIn(part) === ref))
    if (at !== -1) {
      const thing = this.things[at]!
      return { id: `thing ${this.leadOf(thing)}`, kind: 'thing', title: thing.title ?? firstLarge(thing.name), place: at }
    }
    const { connection } = partsOfRef(ref)
    const area = this.decisions.areas[ref]
    return area !== undefined ? { id: `area ${area}`, kind: 'area', title: area, place: AREA_PLACE } : { id: `source ${connection}`, kind: 'source', title: this.sources.get(connection)?.name ?? connection, place: SOURCE_PLACE + [...this.sources.keys()].indexOf(connection) }
  }

  /**
   * The drafts of these tables, with each link whose other end is in the map or comes with it, and of these things with their tables. What the map has from the same place is not drafted
   * again, so the same selection a second time gives nothing. `not`: proposals that became no draft. `opened`: tables that the map has, and that are only now brought together with others.
   */
  finds({ tables, things = [], meanings = new Map() }: Selection, at: string): { finds: PooledFind[]; not: NotDrafted[]; opened: AcrossFind[] } {
    const free = new Set(this.free)
    const chosen = this.things.filter((thing) => (things === 'all' || things.includes(this.leadOf(thing))) && this.isWhole(thing) && !this.hasThing(thing))
    const only = new Set([...tables, ...chosen.flatMap(({ parts }) => parts.map(this.refIn))].filter((ref) => free.has(ref)))
    const model = this.decisions.model
    let world = this.map
    const found: PooledFind[] = []
    /** By `object/accounts`: what links of this selection lead to. */
    const placed = new Map<string, { part: Part; area?: string }>([...this.inMap].map(([ref, id]) => [entryKey('object', id), { part: this.partOf(ref), ...(ref in this.decisions.areas && { area: this.decisions.areas[ref]! }) }]))
    const add = (find: AcrossFind, { part, area }: { part: Part; area?: string }): void => {
      found.push({ find: { ...find, ...(area !== undefined && { area }) }, part })
      placed.set(entryKey(find.kind, find.content.id!), { part, ...(area !== undefined && { area }) })
      world = { ...world, entries: [...world.entries, { kind: find.kind, content: find.content, state: 'draft', writtenBy: { kind: 'program', name: '' }, origin: originOf(find.kind, find.content) ?? undefined } as unknown as MapEntry] }
    }
    const withArea = (ref: Ref) => ({ part: this.partOf(ref), ...(ref in this.decisions.areas && { area: this.decisions.areas[ref]! }) })
    const addLink = (find: AcrossFind): void => {
      const ends = endsOf(find.content).flatMap((end) => placed.get(end) ?? [])
      const last = lastOf(ends)
      if (last) add(find, { part: last.part, ...(ends[0]!.area !== undefined && { area: ends[0]!.area }) })
    }

    for (const [connection, { drafts }] of this.insides) {
      const own = new Map(drafts.tables.map((table) => [tableKey(table), refOf(connection, placeOf(table))]))
      const said = new Map([...own].flatMap(([key, ref]) => { const meaning = meanings.get(ref); return meaning ? [[key, meaning] as const] : [] }))
      const places = new Set([...only].flatMap((ref) => { const one = partsOfRef(ref); return one.connection === connection ? [one.place] : [] }))
      const inside = findsInside(drafts, { connection, map: world, at, only: places, meanings: said, model, links: this.linksIn(connection) })
      for (const { table, find } of inside.objects) add(find, withArea(refOf(connection, table)))
      for (const { find } of inside.links) addLink(find)
    }

    const there = new Set([...this.inMap.keys(), ...only])
    const here = new Set(chosen.map(this.leadOf))
    const links = this.linksAcross.filter(({ from, to }) => {
      if (!there.has(this.refIn(from)) || !there.has(this.refIn(to))) return false
      const goal = this.thingWith(this.refIn(to))
      // it leads to the thing, which may come later
      return !goal || here.has(this.leadOf(goal)) || this.isInThing(this.refIn(to))
    })
    const sources = [...this.sources.values()].map(({ name, connection }): DraftedSource => ({ name, connection, tables: this.insides.get(connection)?.drafts.tables ?? [], asks: true }))
    const across = draftsAcross({ things: chosen, links, known: this.linksAcross, ...(model && { model: { ...model, questions: 0, usage: { input: 0, output: 0 }, silent: 0, why: null, thrown: { invented: 0, impossible: 0, unusable: 0, examples: [] } } }) }, { sources, map: world, at, language: this.language })
    for (const find of across.finds) {
      if (find.kind === 'link') { addLink(find); continue }
      const [first] = [find.content.source].flat()
      const ref = first?.kind === 'database' && first.place !== undefined ? refOf(first.ref, first.place) : null
      const objects = new Set(Object.values((find.content.in ?? {}) as Record<string, { object?: string }>).map(({ object }) => object))
      // one that a person wrote lies where they said, and gets another part here
      const lead = ref !== null && this.table(ref) ? ref : chosen.map(this.leadOf).find((one) => objects.has(this.inMap.get(one) ?? ''))
      if (lead !== undefined) add(find, withArea(lead))
    }
    return { finds: found, not: across.not, opened: this.opensWays(found) }
  }
  /**
   * Agents bring tables together only by fields whose table says so. A table can be written long before somebody finds what it leads to, so the fields of each new link, and the keys of each new
   * thing, get this right here: in the finds themselves, and in what the map has, where it is a change that waits when somebody has approved the table. A field that is closed stays closed.
   */
  private opensWays(found: PooledFind[]): AcrossFind[] {
    const wanted = new Map<string, Set<string>>()
    const things = new Map([...this.map.entries, ...found.map(({ find }) => find)].flatMap(({ kind, content }) => (kind === 'thing' ? [[content.id!, Object.values((content.in ?? {}) as Record<string, { object?: string }>)] as const] : [])))
    for (const { find } of found) for (const [object, fields] of joinedBy(find, things)) wanted.set(object, new Set([...(wanted.get(object) ?? []), ...fields]))
    for (const one of found) {
      const open = one.find.kind === 'object' ? withJoins(one.find.content, wanted.get(one.find.content.id!)) : null
      if (open) { one.find = { ...one.find, content: open }; wanted.delete(open.id!) }
    }
    return this.map.entries.flatMap((entry): AcrossFind[] => {
      const content = entry.kind === 'object' && entry.state !== 'outdated' ? withJoins(entry.content, wanted.get(entry.content.id)) : null
      return content ? [{ kind: 'object', content }] : []
    })
  }
  /** Where entries of the map belong now, by `object/accounts`: a thing can have got its name since they were written, or have turned out to be two. One of which nobody knows it is not there. */
  partsNow(keys: readonly string[]): Map<string, Part> {
    const placed = new Map([...this.inMap].map(([ref, id]) => [entryKey('object', id), { part: this.partOf(ref) }]))
    const wanted = new Set(keys)
    for (const { kind, content } of this.map.entries) {
      if (kind !== 'thing') continue
      const own = Object.values((content.in ?? {}) as Record<string, { object?: string }>).flatMap(({ object }) => placed.get(entryKey('object', object ?? '')) ?? [])
      // one that only one system keeps, and others only name, belongs where its table does
      const part = own.find((one) => one.part.kind === 'thing') ?? lastOf(own)
      if (part) placed.set(entryKey('thing', content.id!), part)
    }
    for (const { kind, content } of this.map.entries) {
      const key = entryKey(kind, content.id!)
      const last = kind === 'link' && wanted.has(key) ? lastOf(endsOf(content).flatMap((end) => placed.get(end) ?? [])) : undefined
      if (last) placed.set(key, last)
    }
    return new Map(keys.flatMap((key) => { const one = placed.get(key); return one ? [[key, one.part] as const] : [] }))
  }
  /** Things of the map with this table. */
  private holders(ref: Ref): MapEntry[] {
    const id = this.inMap.get(ref)
    return id === undefined ? [] : this.map.entries.filter(({ kind, content }) => kind === 'thing' && Object.values((content.in ?? {}) as Record<string, { object?: string }>).some(({ object }) => object === id))
  }
  private isInThing = (ref: Ref): boolean => this.holders(ref).length > 0
  /** Whether a thing of the map has all of its tables. */
  hasThing({ parts: [first, ...others] }: ThingProposal): boolean {
    return this.holders(this.refIn(first!)).some((entry) => others.every((part) => this.holders(this.refIn(part)).includes(entry)))
  }
  /** Things that the map does not have yet and whose tables can all be there. */
  get openThings(): ThingProposal[] { return this.things.filter((thing) => this.isWhole(thing) && !this.hasThing(thing)) }
}

/** The fields by which a link or a thing brings tables together, by the object that has them. `things`: the parts of each, for a link by a field of one that is a single table. */
function joinedBy({ kind, content }: AcrossFind, things: ReadonlyMap<string, readonly { object?: string }[]>): Array<[object: string, fields: string[]]> {
  interface End { object?: string; thing?: string; fields?: string[] }
  const { from, to, in: parts } = content as { from?: End; to?: End; in?: Record<string, { object?: string; key?: string | string[] }> }
  const objectOf = (end?: End): string | undefined => { const [one, more] = end?.thing === undefined ? [] : things.get(end.thing) ?? []; return end?.object ?? (more === undefined ? one?.object : undefined) }
  const ends = kind === 'link' ? [from, to].map((end) => [objectOf(end), end?.fields] as const) : kind === 'thing' ? Object.values(parts ?? {}).map(({ object, key }) => [object, key === undefined ? [] : [key].flat()] as const) : []
  return ends.flatMap(([object, fields]) => (object !== undefined && fields !== undefined ? [[object, fields]] : []))
}
/** The same object, whose tables agents may bring together by these fields. Null: they may already, or nobody may. */
function withJoins<Of extends object>(content: Of, names: ReadonlySet<string> | undefined): Of | null {
  const fields = (content as { fields?: Record<string, { agents_may?: unknown; personal?: unknown }> }).fields ?? {}
  const more = [...(names ?? [])].flatMap((name) => { const field = Object.hasOwn(fields, name) ? fields[name]! : undefined; const may = field?.agents_may; return Array.isArray(may) && !may.includes('join') && field!.personal !== true ? [[name, { ...field, agents_may: [...may, 'join'] }] as const] : [] })
  return more.length === 0 ? null : { ...content, fields: { ...fields, ...Object.fromEntries(more) } }
}
/** What a link joins. */
const endsOf = (content: object): string[] => {
  const { from, to } = content as Record<'from' | 'to', { object?: string; thing?: string }>
  return [from, to].map((end) => (end.thing !== undefined ? entryKey('thing', end.thing) : entryKey('object', end.object ?? '')))
}
/** A link belongs where the later one of its ends does, so that nobody decides about a link before both of its ends. */
const lastOf = <T extends { part: Part }>(ends: readonly T[]): T | undefined => ends.toSorted((a, b) => b.part.place - a.part.place || (a.part.title < b.part.title ? 1 : -1))[0]
const firstLarge = (word: string): string => (word === '' ? word : word[0]!.toUpperCase() + word.slice(1))
