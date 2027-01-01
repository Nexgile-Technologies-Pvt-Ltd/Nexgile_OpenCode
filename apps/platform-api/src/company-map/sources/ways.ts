/**
 * CMP-3 (#2435): how a question gets to a source now, or why it cannot. This is the one place that says it: whoever asks several sources (ACR-3, ACR-4) or
 * shows whether one can be asked (USE-10) takes it from here. What is asked goes on over the door of its way, with the rights and limits of that one.
 */
import type { OrgTx } from '@nexgile/db'
import { type CompanySourceShare, type CompanySourceState, type CompanySourceWayState, STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'
import { type LoadRow, loadsOf } from '../../data-connections/turns-store.ts'
import { loadView, stateNow } from '../../data-connections/views.ts'
import { type ConnectionRow, connectionsFor, relaysOf } from '../../data-connections/store.ts'
import { textArray } from '../../modules/directory/store.ts'
import type { SourcesEnv } from './env.ts'
import { type Asker, openKeys, type SourceRow, sourceByKey, type WayRow, waysOf } from './store.ts'
import { type RuntimeOf, runtimesOf, type ToldRow, toldSources } from './told.ts'

interface WayBase {
  id: string
  /** How it is called there. */
  name: string
  state: CompanySourceWayState
  /** When its tables were read there. Null: never. */
  readAt: Date | null
  tables: number | null
  part: { key: string; name: string } | null
  /** ACR-9: how many questions the source gets at the same time on this way, and how it answers there. Every way counts its own: no two know of each other. Null: nobody knows. */
  share: CompanySourceShare | null
}
/** `connectionId`: what `ask()` of the databases of Cowork takes. Null: it was deleted. `overRelay`: it goes through a relay in the network of the company. */
export type CoworkWay = WayBase & { kind: 'cowork'; connectionId: string | null; overRelay: boolean }
export type RuntimeWay = WayBase & { kind: 'runtime'; runtimeId: string; runtimeName: string | null; area: string; connection: string; lastSeenAt: Date | null }
export type SourceWay = CoworkWay | RuntimeWay

/** All that the states of the ways of some sources are made of, asked once. */
export interface Around {
  connections: ReadonlyMap<string, ConnectionRow>
  stateOfConnection: (row: ConnectionRow) => CompanySourceWayState
  loads: ReadonlyMap<string, LoadRow>
  runtimes: ReadonlyMap<string, RuntimeOf>
  told: ReadonlyMap<string, ToldRow>
}
export const toldKey = ({ runtimeId, area, connection }: { runtimeId: string; area: string; connection: string }): string => `${runtimeId}\n${area}\n${connection}`

/** `asker`: whose connections of Cowork are in it. One that they may not ask is left out of every way. */
export async function around(env: Pick<SourcesEnv, 'isDataOn'>, tx: OrgTx, asker: Asker, runtimeIds?: readonly string[]): Promise<Around> {
  const rows = await connectionsFor(tx, asker)
  const relays = await relaysOf(tx, rows.flatMap(({ relaySystemId }) => relaySystemId ?? []))
  const isOn = env.isDataOn(tx.orgId)
  const told = await toldSources(tx, runtimeIds)
  return {
    connections: new Map(rows.map((row) => [row.id, row])),
    loads: await loadsOf(tx, rows.map(({ id }) => id)),
    stateOfConnection: (row) => {
      const state = isOn ? stateNow(row, relays) : 'off'
      // what is missing is said where it is done (Settings, Databases)
      return state === 'confirm' ? 'failing' : state
    },
    runtimes: await runtimesOf(tx, runtimeIds ?? [...new Set(told.map(({ runtimeId }) => runtimeId))]),
    told: new Map(told.map((row) => [toldKey(row), row])),
  }
}

const SILENT_MS = STUDIO_RUNTIME_LIMITS.silentMinutes * 60_000
/** Of a connection of a Runtime, by what it said last. */
export function stateOfTold(runtime: RuntimeOf | undefined, area: string, row: ToldRow | undefined, now: number): CompanySourceWayState {
  if (!runtime?.isPaired) return 'gone'
  if (!runtime.areas.includes(area)) return 'off'
  if (!row) return 'gone'
  return now - (runtime.lastSeenAt?.getTime() ?? 0) > SILENT_MS ? 'silent' : row.state
}

function shareOfCowork({ budget }: ConnectionRow, load: LoadRow | undefined, now: number): CompanySourceShare {
  const { away, slow } = loadView(load, budget, false, now)
  return { atOnce: budget.atOnce, away, slow }
}
/** Null: a database of Cowork that is there, and not for this person. Whether it is there is asked apart (`isThere`), because what was deleted is said. */
export function wayOf(row: WayRow, all: Around, now: number, isThere: (connectionId: string) => boolean): SourceWay | null {
  const { id, part } = row
  if (row.kind === 'cowork') {
    const connection = all.connections.get(row.connectionId!)
    if (connection) return { kind: 'cowork', share: shareOfCowork(connection, all.loads.get(connection.id), now), id, part, name: connection.name, state: all.stateOfConnection(connection), readAt: connection.catalogueAt, tables: connection.catalogueAt && connection.tablesSeen, connectionId: connection.id, overRelay: connection.relaySystemId !== null }
    return isThere(row.connectionId!) ? null : { kind: 'cowork', share: null, id, part, name: row.name, state: 'gone', readAt: null, tables: null, connectionId: null, overRelay: false }
  }
  const at = { runtimeId: row.runtimeId!, area: row.area!, connection: row.connection! }
  const [runtime, told] = [all.runtimes.get(at.runtimeId), all.told.get(toldKey(at))]
  const share = told?.atOnce ? { atOnce: told.atOnce, away: null, slow: null } : null
  return { kind: 'runtime', share, id, part, name: at.connection, state: stateOfTold(runtime, at.area, told, now), readAt: told?.contentsAt ?? null, tables: told?.tables ?? null, ...at, runtimeName: runtime?.name ?? null, lastSeenAt: runtime?.lastSeenAt ?? null }
}

/** The ways of some sources, each as this person may go it. */
export async function waysFor(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, tx: OrgTx, asker: Asker, sourceIds: readonly string[]): Promise<Map<string, SourceWay[]>> {
  const rows = await waysOf(tx, sourceIds, asker)
  const all = await around(env, tx, asker, [...new Set(rows.flatMap(({ runtimeId }) => runtimeId ?? []))])
  const unseen = rows.flatMap(({ connectionId }) => (connectionId !== null && !all.connections.has(connectionId) ? [connectionId] : []))
  const there = new Set(unseen.length === 0 ? [] : (await tx.named('company_sources.still_there')<{ id: string }>`select id from data_connections where org_id = ${tx.orgId} and id = any(${textArray(unseen)}::uuid[])`).map(({ id }) => id))
  const ways = new Map<string, SourceWay[]>(sourceIds.map((id) => [id, []]))
  for (const row of rows) {
    const way = wayOf(row, all, env.now(), (id) => there.has(id))
    if (way) ways.get(row.rootId)!.push(way)
  }
  return ways
}

export const stateOfSource = (ways: readonly SourceWay[]): CompanySourceState => (ways.length > 0 && ways.every(({ state }) => state === 'ready') ? 'ready' : ways.some(({ state }) => state === 'ready') ? 'partly' : 'not_ready')

/**
 * How a question of somebody gets to a source now: every way with its state, those of Cowork first. Null: there is no such source, or it is not for them, which is
 * the same for them. `key`: its own, or one of a source that was joined with it. That they may ask databases at all (`data.ask`) is asked before.
 */
export async function waysTo(env: Pick<SourcesEnv, 'isDataOn' | 'now'>, tx: OrgTx, key: string, asker: Asker): Promise<{ source: Pick<SourceRow, 'id' | 'key' | 'name' | 'system'>; ways: SourceWay[] } | null> {
  const source = await sourceByKey(tx, key, asker)
  if (!source) return null
  const { id, name, system } = source
  return { source: { id, key: source.key, name, system }, ways: (await waysFor(env, tx, asker, [id])).get(id)! }
}

/** Which sources are open for somebody, by the keys that entries of the map name. `all`: they look after the databases, so an entry about a source that is gone is there for them too. */
export const openSources = async (tx: OrgTx, asker: Asker): Promise<{ all: boolean; keys: ReadonlySet<string> }> => ({ all: asker.manages, keys: new Set(await openKeys(tx, asker)) })
