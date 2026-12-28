/**
 * The connections that administrators save on a page (CNX-1, #2009, CNX-11, #2019, CNX-13, #2021, and OPN-3, #2059), as settings `connections.<name>` beside those of the
 * settings file. What a page saves is what the file would say, without a secret: that one is stored encrypted (docs/agents/secrets.md). The rules for
 * it are stricter than for the file, because whoever writes the file runs the machine, and an administrator of an area does not. What each kind
 * means for them stands in connection-kinds.ts:
 *
 * - No place of a secret, and no address in the network of the Runtime, unless the file names the host (`connectionHosts`, and `mcpServers` for
 *   those servers alone).
 * - The Runtime signs in as its own machine only at a warehouse that the file names in `connectionHosts`: what this identity may read is a right of
 *   the whole installation.
 * - A name of the file stays with the file.
 * - Where an existing connection leads and how it signs in changes only with a second administrator, also over "take away" and "make anew".
 * - A stored secret was given for one server. It is deleted before the connection leads to another one.
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type LookUp, lookUp, type NotOutside, overProxy, plainHost, type Reach, whereItLeads, whyNotOutside } from '@nexgile/agent-runtime/http'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { deleteConnection, deleteStoredSecret, forgetConnectionLook, putConnection } from '@nexgile/agent-runtime/store'
import { WELL_KNOWN_SERVERS, wellKnownAt, type WellKnownServer } from '@nexgile/agent-connectors/servers'
import { checkSwitches, CONNECTION_NAME, type ConnectionSettings, connectionsSchema, secretNames, setConnection } from '../connectors-part.ts'
import { type AreaSettings, type McpServersSettings, readValue, type Settings } from '../settings.ts'
import { allowsMore, isOfMachine, kindOfPages, type NamedAddress, otherWay, SWITCHES_OF_PAGES } from './connection-kinds.ts'

/** Of one area, those of the file included. */
const MOST_CONNECTIONS = 300

type OfArea = Pick<AreaSettings, 'connections' | 'connectionHosts' | 'features' | 'mcpServers'>
const NO_AREA: OfArea = { connections: [], connectionHosts: [], features: [], mcpServers: { offered: null, others: true, hosts: [] } }

const nameIt = (kind: string): string => `Whoever runs the Runtime can name the host in the settings file, under "${kind === 'mcp' ? 'mcpServers.hosts' : 'connectionHosts'}" of the area`
const WORDS: Record<NotOutside, (kind: string) => string> = {
  not_encrypted: (kind) => (kind === 'sql' ? 'has to be "verify" for a database outside of the network of the Runtime: the certificate is what proves that it is the right one' : 'has to begin with "https:"'),
  inside: (kind) => `leads into the network of the Runtime. ${nameIt(kind)}`,
  unknown: (kind) => `leads to a host that nobody knows here. Look whether it is written right. ${nameIt(kind)}`,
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
  /** What an address says by itself. `kind` of the connection, `mcp` without it. */
  check(areaId: string, address: string, kind?: string): string | null
  /** Also where its name leads now. */
  look(areaId: string, address: string, kind?: string): Promise<string | null>
}

export const addressesOf = ({ kind, settings }: Pick<ConnectionSettings, 'kind' | 'settings'>): NamedAddress[] => kindOfPages(kind).addresses(settings)
const isProblem = (one: { path: string[]; message: string | null }): one is { path: string[]; message: string } => one.message !== null

/** Which addresses a page of an area may name. */
export function serverRules({ areas, development }: Pick<Settings, 'areas' | 'development'>, ask: LookUp = lookUp, isOverProxy: NonNullable<Reach['isOverProxy']> = (host) => overProxy(host)): ServerRules {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const reachOf = (areaId: string, kind: string): Reach => {
    const { connectionHosts, mcpServers } = byId.get(areaId) ?? NO_AREA
    return { hosts: kind === 'mcp' ? [...connectionHosts, ...mcpServers.hosts] : connectionHosts, isOpen: development !== null, isOverProxy }
  }
  const words = (problem: NotOutside | null, kind: string): string | null => problem && WORDS[problem](kind)
  return {
    check: (areaId, address, kind = 'mcp') => words(whyNotOutside(address, reachOf(areaId, kind)), kind),
    look: async (areaId, address, kind = 'mcp') => words(await whereItLeads(address, reachOf(areaId, kind), ask), kind),
  }
}

/** As the settings file writes it. */
export const writeConnection = ({ kind, settings, secret, functionSecrets = [], test }: ConnectionSettings): JsonObject => ({
  kind, settings,
  ...(secret !== null && { secret: secret as Json }),
  ...(functionSecrets.length > 0 && { secrets: Object.fromEntries(functionSecrets.map(({ field, place }) => [field, place as Json])) }),
  ...(test !== undefined && { test: test as unknown as Json }),
})

const clientOf = ({ settings: { sign_in } }: ConnectionSettings): string => JSON.stringify(sign_in)

export function connectionsKind({ areas, development }: Pick<Settings, 'areas' | 'development'>, clock: Pick<Clock, 'now'>, rules: ServerRules = serverRules({ areas, development })): KeyedKind<ConnectionSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const areaOf = (id: string): OfArea => byId.get(id) ?? NO_AREA
  const ofFile = new Map(areas.map(({ id, connections }) => [id, Object.fromEntries(connections.map((one) => [one.name, one]))]))
  const NONE = {}
  /** What an address says by itself. `offered`: the list of servers to which it has to belong. */
  const problemOf = (id: string, { path, address, encryptedBy }: NamedAddress, kind: string, offered: McpServersSettings | null): { path: string[]; message: string | null } => {
    if (address === null) return { path, message: 'is not the name or the address of one machine' }
    const message = (offered && notOffered(address, offered)) ?? rules.check(id, address, kind)
    // the host is right, and only the line to it is open
    const isOpenLine = message !== null && encryptedBy !== undefined && address.startsWith('http:') && rules.check(id, address.replace(/^http:/, 'https:'), kind) === null
    return { path: isOpenLine ? encryptedBy : path, message }
  }
  return keyedKind<ConnectionSettings>({
    key: CONNECTION_NAME,
    console: { how: 'beside' },
    second: 'looser',
    remembers: true,
    forRuns: 'at_once',
    isThere: (id) => SWITCHES_OF_PAGES.some((name) => areaOf(id).features.includes(name)),
    ofFile: (id) => ofFile.get(id) ?? NONE,
    read(id, value, key) {
      const { features, mcpServers, connectionHosts } = areaOf(id)
      const reading = readValue(connectionsSchema.superRefine((connections, ctx) => checkSwitches({ connections, features }, ctx)), { [key!]: value })
      if (!reading.ok) return { ok: false, problems: reading.problems.map(({ path, message }) => ({ path: path.slice(path.indexOf(key!) + 1), message })) }
      const connection = reading.value[0]!
      const wrong = (path: string[], message: string) => ({ ok: false as const, problems: [{ path, message }] })
      const { kind, settings } = connection
      const needed = kindOfPages(kind).switch
      if (!features.includes(needed)) return wrong(['kind'], `needs the switch "${needed}", which is off in this area`)
      const elsewhere = connection.secret !== null && connection.secret !== 'stored' ? ['secret'] : (connection.functionSecrets ?? []).filter(({ place }) => place !== 'stored').map(({ field }) => ['secrets', field])[0]
      if (elsewhere) return wrong(elsewhere, 'is "stored": an administrator gives it on the page of the connection. Only the settings file can name another place')
      if (connection.test !== undefined && connection.test !== true) return wrong(['test'], 'is true. Only the settings file can name systems that are made for each test')
      if (isOfMachine(settings)) return wrong(['settings', 'sign_in', 'aws', 'access'], 'is "keys" on a page: only the settings file says that the Runtime signs in as its own machine')
      const asMachine = kindOfPages(kind).machineAt?.(settings) ?? null
      if (asMachine !== null && development === null && !connectionHosts.includes(asMachine.toLowerCase())) return wrong(['settings', 'sign_in'], `is the identity of the installation, so the settings file says where it signs in. Whoever runs the Runtime can name the host "${asMachine}" there, under "connectionHosts" of the area`)
      const problems = addressesOf(connection).map((one, at) => problemOf(id, one, kind, at === 0 && kind === 'mcp' ? mcpServers : null)).filter(isProblem)
      return problems.length > 0 ? { ok: false, problems } : { ok: true, value: { ...connection, forTests: development !== null || connection.forTests } }
    },
    write: writeConnection,
    // the places, the names of the secrets that a function of a worker gets, and a skill that another agent calls "rotate-secret"
    isNoSecret: (path) => (path.length === 1 && path[0] === 'secret') || path[0] === 'secrets' || (path[0] === 'settings' && ((path[1] === 'functions' && path[3] === 'secrets') || (path[1] === 'skills' && path.length === 3))),
    looser: (from, to) => [...otherWay(from, to), ...allowsMore(from, to), ...(to.test !== undefined && from.test === undefined ? [{ path: ['test'], message: 'lets tests and drafts reach it' }] : [])],
    async look(id, value) {
      return (await Promise.all(addressesOf(value).map(async ({ path, address }) => ({ path, message: address === null ? null : await rules.look(id, address, value.kind) })))).filter(isProblem)
    },
    needs(id, would, _now, key) {
      const own = would[key]
      const others = Object.values(would).filter(({ name }) => name !== key)
      // each secret of the area has one name, and those of a worker have one of their own
      const isTaken = own !== undefined && others.some(({ functionSecrets = [] }) => functionSecrets.some(({ name }) => name === key))
      const taken = new Set(others.flatMap((one) => [one.name, ...secretNames(one)]))
      const twice = (own?.functionSecrets ?? []).filter(({ name }) => taken.has(name))
      return [
        ...(isTaken ? [{ path: [], message: `cannot be called "${key}": a secret of a worker has this name already` }] : []),
        ...twice.map(({ name, field }) => ({ path: ['secrets', field], message: `makes the name "${name}", which another connection or secret of this area has already` })),
        ...(Object.keys(would).length > MOST_CONNECTIONS ? [{ path: [], message: `would be connection ${MOST_CONNECTIONS + 1} of this area, and it can have ${MOST_CONNECTIONS}` }] : []),
      ]
    },
    async apply(tx, { key: name, before, after, by, at }) {
      // a value that was given for one server never goes to another one, and one that somebody left behind does not come back
      const isOther = after === undefined || before === undefined || otherWay(before, after).length > 0 || clientOf(before) !== clientOf(after)
      const kept = isOther ? [] : secretNames(after)
      const old = new Set([name, ...[before, after].flatMap((one) => (one ? secretNames(one) : []))].filter((one) => !kept.includes(one)))
      for (const secret of old) if (await deleteStoredSecret(tx, secret)) await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { connection: name, ...(secret !== name && { part: secret.slice(name.length + 1) }) } })
      if (after === undefined) await deleteConnection(tx, name)
      else await putConnection(tx, { name, ...setConnection(after), by, at })
      await forgetConnectionLook(tx, name)
    },
  })
}
