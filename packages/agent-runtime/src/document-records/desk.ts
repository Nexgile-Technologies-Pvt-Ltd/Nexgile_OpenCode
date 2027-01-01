/**
 * What people do with the records that the documents of a knowledge base name (USE-11, #2475, docs/agents/knowledge-facts.md): choose the things of the business map for a base, and say which
 * one is meant where a name fits several.
 *
 * - The rights of the base hold, those of each document, and those of each record. Whoever sees no row of a list in its source hears neither how many documents name one nor which names are open.
 * - Only a person chooses a list and says who is meant: the list is read with their rights from then on, and a program or an agent stands for nobody.
 * - No key and no word of a document goes into the record of the area, which nobody can delete.
 */
import type { AgentPackage, BusinessObject } from '@nexgile/agent-spec/schema'
import { asRead } from '@nexgile/agent-spec/signs'
import type { Clock } from '../contracts/index.ts'
import type { DocumentsWay, NoWay, OpenWay } from '../gateway/of-documents.ts'
import { baseFor, BaseRefused, standsOutside } from '../knowledge-bases/allowed.ts'
import { actorOf, madeByOf } from '../knowledge-bases/of-version.ts'
import { type Asker, readerOf } from '../knowledge-bases/rights.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from '../knowledge-bases/there.ts'
import { addAreaEvent } from '../record/index.ts'
import type { OutsideOfBases } from '../search/index.ts'
import {
  addRecordKind, type AreaTx, askedNames, askNamedAgain, type BaseRow, decideNamed, getArea, getNamed, getRecordKind, listRecordKinds, lookAgain, MOST_RECORD_KINDS, type RecordKindRow, type RecordOfDocument, removeRecordKind, type Store,
} from '../store/index.ts'
import { type AroundRecord, linksAround, partsAround, sourceAt } from './around.ts'
import { isNone, type NoRecords, type RecordNow, type Row } from './door.ts'
import type { RecordSeals } from './seals.ts'
import { type RecordSource, thingsToName } from './source.ts'

/**
 * - `person_only`: a program cannot say this
 * - `is_there`: the base has this thing already
 * - `too_many_things`: it has as many as it may have
 * - `no_way`: the list cannot be asked with the rights of this person, and the message says why
 * - `changed`: the name is not asked any more, or the records that fit are others now
 * - `switched_off`: questions over several sources are off in this area
 */
export type RecordsRefusal = 'person_only' | 'is_there' | 'too_many_things' | 'no_way' | 'changed' | 'switched_off'
export class RecordsRefused extends Error {
  override readonly name = 'RecordsRefused'
  constructor(readonly code: RecordsRefusal, message: string, /** For `no_way`. */ readonly why: NoWay | 'no_package' | 'away' | null = null) {
    super(message)
  }
}

export interface RecordDeskParts {
  store: Store
  clock: Clock
  seals: RecordSeals
  there?: RightsThere
  outside?: Pick<OutsideOfBases, 'of'>
  isOn(areaId: string): boolean
  /** The releases that new runs take. */
  packages(areaId: string): Promise<Array<{ digest: string; pkg: AgentPackage }>>
  wayTo(way: DocumentsWay): Promise<OpenWay | { why: NoWay }>
  /** A base has to be compared. */
  ring(): void
}

export interface RecordKindView extends Pick<RecordKindRow, 'id' | 'package' | 'thing' | 'madeBy' | 'madeAt' | 'lookedAt' | 'problem' | 'problemSince'> {
  /** As the map calls them. Null: it has the thing no more. */
  title: string | null
  from: string | null
  connection: string | null
  isComparing: boolean
  /** Null: this person sees none of the records, so they do not hear how many there are. */
  counts: { records: number; documents: number; asked: number } | null
}
export interface RecordsView {
  isOn: boolean
  may: { set: boolean; compare: boolean; decide: boolean }
  kinds: RecordKindView[]
  /** What the packages of this area have beside those. Only for whoever may choose. */
  choices: Array<{ package: string; packageTitle: string; thing: string; title: string; from: string; connection: string }>
}
export interface OpenRecordName {
  id: string
  kind: string
  title: string
  document: { name: string; title: string }
  /** The part of its text, from 1, and how people call the place. */
  part: number
  place: string
  said: string
  /** In the order of how likely they are. */
  mayBe: Array<Pick<RecordNow, 'key' | 'name' | 'town'>>
  /** Who has said that it is the one in `mayBe`, or, when nothing stands there, that it is none. Null: nobody yet. */
  decided: { by: string; at: Date } | null
}

/** How the texts of a field are read: `amount`: a number with a point, `moment`: in any time zone, `flag`: true or false. */
export interface ColumnNow { name: string; title: string; reads: 'text' | 'amount' | 'moment' | 'flag'; currency: string | null; /** The field of the same row that names it. */ currencyField: string | null }
/** What one source has of a record, for one person now. `none`: no row that they may see. `away`: no answer. `not_connected`: they have not connected their own account of it. */
export interface RowsOfSource {
  /** As the map calls the object: "Accounts of the CRM". */
  title: string
  connection: string
  state: 'there' | 'none' | 'away' | 'stopped' | 'not_connected'
  columns: ColumnNow[]
  rows: Row[]
  hasMore: boolean
}
function columnOf(name: string, { fields }: Pick<BusinessObject, 'fields'>): ColumnNow {
  const field = fields[name]!
  const [format, currency, currencyField] = field.type === 'string' ? [field.format, field.currency ?? null, field.currency_field ?? null] : [undefined, null, null]
  return { name, title: field.title ?? name, reads: field.type === 'boolean' ? 'flag' : format === 'decimal' ? 'amount' : format === 'date-time' ? 'moment' : 'text', currency, currencyField }
}
const awayOf = ({ from: title, connection }: Pick<RecordSource, 'from' | 'connection'>, state: RowsOfSource['state'] = 'away'): RowsOfSource => ({ title, connection, state, columns: [], rows: [], hasMore: false })
/** What a name means for one person now, in one thing of the map that a base has. */
export interface RecordsAround {
  kind: string
  package: string
  thing: string
  title: string
  connection: string
  /** One record: it is that one. Several: nobody has said which. */
  records: Array<Pick<RecordNow, 'key' | 'name' | 'town'>>
  /** Others fit, too. */
  hasMore: boolean
  /** When it is one record: the same in each of its sources. */
  sources: RowsOfSource[]
  /** And the lists whose rows name it, which nobody has asked yet. */
  lists: Array<{ link: string; /** "Invoices" */ title: string; /** What the map says of the link: "went to". */ how: string; connection: string }>
}
/** A name of a thing, and what the facts of the base call such a thing: "Customer". */
export interface NamedThing { names: readonly string[]; kind: string }

const WHY: Record<NoWay | 'no_package' | 'away', string> = {
  off: 'Questions over several sources are off in this area.', stopped: 'A person has stopped this connection, or the whole area.', no_person: 'You have no role in this area any more.',
  no_thing: 'The business map has no such thing, or a document cannot name it: its number takes several fields, or agents may not use it.', no_rights: 'With your roles you see no row of this list, or the map holds it back.',
  no_access: 'This package has no access to the connection.', no_connection: 'The connection is not set up in this area.', not_connected: 'You have not connected your own account of this system yet.',
  no_package: 'No version of this package is in use.', away: 'The source of this list gives no answer now.',
}
const PERSON_ONLY = 'Only a person can do this: the list is read with their rights.'
const WITHIN_MS = 15_000
/** So many of the names of a thing are looked for, one after the other, until one is known. */
const MOST_NAMES = 4
/** More rows of one source are one record only by mistake. */
const MOST_ROWS_OF_RECORD = 5
export const MOST_ROWS_OF_LIST = 20
/** Why a source that this person could ask says nothing now. Every other reason is theirs to know from somewhere else, and is not said here. */
const SAID_WHY: Partial<Record<NoWay | 'no_package', RowsOfSource['state']>> = { stopped: 'stopped', no_connection: 'away', not_connected: 'not_connected' }

export class RecordDesk {
  private readonly there: RightsThere

  constructor(private readonly parts: RecordDeskParts) {
    this.there = parts.there ?? ONLY_HERE
  }

  async view(areaId: string, asker: Asker, id: string): Promise<RecordsView> {
    const { store, packages } = this.parts
    const isOn = this.parts.isOn(areaId)
    const { rows, may, inUse } = await store.inArea(areaId, async (tx) => {
      const { base, may } = await this.open(tx, areaId, asker, id, 'search', 'change')
      return { rows: await listRecordKinds(tx, id), may, inUse: base.inUse }
    }, 'records.view')
    const all = await packages(areaId)
    const sources = new Map(all.map(({ pkg }) => [pkg.manifest.name, { title: pkg.manifest.title, things: new Map(thingsToName(pkg).map((source) => [source.thing, source])) }]))
    const kinds = await Promise.all(rows.map(async ({ id: kind, package: of, thing, madeBy, madeAt, lookedAt, problem, problemSince, version, listMark, records, documents, asked }): Promise<RecordKindView> => {
      const source = sources.get(of)?.things.get(thing) ?? null
      const way = isOn && asker.kind === 'person' && (may.change || may.search) ? await this.wayFor(areaId, { package: of, thing }, asker.id) : null
      return {
        id: kind, package: of, thing, madeBy, madeAt, lookedAt, problem, problemSince, title: source?.title ?? null, from: source?.from ?? null, connection: source?.connection ?? null,
        isComparing: problem === null && (lookedAt === null || version !== inUse || listMark === null), counts: way !== null && !('why' in way) ? { records, documents, asked } : null,
      }
    }))
    const has = new Set(rows.map((one) => `${one.package}\n${one.thing}`))
    const isPerson = asker.kind === 'person'
    return {
      isOn, may: { set: may.set && isPerson, compare: may.change && isPerson, decide: may.change && may.search && isPerson }, kinds,
      choices: !may.set || !isOn ? [] : [...sources].flatMap(([name, { title: packageTitle, things }]) => [...things.values()].flatMap(({ thing, title, from, connection }) => (has.has(`${name}\n${thing}`) ? [] : [{ package: name, packageTitle, thing, title, from, connection }]))),
    }
  }

  /** From now on the list is read with the rights of this person. */
  async add(areaId: string, asker: Asker, id: string, { package: of, thing }: { package: string; thing: string }): Promise<string> {
    const { store, clock } = this.parts
    if (!this.parts.isOn(areaId)) throw new RecordsRefused('switched_off', WHY.off)
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', PERSON_ONLY)
    await store.inArea(areaId, (tx) => this.open(tx, areaId, asker, id, 'set'), 'records.may_add')
    const way = await this.wayFor(areaId, { package: of, thing }, asker.id)
    if ('why' in way) throw new RecordsRefused('no_way', WHY[way.why], way.why)
    const kind = Bun.randomUUIDv7()
    await store.inArea(areaId, async (tx) => {
      await this.open(tx, areaId, asker, id, 'set', undefined, true)
      const before = await listRecordKinds(tx, id)
      if (before.some((one) => one.package === of && one.thing === thing)) throw new RecordsRefused('is_there', 'This knowledge base has this thing already.')
      if (!(await addRecordKind(tx, { id: kind, base: id, package: of, thing, madeBy: asker.id, at: clock.now() }))) throw new RecordsRefused('too_many_things', `A knowledge base takes at most ${MOST_RECORD_KINDS} things from the business map.`)
      await addAreaEvent(tx, clock, { type: 'base.records_added', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, package: of, thing, connection: way.source.connection } })
    }, 'records.add')
    this.parts.ring()
    return kind
  }

  /** What was found goes with it. */
  async remove(areaId: string, asker: Asker, id: string, kind: string): Promise<void> {
    const { store, clock } = this.parts
    await store.inArea(areaId, async (tx) => {
      await this.open(tx, areaId, asker, id, 'set', undefined, true)
      const row = await getRecordKind(tx, id, kind)
      // a second request after an answer that got lost
      if (!row || !(await removeRecordKind(tx, id, kind))) return
      await addAreaEvent(tx, clock, { type: 'base.records_removed', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, package: row.package, thing: row.thing } })
    }, 'records.remove')
  }

  /** Reads the list now and not in the night. Where the person whose rights it has can see it no more, it has those of this one from now on. */
  async compare(areaId: string, asker: Asker, id: string, kind: string): Promise<void> {
    const { store, clock } = this.parts
    if (!this.parts.isOn(areaId)) throw new RecordsRefused('switched_off', WHY.off)
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', PERSON_ONLY)
    const { row, may } = await store.inArea(areaId, async (tx) => ({ may: (await this.open(tx, areaId, asker, id, 'change')).may, row: await getRecordKind(tx, id, kind) }), 'records.may_compare')
    if (!row) throw new BaseRefused('not_there', 'This knowledge base has no such thing from the business map.')
    const isLost = may.set && row.problem !== null && ['no_person', 'no_rights', 'not_connected'].includes(row.problem)
    if (isLost) {
      const way = await this.wayFor(areaId, row, asker.id)
      if ('why' in way) throw new RecordsRefused('no_way', WHY[way.why], way.why)
    }
    await store.inArea(areaId, async (tx) => {
      if (!(await lookAgain(tx, id, kind, { at: clock.now(), ...(isLost && { madeBy: asker.id }) }))) return
      await addAreaEvent(tx, clock, { type: 'base.records_compared_again', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, package: row.package, thing: row.thing, withTheirRights: isLost } })
    }, 'records.compare')
    this.parts.ring()
  }

  /** Names that fit several records, for somebody who may read the document and see all of these records. `decided`: those of which a person has said which one it is. */
  async openNames(areaId: string, asker: Asker, id: string, { after = '0', limit = 20, decided = false }: { after?: string; limit?: number; decided?: boolean } = {}): Promise<{ names: OpenRecordName[]; next: string | null; notAsked: string[] }> {
    const { store } = this.parts
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', 'Only a person sees the names, because each of these records is read with the rights of that person.')
    if (!this.parts.isOn(areaId)) return { names: [], next: null, notAsked: [] }
    const { found: rows, closed, gone, sources } = await readAsThere(this.there, areaId, id, () => store.inArea(areaId, async (tx) => {
      const { base, may } = await this.open(tx, areaId, asker, id, 'change')
      if (!may.search) return []
      return askedNames(tx, id, { readers: await this.there.namesOf(tx, base, readerOf(asker)), after, limit: limit + 1, decided })
    }, 'records.asked'), (found) => found.map(({ name }) => name))
    const page = rows.slice(0, limit)
    const names = (await Promise.all([...Map.groupBy(page.filter(({ name }) => !closed.has(name) && !gone.has(name)), ({ kind }) => kind).values()].map((those) => this.withRecords(areaId, asker.id, those)))).flat()
    const order = new Map(page.map(({ id: one }, at) => [one, at]))
    return { names: names.sort((a, b) => order.get(a.id)! - order.get(b.id)!), next: rows.length > limit ? page.at(-1)!.id : null, notAsked: [...sources] }
  }

  private async withRecords(areaId: string, person: string, rows: ReadonlyArray<RecordOfDocument & { name: string; title: string }>): Promise<OpenRecordName[]> {
    const way = await this.wayFor(areaId, rows[0]!, person)
    if ('why' in way) return []
    const opened = rows.map((row) => ({ row, ...this.parts.seals.open(areaId, row.kind, row) }))
    const seen = await way.door.seen(way.source, [...new Set(opened.flatMap(({ keys }) => keys))], AbortSignal.timeout(WITHIN_MS))
    if (isNone(seen)) return []
    return opened.flatMap(({ row, keys, said }) => {
      const there = keys.map((key) => [key, seen.get(key)] as const)
      // that there is another one is nothing that this person may hear
      if (there.some(([, one]) => one === undefined)) return []
      return [{ id: row.id, kind: row.kind, title: way.source.title, document: { name: row.name, title: row.title }, part: row.part, place: row.place, said, mayBe: there.map(([, one]) => ({ key: one!.key, name: one!.name, town: one!.town })),
        decided: row.decidedBy === null ? null : { by: row.decidedBy, at: row.decidedAt! } }]
    })
  }

  /**
   * The records of a thing of the facts, for its page (USE-7, #2471). Where the map has things that are called as its kind is, only those are looked for. Every source is asked now, with the
   * rights of this person: what is not for them is not there. That somebody has looked stands in the record of the area, without a name or a number.
   */
  async around(areaId: string, asker: Asker, id: string, named: NamedThing): Promise<{ found: RecordsAround[]; closed: Array<Pick<RowsOfSource, 'title' | 'connection' | 'state'>> }> {
    const { kinds, packages } = await this.kindsFor(areaId, asker, id, named)
    const closed: Array<Pick<RowsOfSource, 'title' | 'connection' | 'state'>> = []
    const found = (await Promise.all(kinds.map(async (kind): Promise<RecordsAround[]> => {
      const way = await this.wayFor(areaId, kind, asker.id)
      const source = packages.get(kind.package)?.things.get(kind.thing)
      if ('why' in way) {
        const state = SAID_WHY[way.why]
        if (state && source) closed.push({ title: source.title, connection: source.connection, state })
        return []
      }
      const { title, connection } = way.source
      const got = await this.byNames(way, named.names)
      if (isNone(got)) { closed.push({ title, connection, state: 'away' }); return [] }
      if (got.records.length === 0) return []
      const one = got.records.length === 1 && !got.hasMore ? got.records[0]! : null
      const { pkg } = packages.get(kind.package)!
      const [sources, lists] = one === null ? [[], []] : await Promise.all([
        Promise.all(partsAround(kind.thing, pkg).map((part) => this.rowsAt(areaId, asker.id, kind, pkg, { part }, one.keys, MOST_ROWS_OF_RECORD))),
        Promise.all(linksAround(kind.thing, pkg).map(async (link) => {
          const list = await this.wayFor(areaId, kind, asker.id, { link })
          return 'why' in list ? [] : [{ link, title: list.source.from, how: pkg.links[link]!.title, connection: list.source.connection }]
        })),
      ])
      return [{ kind: kind.id, package: kind.package, thing: kind.thing, title, connection, records: got.records.map(({ key, name, town }) => ({ key, name, town })), hasMore: got.hasMore, sources: sources.flatMap((each) => each ?? []), lists: lists.flat() }]
    }))).flat()
    const asked = [...new Set([...found.flatMap(({ connection, sources }) => [connection, ...sources.map((each) => each.connection)]), ...closed.flatMap(({ connection, state }) => (state === 'away' ? [connection] : []))])].sort()
    await this.noteSeen(areaId, asker, id, { things: kinds.map(({ package: of, thing }) => `${of}/${thing}`), connections: asked, list: null })
    return { found, closed }
  }

  /** The first rows of one list whose rows name the record. Null: it has no such list any more, for this person, or nobody can say now which record is meant. */
  async listAround(areaId: string, asker: Asker, id: string, named: NamedThing, { kind: of, link }: { kind: string; link: string }): Promise<RowsOfSource | null> {
    const { kinds, packages } = await this.kindsFor(areaId, asker, id, named)
    const kind = kinds.find((one) => one.id === of)
    const way = kind && (await this.wayFor(areaId, kind, asker.id))
    if (!kind || !way || 'why' in way) return null
    const first = way.source
    const got = await this.byNames(way, named.names)
    const list = isNone(got) ? awayOf(first) : got.records.length !== 1 || got.hasMore ? null : await this.rowsAt(areaId, asker.id, kind, packages.get(kind.package)!.pkg, { link }, got.records[0]!.keys, MOST_ROWS_OF_LIST)
    const asked = list && ['there', 'none', 'away'].includes(list.state) ? [first.connection, list.connection] : [first.connection]
    await this.noteSeen(areaId, asker, id, { things: [`${kind.package}/${kind.thing}`], connections: [...new Set(asked)].sort(), list: link })
    return list
  }

  private async noteSeen(areaId: string, asker: Asker, base: string, { things, connections, list }: { things: string[]; connections: string[]; list: string | null }): Promise<void> {
    const { store, clock } = this.parts
    // nobody was asked
    if (connections.length === 0) return
    await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'base.records_seen', v: 1, actor: actorOf(madeByOf(asker)), details: { base, things, connections, list } }), 'records.seen')
  }

  private async kindsFor(areaId: string, asker: Asker, id: string, { kind }: NamedThing) {
    if (!this.parts.isOn(areaId)) throw new RecordsRefused('switched_off', WHY.off)
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', 'Only a person sees the records, because each of them is read with the rights of that person.')
    const rows = await this.parts.store.inArea(areaId, async (tx) => { await this.open(tx, areaId, asker, id, 'search'); return listRecordKinds(tx, id) }, 'records.around')
    const packages = new Map((await this.parts.packages(areaId)).map(({ pkg }) => [pkg.manifest.name, { pkg, things: new Map(thingsToName(pkg).map((source) => [source.thing, source])) }]))
    const isCalled = (one: RecordKindRow): boolean => packages.get(one.package)?.things.get(one.thing)?.called.some((word) => asRead(word) === asRead(kind)) ?? false
    const same = rows.filter(isCalled)
    return { kinds: same.length > 0 ? same : rows, packages }
  }

  /** What the first of these names that the source knows means there. */
  private async byNames({ door, source }: OpenWay, names: readonly string[]): Promise<{ records: RecordNow[]; hasMore: boolean } | NoRecords> {
    const signal = AbortSignal.timeout(WITHIN_MS)
    for (const name of names.slice(0, MOST_NAMES)) {
      const got = await door.find(source, name, signal, { isWhole: true })
      if (isNone(got) || got.records.length > 0) return got
    }
    return { records: [], hasMore: false }
  }

  /** Null: nothing of it is for this person. */
  private async rowsAt(areaId: string, person: string, kind: Pick<RecordKindRow, 'package' | 'thing'>, pkg: AgentPackage, at: AroundRecord, keys: readonly string[], most: number): Promise<RowsOfSource | null> {
    const way = await this.wayFor(areaId, kind, person, at)
    if ('why' in way) {
      const [state, source] = [SAID_WHY[way.why], sourceAt(kind.thing, pkg, at)]
      return state && source ? awayOf(source, state) : null
    }
    const { from: title, connection, table } = way.source
    const got = await way.door.rowsOf(way.source, keys, most, AbortSignal.timeout(WITHIN_MS))
    if (isNone(got)) return awayOf(way.source)
    return { title, connection, state: got.rows.length === 0 ? 'none' : 'there', columns: got.fields.map((name) => columnOf(name, table)), rows: got.rows, hasMore: got.hasMore }
  }

  /** Which one is meant, by its place in `mayBe` with the key that stood there, or that it is none of them. It holds for the next text of this document, too. */
  async decide(areaId: string, asker: Asker, id: string, name: string, choice: { at: number; key: string | null } | 'none'): Promise<void> {
    const { store, clock, seals } = this.parts
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', 'Only a person says who is meant.')
    const changed = () => new RecordsRefused('changed', 'This name is not asked any more, or others fit now. Look again.')
    const row = await store.inArea(areaId, async (tx) => this.namedFor(tx, areaId, asker, id, name), 'records.to_decide')
    if (!row || row.state !== 'asked') throw changed()
    const [open] = await this.withRecords(areaId, asker.id, [row])
    if (!open) throw changed()
    const { keys, said } = seals.open(areaId, row.kind, row)
    const key = choice === 'none' ? null : open.mayBe[choice.at] && open.mayBe[choice.at]!.key === choice.key ? keys[choice.at]! : undefined
    if (key === undefined) throw changed()
    const way = await this.wayFor(areaId, row, asker.id)
    if ('why' in way) throw changed()
    const { bytes, keyId } = seals.seal(areaId, row.kind, { keys: key === null ? [] : [key], said })
    await store.inArea(areaId, async (tx) => {
      if (!(await this.namedFor(tx, areaId, asker, id, name)) || !(await decideNamed(tx, name, { mark: key === null ? null : seals.markOf(areaId, way.space, key), sealed: bytes, keyId, by: asker.id, at: clock.now() }))) throw changed()
      await addAreaEvent(tx, clock, { type: 'base.records_decided', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, package: row.package, thing: row.thing, name, is: key === null ? 'none' : 'one' } })
    }, 'records.decide')
  }

  /** Takes back what somebody has said of a name. The documents are compared once more, and then it is asked again. */
  async askAgain(areaId: string, asker: Asker, id: string, name: string): Promise<void> {
    const { store, clock } = this.parts
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', 'Only a person says who is meant.')
    await store.inArea(areaId, async (tx) => {
      const row = await this.namedFor(tx, areaId, asker, id, name)
      if (!row || !(await askNamedAgain(tx, name))) throw new RecordsRefused('changed', 'Nobody has said anything of this name, or it is asked again already. Look again.')
      await lookAgain(tx, id, row.kind, { at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'base.records_decided', v: 1, actor: actorOf(madeByOf(asker)), details: { base: id, package: row.package, thing: row.thing, name, is: 'open' } })
    }, 'records.ask_again')
    this.parts.ring()
  }

  /** Null: it is not there, or this person may not read the document. */
  private async namedFor(tx: AreaTx, areaId: string, asker: Asker, id: string, name: string) {
    const { base, may } = await this.open(tx, areaId, asker, id, 'change')
    if (!may.search) return null
    const row = await getNamed(tx, id, name)
    if (!row) return null
    const reader = await this.there.namesOf(tx, base, readerOf(asker))
    return row.readers === null || row.readers.some((one) => reader.includes(one)) ? row : null
  }

  private async open(tx: AreaTx, areaId: string, asker: Asker, id: string, needs: 'search' | 'change' | 'set', orElse?: 'change', holds = false): Promise<{ base: BaseRow; may: Awaited<ReturnType<typeof baseFor>>['may'] }> {
    const found = await baseFor(tx, asker, id, needs, { ...(orElse && { orElse }), holds })
    const index = this.parts.outside?.of(areaId, id)
    if (index) throw standsOutside(index, 'Nobody compares them with the business map.')
    return found
  }

  private async wayFor(areaId: string, { package: of, thing }: { package: string; thing: string }, person: string, at?: AroundRecord): Promise<OpenWay | { why: NoWay | 'no_package' }> {
    const active = (await this.parts.packages(areaId)).find(({ pkg }) => pkg.manifest.name === of)
    if (!active) return { why: 'no_package' }
    const { timeZone } = (await this.parts.store.inArea(areaId, (tx) => getArea(tx), 'records.area'))!
    return this.parts.wayTo({ areaId, package: { name: of, digest: active.digest }, thing, person, timeZone, ...(at && { at }) })
  }
}
