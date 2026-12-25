/**
 * The business systems of one test. A connection of the settings leads either to a system that is there for tests and that all of them share,
 * or to a place where a system is made for each test: with the state that the file of the test names, and with what goes wrong on purpose.
 *
 * What such a place has to answer is in docs/agents/tests.md. The made-up systems of `bun run agents:dev` are one.
 */
import { z } from 'zod'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { CannotTest, type FaultOrder, type TestSystem } from '@nexgile/agent-runtime/evals'
import type { Fetch } from '../sign-in/service.ts'
import type { ConnectionSettings, TestWorlds } from '../connectors-part.ts'
import { askPlace, closeWorld, openWorld, urlIn, type World } from '../worlds.ts'

const State = z.record(z.string(), z.json())

export interface OpenSystems {
  /** By the names of the connections. */
  systems: ReadonlyMap<string, TestSystem>
  /** Where the connections lead in this test. */
  urls: ReadonlyMap<string, string>
  /** The connection under whose name the changes of a system stand, when several lead to it. */
  nameOf(connection: string): string
  close(): Promise<void>
}

type Named = ConnectionSettings & { test: TestWorlds }
const placeOf = ({ test: { worlds, system } }: Named): string => `${worlds} ${system}`

/** A system that others use too, so that nobody can say which test changed something there. A worker that is only asked and never told to act changes nothing. */
export const isShared = ({ name, kind, test }: ConnectionSettings, acts: (connection: string) => boolean): boolean => test === true && (kind !== 'worker' || acts(name))

/** `acts`: whether the package has an action of this connection. */
export async function openSystems(connections: readonly ConnectionSettings[], start: Readonly<Record<string, Json>>, fetch: Fetch, acts: (connection: string) => boolean): Promise<OpenSystems> {
  const shared = connections.filter(({ test }) => test === true)
  const made = connections.filter((one): one is Named => typeof one.test === 'object')
  for (const name of Object.keys(start)) {
    if (!made.some((one) => one.name === name)) throw new CannotTest('no_own_system', `The test says with what "${name}" begins. But this connection leads to a system that all tests share, and nobody can set its state here.`)
  }
  /** The first connection to each system. */
  const first = new Map<string, Named>()
  for (const one of made) if (!first.has(placeOf(one))) first.set(placeOf(one), one)
  const nameOf = (connection: string): string => {
    const own = made.find(({ name }) => name === connection)
    return own ? first.get(placeOf(own))!.name : connection
  }
  const systems = new Map<string, TestSystem>(shared.map((one) => [one.name, isShared(one, acts) ? SHARED : ONLY_ASKED]))
  const urls = new Map<string, string>()
  const open: MadeWorld[] = []
  const close = async (): Promise<void> => {
    await Promise.all(open.splice(0).map((world) => world.close()))
  }
  try {
    for (const [address, here] of Map.groupBy(made, ({ test }) => test.worlds)) {
      const starts = Object.groupBy(here.filter(({ name }) => Object.hasOwn(start, name)), ({ test }) => test.system)
      const twice = Object.values(starts).find((names) => names!.length > 1)
      if (twice) throw new CannotTest('bad_test', `The test says twice with what one system begins: ${twice.map(({ name }) => `"${name}"`).join(' and ')} lead to it.`)
      const world = await MadeWorld.open(address, Object.fromEntries(Object.entries(starts).map(([system, names]) => [system, start[names![0]!.name]!])), fetch)
      open.push(world)
      for (const one of here) {
        urls.set(one.name, urlIn(world.urls, one))
        systems.set(one.name, world.system(one, nameOf(one.name) === one.name))
      }
    }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
  return { systems, urls, nameOf, close }
}

/** Nothing can be asked of a system that others use too, beside what the package itself reads. */
const SHARED: TestSystem = {
  state: () => Promise.resolve(null),
  settle: () => Promise.resolve(),
  fault: ({ fault }) => Promise.reject(new CannotTest('no_own_system', `The test orders "${fault}", and a system that all tests share cannot do something wrong on purpose.`)),
}

/** Functions that read and calculate: they have no state of their own. */
const ONLY_ASKED: TestSystem = { ...SHARED, state: () => Promise.resolve({}) }

class MadeWorld {
  private constructor(
    private readonly address: string,
    private readonly fetch: Fetch,
    private readonly world: World,
  ) {}

  static async open(address: string, start: JsonObject, fetch: Fetch): Promise<MadeWorld> {
    return new MadeWorld(address, fetch, await openWorld(fetch, address, start))
  }

  get urls(): Record<string, string> {
    return this.world.urls
  }

  system({ kind, test: { system, leaveOut } }: Named, isFirst: boolean): TestSystem {
    const at = (path: string): string => `${this.world.url}/_dev/${path}`
    return {
      state: async () => {
        // the changes of a system stand under the name of one connection
        if (!isFirst) return {}
        const all = await askPlace(this.fetch, State, 'GET', at('state'))
        if (!Object.hasOwn(all, system)) throw new CannotTest('no_state', `${at('state')} does not show the state of "${system}".`)
        return without(all[system]!, leaveOut)
      },
      settle: async (withinMs) => void (await askPlace(this.fetch, z.unknown(), 'POST', at('settle'), withinMs === undefined ? {} : { within_ms: withinMs })),
      fault: async (order) => void (await askPlace(this.fetch, z.unknown(), 'POST', at('faults'), { system, ...faultFor(kind, order) })),
    }
  }

  close(): Promise<void> {
    return closeWorld(this.fetch, this.address, this.world.id)
  }
}

/** The order as the made-up systems take it: which request the call of the package makes. */
function faultFor(kind: ConnectionSettings['kind'], { fault, times, call, delayMs }: FaultOrder): JsonObject {
  const wrong = (why: string) => new CannotTest('bad_fault', `The test orders "${fault}" ${why}`)
  const field = ({ slow: 'ms', late: 'after_ms', limit_429: 'retry_after' } as Partial<Record<typeof fault, string>>)[fault]
  if (delayMs !== null && field === undefined) throw wrong('with a "delay", and it takes none.')
  const delay = delayMs === null ? {} : { [field!]: field === 'retry_after' ? Math.max(1, Math.round(delayMs / 1000)) : delayMs }
  return { fault, times, ...delay, ...(call && requestOf(kind, call, wrong)) }
}

function requestOf(kind: ConnectionSettings['kind'], call: JsonObject, wrong: (why: string) => CannotTest): JsonObject {
  if (kind === 'http' && typeof call.path === 'string') return { method: call.method!, pattern: call.path }
  if (kind === 'servicenow' && typeof call.table === 'string') {
    const table = `/api/now/table/${call.table}`
    if (call.change === undefined) return { method: 'GET', pattern: table }
    return call.record === undefined ? { method: 'POST', pattern: table } : { method: 'PATCH', pattern: `${table}/{record}` }
  }
  throw wrong(`for one read or action of a connection of the kind "${kind}". There, only an order without "tool" is possible.`)
}

/** The state without what the settings leave out: `tokens`, or `invoices.lastSeen` for a field of each record. */
export function without(state: Json, places: readonly string[]): Json {
  const drop = (value: Json, path: readonly string[]): Json => {
    if (Array.isArray(value)) return value.map((item) => drop(item, path))
    if (value === null || typeof value !== 'object') return value
    const [name, ...rest] = path as [string, ...string[]]
    if (!Object.hasOwn(value, name)) return value
    const { [name]: inside, ...others } = value
    return rest.length === 0 ? others : { ...value, [name]: drop(inside!, rest) }
  }
  return places.reduce((left, place) => drop(left, place.split('.')), state)
}
