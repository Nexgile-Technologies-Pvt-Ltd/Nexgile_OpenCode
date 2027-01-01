/**
 * What people do with the records that the documents of a knowledge base name (USE-11, #2475, docs/agents/knowledge-facts.md): choose the things of the business map for a base, and say which
 * one is meant where a name fits several.
 *
 * - The rights of the base hold, those of each document, and those of each record. Whoever sees no row of a list in its source hears neither how many documents name one nor which names are open.
 * - Only a person chooses a list and says who is meant: the list is read with their rights from then on, and a program or an agent stands for nobody.
 * - No key and no word of a document goes into the record of the area, which nobody can delete.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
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
import { isNone, type RecordNow } from './door.ts'
import type { RecordSeals } from './seals.ts'
import { thingsToName } from './source.ts'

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

/** What a name or a number means for one person now, in one thing of the map that a base has. One record: it is that one. Several: nobody has said which. */
export interface MeantInBase {
  kind: string
  package: string
  thing: string
  title: string
  connection: string
  records: RecordNow[]
  /** Others fit, too. */
  hasMore: boolean
}

const WHY: Record<NoWay | 'no_package' | 'away', string> = {
  off: 'Questions over several sources are off in this area.', stopped: 'A person has stopped this connection, or the whole area.', no_person: 'You have no role in this area any more.',
  no_thing: 'The business map has no such thing, or a document cannot name it: its number takes several fields, or agents may not use it.', no_rights: 'With your roles you see no row of this list, or the map holds it back.',
  no_access: 'This package has no access to the connection.', no_connection: 'The connection is not set up in this area.', not_connected: 'You have not connected your own account of this system yet.',
  no_package: 'No version of this package is in use.', away: 'The source of this list gives no answer now.',
}
const PERSON_ONLY = 'Only a person can do this: the list is read with their rights.'
const WITHIN_MS = 15_000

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
   * The records of the map that a name means, for a page that leads from a name in the documents or in the facts of a base to its record (USE-7). Each source is asked now, with the
   * rights of this person: of a record that they may not see nothing is said, as of a name that nobody knows. `away`: the titles of things whose source gave no answer.
   */
  async meant(areaId: string, asker: Asker, id: string, said: string): Promise<{ found: MeantInBase[]; away: string[] }> {
    if (asker.kind !== 'person') throw new RecordsRefused('person_only', 'Only a person sees the records, because each of them is read with the rights of that person.')
    const kinds = await this.parts.store.inArea(areaId, async (tx) => { await this.open(tx, areaId, asker, id, 'search'); return listRecordKinds(tx, id) }, 'records.meant')
    const away: string[] = []
    const found = await Promise.all(kinds.map(async (kind): Promise<MeantInBase[]> => {
      const way = await this.wayFor(areaId, kind, asker.id)
      if ('why' in way) return []
      const got = await way.door.find(way.source, said, AbortSignal.timeout(WITHIN_MS), { isWhole: true })
      if (isNone(got)) { away.push(way.source.title); return [] }
      return got.records.length === 0 ? [] : [{ kind: kind.id, package: kind.package, thing: kind.thing, title: way.source.title, connection: way.source.connection, records: got.records, hasMore: got.hasMore }]
    }))
    return { found: found.flat(), away }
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

  private async wayFor(areaId: string, { package: of, thing }: { package: string; thing: string }, person: string): Promise<OpenWay | { why: NoWay | 'no_package' }> {
    const active = (await this.parts.packages(areaId)).find(({ pkg }) => pkg.manifest.name === of)
    if (!active) return { why: 'no_package' }
    const { timeZone } = (await this.parts.store.inArea(areaId, (tx) => getArea(tx), 'records.area'))!
    return this.parts.wayTo({ areaId, package: { name: of, digest: active.digest }, thing, person, timeZone })
  }
}
