/**
 * The connections that administrators save on a page (CNX-11, #2019), as settings `connections.<name>` beside those of the settings file. What a
 * page saves is what the file would say, without a secret: that one is stored encrypted (docs/agents/secrets.md). The rules for it are stricter
 * than for the file, because whoever writes the file runs the machine, and an administrator of an area does not:
 *
 * - No place of a secret and no address in the network of the Runtime, unless the file names the host (`mcpServers`).
 * - A name of the file stays with the file.
 * - Where an existing connection leads and how it signs in changes only with a second administrator, also over "take away" and "make anew".
 * - A stored secret was given for one server. It is deleted before the connection leads to another one.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { signInAddresses } from '@nexgile/agent-runtime/connectors/mcp'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type LookUp, lookUp, type NotOutside, overProxy, plainHost, type Reach, whereItLeads, whyNotOutside } from '@nexgile/agent-runtime/http'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { deleteConnection, deleteStoredSecret, forgetConnectionLook, putConnection } from '@nexgile/agent-runtime/store'
import { WELL_KNOWN_SERVERS, wellKnownAt, type WellKnownServer } from '@nexgile/agent-connectors/servers'
import { checkSwitches, CONNECTION_NAME, type ConnectionSettings, connectionsSchema, setConnection } from '../connectors-part.ts'
import { type AreaSettings, type McpServersSettings, readValue, type Settings } from '../settings.ts'

/** The kinds that a page can save. For another one, its addresses belong into `addressesOf` first. */
export const KINDS_OF_PAGES: readonly string[] = ['mcp']
/** Of one area, those of the file included. */
const MOST_CONNECTIONS = 300

type OfArea = Pick<AreaSettings, 'connections' | 'features' | 'mcpServers'>
const NO_AREA: OfArea = { connections: [], features: [], mcpServers: { offered: null, others: true, hosts: [] } }

/** Every address to which something is sent, with its place in the value. */
const addressesOf = ({ settings }: Pick<ConnectionSettings, 'settings'>): Array<[string[], string]> => [
  [['settings', 'url'], settings.url as string],
  ...signInAddresses(settings.sign_in).map(([path, address]): [string[], string] => [['settings', ...path], address]),
]

const NAME_IT = 'Whoever runs the Runtime can name the host in the settings file, under "mcpServers.hosts" of the area'
const WORDS: Record<NotOutside, string> = {
  not_encrypted: 'has to begin with "https:"',
  inside: `leads into the network of the Runtime. ${NAME_IT}`,
  unknown: `leads to a host that nobody knows here. Look whether it is written right. ${NAME_IT}`,
}

/** The servers of the list that this area offers. */
export const serversFor = ({ offered }: McpServersSettings): WellKnownServer[] => WELL_KNOWN_SERVERS.filter(({ id }) => offered?.includes(id) ?? true)

/** Why this area takes no server at this address, or null. */
export function notOffered(address: string, { offered, others, hosts }: McpServersSettings): string | null {
  const known = wellKnownAt(address)
  if (known ? (offered?.includes(known.id) ?? true) : others || hosts.includes(plainHost(new URL(address).host))) return null
  return 'is not one of the servers that the settings file lets this area add ("mcpServers")'
}

export interface ServerRules {
  /** What an address says by itself. `path`: its place in the value. */
  check(areaId: string, address: string): string | null
  /** Also where its name leads now. */
  look(areaId: string, address: string): Promise<string | null>
}

const isProblem = (one: { path: string[]; message: string | null }): one is { path: string[]; message: string } => one.message !== null

/** Which addresses a page of an area may name. */
export function serverRules({ areas, development }: Pick<Settings, 'areas' | 'development'>, ask: LookUp = lookUp, isOverProxy: NonNullable<Reach['isOverProxy']> = (host) => overProxy(host)): ServerRules {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const reachOf = (areaId: string): Reach => ({ hosts: (byId.get(areaId) ?? NO_AREA).mcpServers.hosts, isOpen: development !== null, isOverProxy })
  const words = (problem: NotOutside | null): string | null => problem && WORDS[problem]
  return {
    check: (areaId, address) => words(whyNotOutside(address, reachOf(areaId))),
    look: async (areaId, address) => words(await whereItLeads(address, reachOf(areaId), ask)),
  }
}

/** As the settings file writes it. */
export const writeConnection = ({ kind, settings, secret, test }: ConnectionSettings): JsonObject => ({ kind, settings, ...(secret !== null && { secret: secret as Json }), ...(test !== undefined && { test: test as unknown as Json }) })

/** Where a secret and the texts of runs go, and how that is protected: without the number of a client, which is no secret and leads nowhere. */
function wayOf({ kind, settings: { url, sign_in, tls } }: ConnectionSettings): Array<[string[], unknown]> {
  const [way, given] = typeof sign_in === 'object' && sign_in !== null ? Object.entries(sign_in)[0]! : [sign_in, null]
  const { client_id: _, ...client } = (typeof given === 'object' && given !== null ? given : { given }) as JsonObject
  return [[['kind'], kind], [['settings', 'url'], url], [['settings', 'sign_in'], [way, client]], [['settings', 'tls'], tls ?? 'verify']]
}
const clientOf = ({ settings: { sign_in } }: ConnectionSettings): string => JSON.stringify(sign_in)

/** What of a way is another one than before. */
const otherWay = (from: ConnectionSettings, to: ConnectionSettings): SettingProblem[] => {
  const before = wayOf(from)
  return wayOf(to).flatMap(([path, value], at) => (Bun.deepEquals(value, before[at]![1]) ? [] : [{ path, message: 'is not what holds now' }]))
}

export function connectionsKind({ areas, development }: Pick<Settings, 'areas' | 'development'>, clock: Pick<Clock, 'now'>, rules: ServerRules = serverRules({ areas, development })): KeyedKind<ConnectionSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const areaOf = (id: string): OfArea => byId.get(id) ?? NO_AREA
  const ofFile = new Map(areas.map(({ id, connections }) => [id, Object.fromEntries(connections.map((one) => [one.name, one]))]))
  const NONE = {}
  return keyedKind<ConnectionSettings>({
    key: CONNECTION_NAME,
    console: { how: 'beside' },
    second: 'looser',
    remembers: true,
    forRuns: 'at_once',
    isThere: (id) => areaOf(id).features.includes('mcp'),
    ofFile: (id) => ofFile.get(id) ?? NONE,
    read(id, value, key) {
      const { features, mcpServers } = areaOf(id)
      const reading = readValue(connectionsSchema.superRefine((connections, ctx) => checkSwitches({ connections, features }, ctx)), { [key!]: value })
      if (!reading.ok) return { ok: false, problems: reading.problems.map(({ path, message }) => ({ path: path.slice(path.indexOf(key!) + 1), message })) }
      const connection = reading.value[0]!
      const wrong = (path: string[], message: string) => ({ ok: false as const, problems: [{ path, message }] })
      if (!KINDS_OF_PAGES.includes(connection.kind)) return wrong(['kind'], `stands in the settings file alone. A page can save ${KINDS_OF_PAGES.join(', ')}`)
      if (connection.secret !== null && connection.secret !== 'stored') return wrong(['secret'], 'is "stored": an administrator gives it on the page of the connection. Only the settings file can name another place')
      if (connection.test !== undefined && connection.test !== true) return wrong(['test'], 'is true. Only the settings file can name systems that are made for each test')
      const problems = addressesOf(connection).map(([path, address], at) => ({ path, message: (at === 0 ? notOffered(address, mcpServers) : null) ?? rules.check(id, address) })).filter(isProblem)
      return problems.length > 0 ? { ok: false, problems } : { ok: true, value: { ...connection, forTests: development !== null || connection.forTests } }
    },
    write: writeConnection,
    isNoSecret: (path) => path.length === 1 && path[0] === 'secret',
    looser: (from, to) => [...otherWay(from, to), ...(to.test !== undefined && from.test === undefined ? [{ path: ['test'], message: 'lets tests and drafts reach it' }] : [])],
    async look(id, value) {
      return (await Promise.all(addressesOf(value).map(async ([path, address]) => ({ path, message: await rules.look(id, address) })))).filter(isProblem)
    },
    needs(id, would, _now, key) {
      // each secret of the area has one name, and those of a worker have one of their own
      const isTaken = areaOf(id).connections.some(({ functionSecrets = [] }) => functionSecrets.some(({ name }) => name === key))
      return [
        ...(Object.hasOwn(would, key) && isTaken ? [{ path: [], message: `cannot be called "${key}": a secret of a worker has this name already` }] : []),
        ...(Object.keys(would).length > MOST_CONNECTIONS ? [{ path: [], message: `would be connection ${MOST_CONNECTIONS + 1} of this area, and it can have ${MOST_CONNECTIONS}` }] : []),
      ]
    },
    async apply(tx, { key: name, before, after, by, at }) {
      // a value that was given for one server never goes to another one, and one that somebody left behind does not come back
      if (after === undefined || before === undefined || otherWay(before, after).length > 0 || clientOf(before) !== clientOf(after)) {
        if (await deleteStoredSecret(tx, name)) await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { connection: name } })
      }
      if (after === undefined) await deleteConnection(tx, name)
      else await putConnection(tx, { name, ...setConnection(after), by, at })
      await forgetConnectionLook(tx, name)
    },
  })
}
