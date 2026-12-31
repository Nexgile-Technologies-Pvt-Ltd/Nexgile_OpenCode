/**
 * The business systems of one test. A connection of the settings leads either to a system that is there for tests and that all of them share,
 * or to a place where a system is made for each test: with the state that the file of the test names, and with what goes wrong on purpose.
 *
 * What such a place has to answer is in docs/agents/tests.md. The made-up systems of `bun run agents:dev` are one.
 */
import { z } from 'zod'
import { areaSignInOf, personSignInOf, settingsAt } from '@nexgile/agent-runtime/connectors'
import { requestLineOf } from '@nexgile/agent-runtime/connectors/app'
import type { GivenAccount } from '@nexgile/agent-runtime/connectors/person'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { CannotTest, type FaultOrder, type TestSystem } from '@nexgile/agent-runtime/evals'
import { isFileCall } from '@nexgile/agent-spec/schema'
import type { Fetch } from '../sign-in/service.ts'
import type { ConnectionSettings, TestWorlds } from '../connectors-part.ts'
import { accountIn, askPlace, closeWorld, openWorld, urlIn, type World } from '../worlds.ts'
import { BASE_SYSTEM } from './bases.ts'
import type { Shelf } from './documents.ts'

const State = z.record(z.string(), z.json())

export interface OpenSystems {
  /** By the names of the connections. */
  systems: ReadonlyMap<string, TestSystem>
  /** Where the connections lead in this test. */
  urls: ReadonlyMap<string, string>
  /** The connection under whose name the changes of a system stand, when several lead to it. */
  nameOf(connection: string): string
  /** The access of this person to the systems where each person has an account of their own, by the names of the connections. */
  accountsOf(account: string): Promise<Map<string, GivenAccount>>
  /** The access of the area to the systems where an administrator agrees for all, by the names of the connections. */
  ownAccounts(): Promise<Map<string, GivenAccount>>
  close(): Promise<void>
}

type Named = ConnectionSettings & { test: TestWorlds }
const placeOf = ({ test: { worlds, system } }: Named): string => `${worlds} ${system}`

/**
 * A system that others use too, so that nobody can say which test changed something there. A database is only read, and a worker that is only
 * asked and never told to act changes nothing.
 */
export const isShared = ({ name, kind, test }: ConnectionSettings, acts: (connection: string) => boolean): boolean => test === true && kind !== 'sql' && (kind !== 'worker' || acts(name))

/** `lent`: accounts of the area at systems that all tests share, by the names of the connections. `acts`: whether the package has an action of this connection. `shelves`: the documents of this test, by the names of their connections. `bases`: the connections to knowledge bases. */
export async function openSystems(connections: readonly ConnectionSettings[], start: Readonly<Record<string, Json>>, fetch: Fetch, acts: (connection: string) => boolean, shelves: ReadonlyMap<string, Shelf>, bases: readonly string[] = [], lent: ReadonlyMap<string, GivenAccount> = new Map()): Promise<OpenSystems> {
  const shared = connections.filter(({ test }) => test === true)
  const made = connections.filter((one): one is Named => typeof one.test === 'object')
  for (const name of Object.keys(start)) {
    if (!shelves.has(name) && !bases.includes(name) && !made.some((one) => one.name === name)) throw new CannotTest('no_own_system', `The test says with what "${name}" begins. But this connection leads to a system that all tests share, and nobody can set its state here.`)
  }
  /** The first connection to each system. */
  const first = new Map<string, Named>()
  for (const one of made) if (!first.has(placeOf(one))) first.set(placeOf(one), one)
  const nameOf = (connection: string): string => {
    const own = made.find(({ name }) => name === connection)
    return own ? first.get(placeOf(own))!.name : connection
  }
  const systems = new Map<string, TestSystem>([...shared.map((one) => [one.name, isShared(one, acts) ? SHARED : ONLY_ASKED] as const), ...[...shelves].map(([name, { system }]) => [name, system] as const), ...bases.map((name) => [name, BASE_SYSTEM] as const)])
  const urls = new Map<string, string>()
  const open: MadeWorld[] = []
  /** The world behind each connection of the test. */
  const behind = new Map<string, MadeWorld>()
  const accountsOf = async (account: string): Promise<Map<string, GivenAccount>> => {
    const own = connections.filter(({ settings }) => personSignInOf(settings))
    const alone = own.find(({ name }) => !behind.has(name))
    if (alone) throw new CannotTest('no_accounts', `The test runs for "${account}", who needs an account at "${alone.name}". Only a system that is made for each test can give one: "test: { worlds, system }".`)
    const given = await Promise.all(own.map(async (one) => [one.name, await behind.get(one.name)!.account(one as Named, account)] as const))
    return new Map([...given, ...[...shelves].flatMap(([name, shelf]) => { const own = shelf.accountOf(account); return own ? [[name, own] as const] : [] })])
  }
  const ownAccounts = async (): Promise<Map<string, GivenAccount>> => {
    const own = connections.filter(({ settings }) => areaSignInOf(settings))
    const alone = own.find(({ name }) => !behind.has(name) && !lent.has(name))
    if (alone) throw new CannotTest('no_accounts', `At "${alone.name}", an administrator of the area agrees to an account on a page, and there is none in a test. Only a system that is made for each test can give one: "test: { worlds, system, account }".`)
    return new Map(await Promise.all(own.map(async (one) => [one.name, behind.has(one.name) ? await behind.get(one.name)!.account(one as Named, (one as Named).test.account!) : lent.get(one.name)!] as const)))
  }
  const close = async (): Promise<void> => {
    for (const shelf of shelves.values()) shelf.close()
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
        behind.set(one.name, world)
        urls.set(one.name, urlIn(world.urls, one))
        systems.set(one.name, world.system(one, nameOf(one.name) === one.name))
      }
    }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
  return { systems, urls, nameOf, accountsOf, ownAccounts, close }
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

  /** Its access is renewed only in this world. A token of another service would be one for real work. */
  async account({ settings, test: { system } }: Named, account: string): Promise<GivenAccount> {
    const given = await accountIn(this.fetch, this.world, system, account)
    const moved = settingsAt(settings, this.world.urls[system]!)
    const at = (personSignInOf(moved) ?? areaSignInOf(moved))!.token_url
    return at.startsWith(`${this.world.urls[system]!.replace(/\/+$/, '')}/`) ? given : { ...given, refresh: null, seconds: null }
  }

  system({ kind, settings, test: { system, leaveOut } }: Named, isFirst: boolean): TestSystem {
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
      fault: async (order) => void (await askPlace(this.fetch, z.unknown(), 'POST', at('faults'), { system, ...faultFor({ kind, settings }, order) })),
    }
  }

  close(): Promise<void> {
    return closeWorld(this.fetch, this.address, this.world.id)
  }
}

/** The order as the made-up systems take it: which request the call of the package makes. */
function faultFor(connection: Pick<ConnectionSettings, 'kind' | 'settings'>, { fault, times, call, delayMs }: FaultOrder): JsonObject {
  const wrong = (why: string) => new CannotTest('bad_fault', `The test orders "${fault}" ${why}`)
  const field = ({ slow: 'ms', late: 'after_ms', limit_429: 'retry_after' } as Partial<Record<typeof fault, string>>)[fault]
  if (delayMs !== null && field === undefined) throw wrong('with a "delay", and it takes none.')
  const delay = delayMs === null ? {} : { [field!]: field === 'retry_after' ? Math.max(1, Math.round(delayMs / 1000)) : delayMs }
  return { fault, times, ...delay, ...(call && requestOf(connection, call, wrong)) }
}

function requestOf({ kind, settings }: Pick<ConnectionSettings, 'kind' | 'settings'>, call: JsonObject, wrong: (why: string) => CannotTest): JsonObject {
  if (kind === 'http' && typeof call.path === 'string') return { method: call.method!, pattern: call.path }
  if (kind === 'servicenow' && isFileCall(call)) {
    const files = '/api/now/attachment'
    if ('files_in' in call) return { method: 'GET', pattern: files }
    if ('fetch' in call) return { method: 'GET', pattern: `${files}/{file}/file` }
    if ('put' in call) return { method: 'POST', pattern: `${files}/file` }
    return { method: 'DELETE', pattern: `${files}/{file}` }
  }
  if (kind === 'servicenow' && typeof call.table === 'string') {
    const table = `/api/now/table/${call.table}`
    if (call.change === undefined) return { method: 'GET', pattern: table }
    return call.record === undefined ? { method: 'POST', pattern: table } : { method: 'PATCH', pattern: `${table}/{record}` }
  }
  if (kind === 'app' && typeof call.action === 'string') {
    const line = requestLineOf(settings, call)
    if (!line) throw wrong(`for "${call.action}", which makes several requests in this system. There, only an order without "tool" is possible.`)
    return { method: line.method, pattern: line.path }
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
