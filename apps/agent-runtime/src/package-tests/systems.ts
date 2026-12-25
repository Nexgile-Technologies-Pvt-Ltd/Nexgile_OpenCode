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

/** How long the place for tests may take for one answer. */
const ANSWER_MS = 10_000

const World = z.object({ id: z.string().min(1).max(200), url: z.url(), urls: z.record(z.string(), z.url()) })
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

export async function openSystems(connections: readonly ConnectionSettings[], start: Readonly<Record<string, Json>>, fetch: Fetch): Promise<OpenSystems> {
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
  const systems = new Map<string, TestSystem>(shared.map(({ name }) => [name, SHARED]))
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
        const url = world.urls[one.test.system]
        if (url === undefined) throw new CannotTest('no_such_system', `${address} makes no system "${one.test.system}", which the connection "${one.name}" names. It makes ${Object.keys(world.urls).join(', ')}.`)
        urls.set(one.name, url)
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

class MadeWorld {
  private constructor(
    private readonly address: string,
    private readonly fetch: Fetch,
    private readonly world: z.infer<typeof World>,
  ) {}

  static async open(address: string, start: JsonObject, fetch: Fetch): Promise<MadeWorld> {
    return new MadeWorld(address, fetch, await ask(fetch, World, 'POST', address, { start }))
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
        const all = await ask(this.fetch, State, 'GET', at('state'))
        if (!Object.hasOwn(all, system)) throw new CannotTest('no_state', `${at('state')} does not show the state of "${system}".`)
        return without(all[system]!, leaveOut)
      },
      settle: async (withinMs) => void (await ask(this.fetch, z.unknown(), 'POST', at('settle'), withinMs === undefined ? {} : { within_ms: withinMs })),
      fault: async (order) => void (await ask(this.fetch, z.unknown(), 'POST', at('faults'), { system, ...faultFor(kind, order) })),
    }
  }

  async close(): Promise<void> {
    await ask(this.fetch, z.unknown(), 'DELETE', `${this.address.replace(/\/$/, '')}/${encodeURIComponent(this.world.id)}`)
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

async function ask<T>(fetch: Fetch, shape: z.ZodType<T>, method: string, url: string, body?: JsonObject): Promise<T> {
  let response: Response
  let text: string
  try {
    response = await fetch(url, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(ANSWER_MS) })
    text = await response.text()
  } catch (error) {
    throw new CannotTest('systems_away', `${url}, where the systems for tests are, does not answer (${(error as { code?: string }).code ?? (error as Error).name}).`)
  }
  const answer = jsonIn(text)
  // its own sentence says best what is wrong with a start or an order
  if (!response.ok) throw new CannotTest('refused_by_systems', `${url} answers ${response.status}: ${String((answer as { error?: unknown } | null)?.error ?? text).slice(0, 500)}`)
  const read = shape.safeParse(answer)
  if (!read.success) throw new CannotTest('systems_differ', `${url} does not answer as docs/agents/tests.md says: ${read.error.issues[0]!.path.join('.')} ${read.error.issues[0]!.message}`)
  return read.data
}

function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
