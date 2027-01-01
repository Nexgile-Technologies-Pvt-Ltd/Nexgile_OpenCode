/**
 * CMP-3 (#2435): what changes the list of sources: a new one, two that become one, and one that becomes two again. Each runs in the transaction of who calls it, after
 * `lockSources`, and writes its audit row there.
 *
 * Nothing opens by a change of the list. Where Cowork has a way, its own rule decides (store.ts), and the source is closed for the time when Cowork has none any more:
 * then those who look after it open it, or nobody does.
 */
import { freeId, idFrom } from '@nexgile/agent-ontology/entry'
import type { OrgTx } from '@nexgile/db'
import { COMPANY_SOURCE_LIMITS as L, type CompanySourceSide, type CompanySourceWayRef } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { connectionById, type ConnectionRow } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { SourcesEnv } from './env.ts'
import { newOfCowork, wordOfConnection, wordOfTold, wordOfWay } from './found.ts'
import * as store from './store.ts'
import { toldSources, type ToldRow } from './told.ts'

/** Who changes it. `id` null: the platform, for a database that somebody connected before the map was there. */
export interface By {
  id: string | null
  audit: Pick<AuditEventInput<'company_source.created'>, 'ip' | 'userAgent' | 'requestId'>
}
export const ITSELF: By = { id: null, audit: { ip: null, userAgent: null, requestId: null } }

const MANAGER: store.Asker = { userId: null, manages: true }
const conflict = (reason: string, message: string, more: object = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** What stands at the place of a key in an address. */
const RESERVED = ['found', 'apart', 'take-in'] as const

/** A program for the one speaks with the other, and people call both by either name. */
const FAMILY: Readonly<Record<string, string>> = { mariadb: 'mysql' }
const isSameSystem = (one: string, other: string): boolean => (FAMILY[one] ?? one) === (FAMILY[other] ?? other)

const noted = <A extends AuditAction>(env: Pick<SourcesEnv, 'audit'>, tx: OrgTx, by: By, action: A, id: string, details: AuditEventInput<A>['details']): Promise<void> =>
  env.audit.record({ action, orgId: tx.orgId, actor: by.id === null ? { type: 'system', id: null } : { type: 'user', id: by.id }, target: { type: 'company_source', id }, outcome: 'success', details, ...by.audit } as AuditEventInput<A>, tx)

/** A way as somebody named it, looked up. Throws 400 when there is none, or when it belongs to a source already. */
interface FreeWay {
  way: store.NewWay
  system: string
  word: string
}
async function freeWays(tx: OrgTx, refs: readonly CompanySourceWayRef[], path: string): Promise<FreeWay[]> {
  const taken = new Set((await store.allWays(tx)).map(wordOfWay))
  const told = new Map<string, ToldRow>((await toldSources(tx, refs.flatMap((ref) => (ref.kind === 'runtime' ? [ref.runtimeId] : [])))).map((row) => [wordOfTold(row), row]))
  const found = new Map<string, FreeWay>()
  for (const [at, ref] of refs.entries()) {
    const word = ref.kind === 'cowork' ? wordOfConnection(ref.connectionId) : wordOfTold(ref)
    const where = refs.length === 1 && path.endsWith('with') ? path : `${path}.${at}`
    if (taken.has(word)) throw conflict('in_a_source', 'This way belongs to a source already.')
    if (ref.kind === 'cowork') {
      const row = await connectionById(tx, ref.connectionId)
      if (!row) throw invalid(where, 'is no database of Cowork here')
      found.set(word, { word, system: row.system, way: { kind: 'cowork', name: row.name, connectionId: row.id, runtimeId: null, area: null, connection: null } })
    } else {
      const row = told.get(word)
      if (!row) throw invalid(where, 'is no database that a Runtime tells of')
      found.set(word, { word, system: row.system, way: { kind: 'runtime', name: row.connection, connectionId: null, runtimeId: row.runtimeId, area: row.area, connection: row.connection } })
    }
  }
  return [...found.values()]
}

async function roomFor(tx: OrgTx): Promise<void> {
  if ((await store.countSources(tx, MANAGER)) >= L.sources) throw new ApiError('limit_reached', `The map can have at most ${L.sources} sources. Delete one that nobody needs.`, { details: { limit: 'company_sources', max: L.sources } })
}
async function freeName(tx: OrgTx, said: string, but: string | null = null): Promise<string> {
  // the name that it has elsewhere, without the signs that nobody can see
  const wanted = said.replace(/[\p{Cc}\p{Cf}]+/gu, '').trim() || 'Source'
  for (let n = 1; ; n++) {
    const name = n === 1 ? wanted : `${wanted.slice(0, L.nameChars - 6)} (${n})`
    if (!(await store.sourceNamed(tx, name, but))) return name
  }
}
export const nameIsFree = async (tx: OrgTx, name: string, but: string | null): Promise<void> => {
  if (await store.sourceNamed(tx, name, but)) throw conflict('name_taken', `There is a source "${name}" already.`)
}

async function insert(env: Pick<SourcesEnv, 'audit' | 'now'>, tx: OrgTx, by: By, { name, about, ways }: { name: string; about: string; ways: readonly FreeWay[] }): Promise<{ id: string; key: string }> {
  await roomFor(tx)
  const [id, at, key] = [Bun.randomUUIDv7(), new Date(env.now()), freeId(idFrom(name, 'source'), new Set([...RESERVED, ...(await store.takenKeys(tx))]))]
  await store.insertSource(tx, { id, key, name, about, system: ways[0]!.system, createdBy: by.id, at })
  for (const { way } of ways) if (!(await store.insertWay(tx, id, way, by.id, at))) throw conflict('in_a_source', 'This way belongs to a source already.')
  await noted(env, tx, by, 'company_source.created', id, { source: key, ways: ways.map(({ way }) => way.kind) })
  return { id, key }
}

export async function createSource(env: Pick<SourcesEnv, 'audit' | 'now'>, tx: OrgTx, by: By, { name, about, ways: refs }: { name: string; about: string; ways: readonly CompanySourceWayRef[] }): Promise<string> {
  await nameIsFree(tx, name, null)
  const ways = await freeWays(tx, refs, 'body.ways')
  const other = ways.find(({ system }) => !isSameSystem(system, ways[0]!.system))
  if (other) throw conflict('other_system', 'These ways lead to two different kinds of systems, so they are not one source.', { systems: [ways[0]!.system, other.system] })
  return (await insert(env, tx, by, { name, about, ways })).key
}

/** Each of these ways becomes a source of its own, under the name that it has there. */
export async function takeIn(env: Pick<SourcesEnv, 'audit' | 'now'>, tx: OrgTx, by: By, refs: readonly CompanySourceWayRef[]): Promise<number> {
  const ways = await freeWays(tx, refs, 'body.ways')
  for (const way of ways) await insert(env, tx, by, { name: await freeName(tx, way.way.name), about: '', ways: [way] })
  return ways.length
}

/**
 * The databases of Cowork are sources by themselves, because somebody connected them for the whole organisation to ask. One that seems to be the same as a source
 * that is there waits until a person has said so (found.ts).
 */
export async function takeInCowork(env: SourcesEnv, tx: OrgTx, by: By): Promise<ConnectionRow[]> {
  if ((await store.connectionsWithoutSource(tx)).length === 0) return []
  await store.lockSources(tx)
  // a full list is no reason that somebody cannot connect a database: it waits, as one that seems to be there already does
  const rows = (await newOfCowork(env, tx)).slice(0, Math.max(0, L.sources - (await store.countSources(tx, MANAGER))))
  for (const { id, name, about, system } of rows) {
    await insert(env, tx, by, { name: await freeName(tx, name), about, ways: [{ word: wordOfConnection(id), system, way: { kind: 'cowork', name, connectionId: id, runtimeId: null, area: null, connection: null } }] })
  }
  return rows
}

const sourceFor = async (tx: OrgTx, key: string, path: string): Promise<store.SourceRow> => {
  const row = await store.sourceByKey(tx, key, MANAGER)
  if (!row) throw invalid(path, 'is no source of this map')
  return row
}
const pairs = (some: readonly string[], others: readonly string[]): Array<[string, string]> => some.flatMap((one) => others.map((other): [string, string] => [one, other]))
/** The ways of one side, in the words of `company_sources_apart`. */
async function wordsOf(tx: OrgTx, side: CompanySourceSide, path: string): Promise<string[]> {
  if (side.kind === 'source') return (await store.waysOf(tx, [(await sourceFor(tx, side.key, path)).id], MANAGER)).map(wordOfWay)
  return (await freeWays(tx, [side], path)).map(({ word }) => word)
}

/** The other side becomes a part of `row`. */
export async function join(env: Pick<SourcesEnv, 'audit' | 'now'>, tx: OrgTx, by: By, row: store.SourceRow, side: CompanySourceSide): Promise<void> {
  const at = new Date(env.now())
  const ways = await store.waysOf(tx, [row.id], MANAGER)
  const tooMany = (more: number) => { if (ways.length + more > L.ways) throw new ApiError('limit_reached', `A source can have at most ${L.ways} ways.`, { details: { limit: 'company_source_ways', max: L.ways } }) }
  const otherSystem = (system: string) => conflict('other_system', 'This is another kind of system, so the two are not one source.', { systems: [row.system, system] })
  const own = ways.map(wordOfWay)
  if (side.kind === 'source') {
    const other = await sourceFor(tx, side.key, 'body.with.key')
    if (other.id === row.id) throw conflict('same_source', 'These two are one source already.')
    if (!isSameSystem(row.system, other.system)) throw otherSystem(other.system)
    const theirs = await store.waysOf(tx, [other.id], MANAGER)
    tooMany(theirs.length)
    await store.forgetApart(tx, pairs(own, theirs.map(wordOfWay)))
    await store.joinInto(tx, other.id, row.id, at)
    // who saw the one saw nothing of the other, unless both were there for everybody
    if (row.isOfCowork || other.isOfCowork || row.audience !== 'everyone' || other.audience !== 'everyone') await store.closeSources(tx, [row.id, other.id])
    await store.touchSource(tx, row.id, at)
    return noted(env, tx, by, 'company_source.joined', row.id, { source: row.key, with: other.key, ways: theirs.map(({ kind }) => kind) })
  }
  const [way] = await freeWays(tx, [side], 'body.with')
  if (!isSameSystem(row.system, way!.system)) throw otherSystem(way!.system)
  tooMany(1)
  await store.forgetApart(tx, pairs(own, [way!.word]))
  if (!(await store.insertWay(tx, row.id, way!.way, by.id, at))) throw conflict('in_a_source', 'This way belongs to a source already.')
  if (row.isOfCowork || way!.way.kind === 'cowork') await store.closeSources(tx, [row.id])
  await store.touchSource(tx, row.id, at)
  return noted(env, tx, by, 'company_source.joined', row.id, { source: row.key, with: null, ways: [way!.way.kind] })
}

/**
 * A way goes. It came with another source, then that one is there again as it was, with its key, its entries and all its ways. It was joined alone, then it goes alone: a
 * database of Cowork is a source of its own, and a connection of a Runtime waits to be taken in. One that is gone leaves nothing. The answer: the key of the source that is there again.
 */
export async function separate(env: Pick<SourcesEnv, 'audit' | 'now'>, tx: OrgTx, by: By, row: store.SourceRow, wayId: string): Promise<string | null> {
  const at = new Date(env.now())
  const ways = await store.waysOf(tx, [row.id], MANAGER)
  const way = ways.find(({ id }) => id === wayId)
  if (!way) throw invalid('body.wayId', 'is no way to this source')
  const closed = async (goes: readonly store.WayRow[]) => {
    await store.sayApart(tx, pairs(goes.map(wordOfWay), ways.filter((one) => !goes.includes(one)).map(wordOfWay)), by.id!, at)
    await store.touchSource(tx, row.id, at)
  }
  const part = way.sourceId === row.id ? null : await store.partOfWay(tx, row.id, way.sourceId)
  if (part) {
    await store.separatePart(tx, part.id, await freeName(tx, part.name), at)
    const goes = ways.filter(({ id }) => id === way.id).concat(await waysBelow(tx, part.id, way.id))
    await closed(ways.filter((one) => goes.some(({ id }) => id === one.id)))
    await store.openAs(tx, part.id, row.id)
    const back = (await store.sourceById(tx, part.id, MANAGER))!
    await noted(env, tx, by, 'company_source.separated', row.id, { source: row.key, back: back.key, ways: goes.map(({ kind }) => kind) })
    return back.key
  }
  if (ways.length === 1) throw conflict('only_way', 'This is the only way to this source. Delete the source instead.')
  await store.deleteWay(tx, way.id)
  await closed([way])
  const connection = way.connectionId === null ? null : await connectionById(tx, way.connectionId)
  const back = connection && (await insert(env, tx, by, {
    name: await freeName(tx, connection.name), about: connection.about, ways: [{ word: wordOfConnection(connection.id), system: connection.system, way: { kind: 'cowork', name: connection.name, connectionId: connection.id, runtimeId: null, area: null, connection: null } }],
  }))
  await noted(env, tx, by, 'company_source.separated', row.id, { source: row.key, back: back?.key ?? null, ways: [way.kind] })
  return back?.key ?? null
}
const waysBelow = async (tx: OrgTx, id: string, but: string): Promise<store.WayRow[]> => (await store.waysOf(tx, [id], MANAGER)).filter((way) => way.id !== but)

/** "These two are not the same": nobody is asked about them again. A database of Cowork that waited for this word is a source of its own now. */
export async function sayApart(env: SourcesEnv, tx: OrgTx, by: By, one: CompanySourceSide, other: CompanySourceSide): Promise<void> {
  const [words, others] = [await wordsOf(tx, one, 'body.one'), await wordsOf(tx, other, 'body.other')]
  if (words.some((word) => others.includes(word))) throw conflict('same_source', 'These two are one source already.')
  await store.sayApart(tx, pairs(words, others), by.id!, new Date(env.now()))
  await env.audit.record({ action: 'company_source.kept_apart', orgId: tx.orgId, actor: { type: 'user', id: by.id! }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details: { one: sideWord(one), other: sideWord(other) }, ...by.audit }, tx)
  await takeInCowork(env, tx, by)
}
const sideWord = (side: CompanySourceSide): string => (side.kind === 'source' ? side.key : side.kind === 'cowork' ? 'cowork' : 'runtime')

export async function deleteSource(env: Pick<SourcesEnv, 'audit' | 'countEntries'>, tx: OrgTx, by: By, row: store.SourceRow): Promise<void> {
  const ways = await store.waysOf(tx, [row.id], MANAGER)
  for (const { connectionId } of ways) {
    if (connectionId !== null && (await connectionById(tx, connectionId))) throw conflict('of_cowork', 'Cowork has this database, so it is in the list. Delete the database under Settings, Databases, and then the source here.')
  }
  const keys = [row.key, ...row.otherKeys]
  const entries = env.countEntries ? [...(await env.countEntries(tx, keys, null)).values()].reduce((sum, n) => sum + n, 0) : 0
  if (entries > 0) throw conflict('has_entries', `${entries === 1 ? 'One entry' : `${entries} entries`} of the map ${entries === 1 ? 'stands' : 'stand'} on this source. Take them out, or join the source with the one that has its data now.`, { entries })
  await store.deleteSource(tx, row.id)
  await noted(env, tx, by, 'company_source.deleted', row.id, { source: row.key, ways: ways.map(({ kind }) => kind) })
}
