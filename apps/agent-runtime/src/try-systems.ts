/**
 * Business systems for one try of a draft (STU-10), where the settings of a connection say `test: { worlds, system }`. Such a connection may
 * lead to a real system otherwise, and a try never goes there: without a system of its own, its call is not sent.
 *
 * The first call of a try makes the systems. They are its own until it ends, also after a restart of the program, and a try that goes on from
 * an earlier one is in the same: what was done there is what its next steps look for. A day after the last of these tries they are taken away.
 */
import { CallFailure, type Connectors } from '@nexgile/agent-runtime/connectors'
import type { Clock, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { CannotTest } from '@nexgile/agent-runtime/evals'
import type { GatewayParts } from '@nexgile/agent-runtime/gateway'
import { addTryWorld, endTryWorld, getTryWorld, listUnusedTryWorlds, type Store, type TryWorld } from '@nexgile/agent-runtime/store'
import { TRY_TIMES } from '@nexgile/agent-runtime/tries'
import type { ConnectionSettings, TestWorlds, WaysIntoWorld } from './connectors-part.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'
import type { Fetch } from './sign-in/service.ts'
import { accountIn, closeWorld, openWorld, urlIn } from './worlds.ts'

/** The ways to systems that no call took for so long are closed. A call takes minutes at most. */
const IDLE_MS = 60 * 60_000

interface Options {
  settings: { areas: ReadonlyArray<Pick<Settings['areas'][number], 'id' | 'connections'>> }
  store: Store
  clock: Clock
  fetch: Fetch
  log: Log
  connect(ways: WaysIntoWorld): Connectors
}

type Made = ConnectionSettings & { test: TestWorlds }
/** Not of a worker: a try has no way to tell its functions in which system they work. */
const isMade = (one: ConnectionSettings): one is Made => typeof one.test === 'object' && one.kind !== 'worker'
const GONE = 'The business systems that were made for this try are not there any more. Start it from the beginning.'

export class TrySystems implements NonNullable<GatewayParts['trySystems']> {
  private readonly connections: ReadonlyMap<string, ReadonlyMap<string, Made>>
  /** What is being made now, so that two steps at the same time get the same. */
  private readonly making = new Map<string, Promise<TryWorld>>()
  private readonly ways = new Map<string, { connectors: Connectors; usedAt: number }>()

  constructor(
    private readonly options: Options,
    /** So long after the last try in them the systems stay. */
    private readonly keepMs = TRY_TIMES.systemsMs,
  ) {
    this.connections = new Map(options.settings.areas.map(({ id, connections }) => [id, new Map(connections.filter(isMade).map((one) => [one.name, one]))]))
  }

  has(areaId: string, connection: string): boolean {
    return this.connections.get(areaId)?.has(connection) === true
  }

  async of({ areaId, caseId }: { areaId: string; caseId: string }, connection: string): Promise<{ connector: ToolConnector | null } | { problem: string }> {
    const made = this.connections.get(areaId)?.get(connection)
    if (!made) return { connector: null }
    const { worlds: place } = made.test
    try {
      const world = await this.worldOf(areaId, caseId, place)
      if (world.takenAwayAt) return { problem: GONE }
      urlIn(world.urls, made)
      return { connector: await this.wayInto(areaId, world).of(areaId, connection) }
    } catch (error) {
      if (!(error instanceof CannotTest)) throw error
      // its words name an address inside the network, and an agent and Studio read what stands here
      this.options.log.warn('try_systems_not_made', { area: areaId, connection, why: error.message })
      return { problem: `The connection "${connection}" has a system for each try, and none could be made now. The log of the Runtime says why.` }
    }
  }

  /** The agents of other platforms in the systems of a try, for whoever follows a task there. Null: they are not there (any more). */
  async agentsOf({ areaId, caseId }: { areaId: string; caseId: string }, connection: string): Promise<Connectors['agents'] | null> {
    const made = this.connections.get(areaId)?.get(connection)
    const world = made && (await this.options.store.inArea(areaId, (tx) => getTryWorld(tx, caseId, made.test.worlds), 'tries.world_of_task'))
    return world && !world.takenAwayAt ? this.wayInto(areaId, world).agents : null
  }

  private async worldOf(areaId: string, caseId: string, place: string): Promise<TryWorld> {
    const { store } = this.options
    const there = await store.inArea(areaId, (tx) => getTryWorld(tx, caseId, place), 'tries.world')
    if (there) return there
    const key = JSON.stringify([areaId, caseId, place])
    const making = this.making.get(key) ?? this.make(areaId, caseId, place).finally(() => this.making.delete(key))
    this.making.set(key, making)
    return making
  }

  private async make(areaId: string, caseId: string, place: string): Promise<TryWorld> {
    const { store, clock, fetch } = this.options
    const { id, url, urls } = await openWorld(fetch, place, {})
    const known = await store.inArea(areaId, async (tx) => ((await addTryWorld(tx, { caseId, place, id, url, urls, at: clock.now() })) ? null : getTryWorld(tx, caseId, place)), 'tries.world_made')
    if (!known) return { place, id, url, urls, takenAwayAt: null }
    // another program was first
    await this.close(areaId, { place, id })
    return known
  }

  private wayInto(areaId: string, { place, id, url, urls }: TryWorld): Connectors {
    const key = JSON.stringify([areaId, place, id])
    const now = this.options.clock.now().getTime()
    const there = this.ways.get(key)
    if (there) {
      there.usedAt = now
      return there.connectors
    }
    const madeHere = (name: string): Made | null => {
      const made = this.connections.get(areaId)?.get(name)
      return made?.test.worlds === place && Object.hasOwn(urls, made.test.system) ? made : null
    }
    const tokens = new Map<string, Promise<string>>()
    const connectors = this.options.connect({
      urlOf: (name) => urls[madeHere(name)?.test.system ?? ''] ?? null,
      accounts: {
        // nobody has agreed to anything in a system that was just made, so its place gives an account
        accessOf: async (_area, name, refused = null) => {
          const { system, account } = madeHere(name)?.test ?? {}
          if (system === undefined || account === undefined || url === null) throw new CallFailure('not_sent', 'no_secret', `Nobody has an account at "${name}" in a try.`)
          const known = tokens.get(name)
          // several steps can hear at the same time that the token is over, and one new one is enough
          if (known && (refused === null || (await known) !== refused || tokens.get(name) !== known)) return { token: await tokens.get(name)!, scope: null }
          const given = accountIn(this.options.fetch, { url }, system, account).then(({ access }) => access)
          tokens.set(name, given)
          try {
            return { token: await given, scope: null }
          } catch (error) {
            // whoever comes next asks again
            if (tokens.get(name) === given) tokens.delete(name)
            throw error instanceof CannotTest ? new CallFailure('not_sent', 'sign_in_not_possible', error.message, true) : error
          }
        },
      },
    })
    this.ways.set(key, { connectors, usedAt: now })
    return connectors
  }

  /** Takes away the systems that no try needs any more. Gives how many. */
  async takeAway(): Promise<number> {
    const { store, clock } = this.options
    const now = clock.now().getTime()
    for (const [key, { connectors, usedAt }] of this.ways) {
      if (now - usedAt < IDLE_MS) continue
      this.ways.delete(key)
      await connectors.close()
    }
    let count = 0
    for (const [areaId, connections] of this.connections) {
      const places = new Set([...connections.values()].map(({ test }) => test.worlds))
      for (const world of await store.inArea(areaId, (tx) => listUnusedTryWorlds(tx, new Date(now - this.keepMs)), 'tries.unused')) {
        // of a place that the settings do not name any more, nobody knows whether it is still one for tests
        if (places.has(world.place) && !(await this.close(areaId, world))) continue
        await store.inArea(areaId, (tx) => endTryWorld(tx, { ...world, at: clock.now() }), 'tries.world_gone')
        count++
      }
    }
    return count
  }

  private async close(area: string, { place, id }: Pick<TryWorld, 'place' | 'id'>): Promise<boolean> {
    try {
      await closeWorld(this.options.fetch, place, id)
      return true
    } catch (error) {
      this.options.log.warn('try_systems_not_taken_away', { area, ...errorWords(error) })
      return false
    }
  }

  async stop(): Promise<void> {
    const open = [...this.ways.values()]
    this.ways.clear()
    await Promise.all(open.map(({ connectors }) => connectors.close()))
  }
}
