/**
 * The connections that administrators save on a page (CNX-1, #2009, CNX-11, #2019, CNX-13, #2021, and OPN-3, #2059), as settings `connections.<name>` beside those of the
 * settings file. What a page saves is what the file would say, without a secret: that one is stored encrypted (docs/agents/secrets.md). The rules for
 * it are stricter than for the file, because whoever writes the file runs the machine, and an administrator of an area does not. What each kind
 * means for them stands in connection-kinds.ts:
 *
 * - No place of a secret but one of the area's own by its name (`secret-uses.ts`), and no address in the network of the Runtime, unless the file names the host (`connectionHosts`, and `mcpServers` for
 *   those servers alone).
 * - The Runtime signs in as its own machine only at a warehouse that the file names in `connectionHosts`: what this identity may read is a right of
 *   the whole installation.
 * - A name of the file stays with the file.
 * - Where an existing connection leads and how it signs in changes only with a second administrator, also over "take away" and "make anew".
 * - A stored secret was given for one server. It is deleted before the connection leads to another one.
 */
import { resolveSrv } from 'node:dns/promises'
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import type { ConnectionChoices } from '@nexgile/agent-runtime/connection-choices'
import type { LinkPlaces } from '@nexgile/agent-runtime/files'
import { givesParts, placesThatNeed } from './link-places.ts'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type LookUp, lookUp, type NotOutside, overHttpsProxy, plainHost, type Reach, whereItLeads, whyNotOutside } from '@nexgile/agent-runtime/http'
import type { Mirror } from '@nexgile/agent-runtime/connectors/web'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { type ConnectionNeed, sayNeeds } from '@nexgile/agent-runtime/releases'
import { type AreaSchedules, whyNoCall } from '@nexgile/agent-runtime/schedules'
import { isPlaceOfPage, nameIn, SECRET_PLACES, type SecretPlace } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, countOpenRunsWithChoice, deleteConnection, deleteSecret, deleteStoredSecret, forgetConnectionLook, isConnectionCheckAtWork, isConnectionProofAtWork, lockReleases, type PersonInArea, putConnection } from '@nexgile/agent-runtime/store'
import { mirrorSecret } from '@nexgile/agent-connectors/secrets'
import { WELL_KNOWN_SERVERS, wellKnownAt, type WellKnownServer } from '@nexgile/agent-connectors/servers'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { checkSwitches, CONNECTION_NAME, type ConnectionSettings, connectionsSchema, isAsBot, keepPlace, OF_THE_FILE, secretNames, setConnection } from '../connectors-part.ts'
import { type AreaSettings, type McpServersSettings, readValue, type Settings } from '../settings.ts'
import { allowsMore, identityOf, isOfMachine, isOpenField, kindOfPages, type NamedAddress, otherWay, SWITCHES_OF_PAGES } from './connection-kinds.ts'
import { choicesThatNeed } from './connection-choices.ts'
import type { ActiveReleases } from './model-users.ts'
import type { ModelRules, PlaceRules } from './not-allowed.ts'
import type { AroundSecrets } from './secrets.ts'

/** Of one area, those of the file included. */
const MOST_CONNECTIONS = 300

type OfArea = Pick<AreaSettings, 'connections' | 'connectionHosts' | 'features' | 'mcpServers'>
const NO_AREA: OfArea = { connections: [], connectionHosts: [], features: [], mcpServers: { offered: null, others: true, hosts: [] } }

const nameIt = (kind: string): string => `Whoever runs the Runtime can name the host in the settings file, under "${kind === 'mcp' ? 'mcpServers.hosts' : 'connectionHosts'}" of the area`
const WORDS: Record<NotOutside, (kind: string, host: string) => string> = {
  not_encrypted: (kind) => (kind === 'sql' || kind === DATABASE ? 'has to be "verify" for a database outside of the network of the Runtime: the certificate is what proves that it is the right one' : 'has to begin with "https:"'),
  inside: (kind) => `leads into the network of the Runtime. ${nameIt(kind)}`,
  never: () => 'leads to a place that the Runtime never calls',
  // an address that a page puts together from the name of a company stands in no field, so the host is said
  unknown: (kind, host) => `leads to a host that nobody knows here (${host}). Look whether it is written right. ${nameIt(kind)}`,
}

const hostIn = (address: string): string => (URL.canParse(address) ? plainHost(new URL(address).host) : address).slice(0, 253)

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
  /** Also where its name leads now. `servers`: it stands for the machines that are listed in the DNS under this other name. */
  look(areaId: string, address: string, kind?: string, servers?: string): Promise<string | null>
}
/** A knowledge base has one of each of these. */
const BY_BASE: readonly string[] = ['index', 'graph']
/** An index of the company that is a database, or a graph. In the words of the rules it is one. */
const DATABASE = 'database'
const inWords = (kind: string, { encryptedBy }: Pick<NamedAddress, 'encryptedBy'>): string => ((kind === 'index' || kind === 'graph') && encryptedBy ? DATABASE : kind)

/** Every address of the machines that are listed under this name. One that leads nowhere makes all of it unknown. */
export type AskServers = (name: string) => Promise<string[]>
const askServers: AskServers = async (name) => (await resolveSrv(name)).map((one) => one.name)

export const addressesOf = ({ kind, settings }: Pick<ConnectionSettings, 'kind' | 'settings'>): NamedAddress[] => kindOfPages(kind).addresses(settings)
const isProblem = (one: { path: string[]; message: string | null }): one is { path: string[]; message: string } => one.message !== null

/** Which addresses a page of an area may name. */
export function serverRules({ areas, development }: Pick<Settings, 'areas' | 'development'>, ask: LookUp = lookUp, isOverProxy: NonNullable<Reach['isOverProxy']> = (host) => overHttpsProxy(host), serversOf: AskServers = askServers): ServerRules {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const reachOf = (areaId: string, kind: string): Reach => {
    const { connectionHosts, mcpServers } = byId.get(areaId) ?? NO_AREA
    return { hosts: kind === 'mcp' ? [...connectionHosts, ...mcpServers.hosts] : connectionHosts, isOpen: development !== null, isOverProxy }
  }
  const words = (problem: NotOutside | null, kind: string, address: string): string | null => problem && WORDS[problem](kind, hostIn(address))
  return {
    check: (areaId, address, kind = 'mcp') => words(whyNotOutside(address, reachOf(areaId, kind)), kind, address),
    async look(areaId, address, kind = 'mcp', servers) {
      const leads: LookUp = servers === undefined ? ask : async () => (await Promise.all((await serversOf(servers)).map((name) => ask(name)))).flat()
      return words(await whereItLeads(address, reachOf(areaId, kind), leads), kind, servers ?? address)
    },
  }
}

/** As the settings file writes it. */
export const writeConnection = ({ kind, settings, secret, moreSecrets = [], events, test }: ConnectionSettings): JsonObject => ({
  kind, settings,
  ...(secret !== null && { secret: secret as Json }),
  ...((kind === 'worker' || kind === 'web') && moreSecrets.length > 0 && { secrets: Object.fromEntries(moreSecrets.map(({ field, place }) => [field, place as Json])) }),
  // an administrator gives it when the settings say nothing
  ...(events && events.places[0] !== 'stored' && { events: { secret: events.places[0] as Json, ...(events.places[1] && { oldSecret: events.places[1] as Json }) } }),
  ...(test !== undefined && { test: test as unknown as Json }),
})

/** A page says with this field of a value that the connection of the settings file with this name is its own now: what the file says of it counts no more. */
const INSTEAD = 'instead_of_file'
export const isInsteadOfFile = (value: Json | null | undefined): boolean => typeof value === 'object' && value !== null && !Array.isArray(value) && value[INSTEAD] === true
export const insteadOfFile = <Value extends JsonObject>(value: Value): Value & { [INSTEAD]: true } => ({ ...value, [INSTEAD]: true })
const withoutMark = (value: Json): Json => {
  if (!isInsteadOfFile(value)) return value
  const { [INSTEAD]: _, ...connection } = value as JsonObject
  return connection
}
/** With which account somebody signs in there. The password of a mirror goes to its address only, too. */
function accountOf({ sign_ins: signIns, packages }: JsonObject, part: string): string | undefined {
  const mirror = Object.entries((packages ?? {}) as unknown as Record<string, Mirror>).find(([kind]) => mirrorSecret(kind) === part)?.[1]
  if (mirror) return mirror.login && `${mirror.login.name} ${mirror.address}`
  return (signIns as Record<string, { name: string }> | undefined)?.[part]?.name
}
/** Whether a secret that was given for the one may not go to the other. `part`: the password of a site on the web, which goes with its account there and not with the search. */
export function leadsElsewhere(from: ConnectionSettings, to: ConnectionSettings, part: string | null = null): boolean {
  if (part === null || from.kind !== 'web' || to.kind !== 'web') return otherWay(from, to).length > 0 || identityOf(from.settings) !== identityOf(to.settings)
  const [before, after] = [from, to].map(({ settings }) => accountOf(settings, part))
  return before === undefined || before !== after
}
/** As a page would write what the file says, with each secret kept by the Runtime. One of the area's own with a name stays what it is. */
export function asOfPage({ events, moreSecrets = [], secret, ...connection }: ConnectionSettings): ConnectionSettings {
  const own = (place: SecretPlace): SecretPlace => (nameIn(place) === null ? 'stored' : place)
  const ofEvents = events && own(events.places[0]!)
  return {
    ...connection, secret: secret && own(secret), ...(moreSecrets.length > 0 && { moreSecrets: moreSecrets.map((one) => ({ ...one, place: own(one.place) })) }),
    ...(ofEvents && ofEvents !== 'stored' && { events: { places: [ofEvents] } }),
  }
}
/** For a page, whose value names no variable of the machine, no file and no key service: it could take a secret that is not for this area. */
const ONLY_STORED = 'is "stored": an administrator gives it on the page of the connection. Or it is a secret of the area, { named: NAME }. Only the settings file can name another place'
/** What the settings file is told to write, a page turns on with a button. */
const withButton = (message: string): string => message.replace(/ Write "features: \[([a-z0-9_, ]+)\]" beside "connections" to switch (?:it|them) on$/, (_, names: string) => ` ${howToTurnOn(names.split(', '))}`)
const forPage = (message: string): string => (!message.endsWith(SECRET_PLACES) ? withButton(message) : message.startsWith('is missing') ? `is missing. It ${ONLY_STORED}` : ONLY_STORED)
const placesOf = ({ name, secret, moreSecrets = [] }: ConnectionSettings): Map<string, SecretPlace> =>
  new Map([...(secret ? [[name, secret] as const] : []), ...moreSecrets.map((one) => [one.name, one.place] as const)])

/** Says who needs a connection, inside of the transaction that wants to change it. */
export type NeedsOf = (areaId: string) => Promise<(tx: AreaTx, connection: string) => Promise<ConnectionNeed[]>>

/** Reads the secrets of a connection of the file, for a page that takes it over. */
export type BringSecrets = NonNullable<KeyedKind<ConnectionSettings>['bring']>

/** What the program knows only later. Without `needsOf` and `bring`, nothing asks who needs a connection, and nobody copies a secret. */
export interface AroundConnections extends AroundSecrets {
  needsOf?: NeedsOf
  bring?: BringSecrets
  /** The releases whose agents work with the models of the area. Without it, nobody asks who needs a model that calls tools. */
  activeReleases?: ActiveReleases
  /** What the rules of the organisation say to a model. Without it, nobody asks them when somebody chooses one. */
  modelRules?: ModelRules
  /** The same to a connection that somebody adds, or that leads somewhere else from now on. */
  placeRules?: PlaceRules
  /** Whom roles and addresses reach in the area. Without it, nobody asks whether they are there. */
  peopleFor?(areaId: string, who: { roles: readonly string[]; people: readonly string[] }): Promise<PersonInArea[]>
}

export function connectionsKind({ areas, development, folder }: Pick<Settings, 'areas' | 'development' | 'folder'>, clock: Pick<Clock, 'now'>, rules: ServerRules = serverRules({ areas, development }), { needsOf, bring }: AroundConnections = {}): KeyedKind<ConnectionSettings> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  const areaOf = (id: string): OfArea => byId.get(id) ?? NO_AREA
  const ofFile = new Map(areas.map(({ id, connections }) => [id, Object.fromEntries(connections.map((one) => [one.name, one]))]))
  const NONE = {}
  /** What an address says by itself. `offered`: the list of servers to which it has to belong. */
  const problemOf = (id: string, { path, address, encryptedBy }: NamedAddress, of: string, offered: McpServersSettings | null): { path: string[]; message: string | null } => {
    if (address === null) return { path, message: 'is not the name or the address of one machine' }
    const kind = inWords(of, { ...(encryptedBy && { encryptedBy }) })
    const message = (offered && notOffered(address, offered)) ?? rules.check(id, address, kind)
    // the host is right, and only the line to it is open
    const isOpenLine = message !== null && encryptedBy !== undefined && address.startsWith('http:') && rules.check(id, address.replace(/^http:/, 'https:'), kind) === null
    return { path: isOpenLine ? encryptedBy : path, message }
  }
  return keyedKind<ConnectionSettings>({
    key: CONNECTION_NAME,
    console: { how: 'beside', isInstead: isInsteadOfFile },
    second: 'looser',
    remembers: true,
    forRuns: 'at_once',
    isThere: (id) => SWITCHES_OF_PAGES.some((name) => areaOf(id).features.includes(name)),
    ofFile: (id) => ofFile.get(id) ?? NONE,
    read(id, value, key) {
      const { features, mcpServers, connectionHosts } = areaOf(id)
      const reading = readValue(connectionsSchema.superRefine((connections, ctx) => checkSwitches({ connections, features }, ctx)), { [key!]: withoutMark(value) })
      if (!reading.ok) return { ok: false, problems: reading.problems.map(({ path, message }) => ({ path: path.slice(path.indexOf(key!) + 1), message: forPage(message) })) }
      const connection = reading.value[0]!
      const wrong = (path: string[], message: string) => ({ ok: false as const, problems: [{ path, message }] })
      const { kind, settings } = connection
      const needed = kindOfPages(kind).switch
      if (!features.includes(needed)) return wrong(['kind'], `needs the part "${needed}", which is off in this area. ${howToTurnOn([needed])}`)
      const elsewhere = connection.secret !== null && !isPlaceOfPage(connection.secret) ? ['secret'] : (connection.moreSecrets ?? []).filter(({ place }) => !isPlaceOfPage(place)).map(({ field }) => (kind === 'app' ? ['events', 'secret'] : ['secrets', field]))[0]
      if (elsewhere) return wrong(elsewhere, ONLY_STORED)
      if (connection.events?.places[1]) return wrong(['events', 'oldSecret'], 'stands in the settings file alone. On a page, whoever gives a new secret says how long the one before goes on')
      if (connection.test !== undefined && connection.test !== true) return wrong(['test'], 'is true. Only the settings file can name systems that are made for each test')
      if (isAsBot(connection) && settings.made_up !== undefined) return wrong(['settings', 'made_up'], 'is no place for the key of a bot with which people talk: it goes to the system itself and nowhere else. Sign in with a key that is there for tests')
      if (isOfMachine(settings)) return wrong(['settings', 'sign_in', 'aws', 'access'], 'is "keys" on a page: only the settings file says that the Runtime signs in as its own machine')
      const asMachine = kindOfPages(kind).machineAt?.(settings) ?? null
      if (asMachine !== null && development === null && !connectionHosts.includes(asMachine.toLowerCase())) return wrong(['settings', 'sign_in'], `is the identity of the installation, so the settings file says where it signs in. Whoever runs the Runtime can name the host "${asMachine}" there, under "connectionHosts" of the area`)
      const inside = development === null ? (kindOfPages(kind).inside?.(settings) ?? []).filter(({ host }) => !connectionHosts.includes(host)) : []
      if (inside.length > 0) return { ok: false, problems: inside.map(({ path, host }) => ({ path, message: host.startsWith('*.') ? 'is a whole part of your network, and only the settings file can open one' : `leads into the network of the Runtime. ${nameIt(kind)}` })) }
      const problems = addressesOf(connection).map((one, at) => problemOf(id, one, kind, at === 0 && kind === 'mcp' ? mcpServers : null)).filter(isProblem)
      return problems.length > 0 ? { ok: false, problems } : { ok: true, value: { ...connection, forTests: development !== null || connection.forTests } }
    },
    write: writeConnection,
    // the places, the names of the secrets that a function of a worker gets, a skill that another agent calls "rotate-secret", and what a ready system asks for
    isNoSecret: (path) => (path.length === 1 && path[0] === 'secret') || path[0] === 'secrets' || isOpenField(path) || (path[0] === 'settings' && ((path[1] === 'functions' && path[3] === 'secrets') || (path[1] === 'skills' && path.length === 3))),
    looser: (from, to) => [...otherWay(from, to), ...allowsMore(from, to), ...(to.test !== undefined && from.test === undefined ? [{ path: ['test'], message: 'lets tests and drafts reach it' }] : [])],
    async look(id, value) {
      return (await Promise.all(addressesOf(value).map(async ({ path, address, servers, ...one }) => ({ path, message: address === null ? null : await rules.look(id, address, inWords(value.kind, one), servers) })))).filter(isProblem)
    },
    needs(id, would, now, key) {
      const own = would[key]
      const before = (now('connections') as Readonly<Record<string, ConnectionSettings>>)[key]
      const chosen = before === undefined || before.kind === own?.kind ? [] : choicesThatNeed(now('connectionChoices') as ConnectionChoices, key)
      const places = own && givesParts(own) ? [] : placesThatNeed(now('linkPlaces') as LinkPlaces, key)
      const others = Object.values(would).filter(({ name }) => name !== key)
      // each secret of the area has one name, and those of a worker have one of their own
      const isTaken = own !== undefined && others.some(({ moreSecrets = [] }) => moreSecrets.some(({ name }) => name === key))
      const taken = new Set(others.flatMap((one) => [one.name, ...secretNames(one)]))
      const base = own && BY_BASE.includes(own.kind) ? others.find(({ kind, settings }) => kind === own.kind && settings.base === own.settings.base) : undefined
      const twice = (own?.moreSecrets ?? []).filter(({ name }) => taken.has(name))
      return [
        ...(chosen.length > 0 ? [{ path: own ? ['kind'] : [], message: `${own ? 'cannot change' : `The connection "${key}" cannot go`}: starts can choose it, as ${chosen.slice(0, 5).join(', ')}${chosen.length > 5 ? ` and ${chosen.length - 5} more` : ''}. Take it out of these choices first` }] : []),
        ...(places.length > 0 ? [{ path: own ? ['kind'] : [], message: `${own ? 'cannot change' : `The connection "${key}" cannot go`}: links to files are taken from ${places.slice(0, 5).join(', ')}${places.length > 5 ? ` and ${places.length - 5} more` : ''} over it. Take these places away first` }] : []),
        ...(base ? [{ path: ['settings', 'base'], message: `is the knowledge base "${String(base.settings.base)}", which has its ${base.kind} at the connection "${base.name}" already` }] : []),
        ...(isTaken ? [{ path: [], message: `cannot be called "${key}": a secret of a worker has this name already` }] : []),
        ...twice.map(({ name, field }) => ({ path: ['secrets', field], message: `makes the name "${name}", which another connection or secret of this area has already` })),
        ...(Object.keys(would).length > MOST_CONNECTIONS ? [{ path: [], message: `would be connection ${MOST_CONNECTIONS + 1} of this area, and it can have ${MOST_CONNECTIONS}` }] : []),
      ]
    },
    ...(needsOf && {
      async users(id: string) {
        const needsIn = await needsOf(id)
        return {
          hold: lockReleases,
          async problems(tx: AreaTx, { key: name, before, after }: { key: string; before: ConnectionSettings | undefined; after: ConnectionSettings | undefined }) {
            // what the check has made over there would stay, and nobody would know where
            if (!after && ((await isConnectionCheckAtWork(tx, name, clock.now())) || (await isConnectionProofAtWork(tx, name, clock.now())))) return [{ path: [], message: `The connection "${name}" is being checked at the moment. Stop the check on its page first: then it takes away what it has made.` }]
            // what a release needs stays as it is, whatever else of the connection changes
            if (after && before?.kind === after.kind) return []
            // somebody can have taken the choice away since: a run stays with what it began with
            const open = await countOpenRunsWithChoice(tx, name)
            if (open > 0) return [{ path: after ? ['kind'] : [], message: `${open === 1 ? 'A run that is' : `${open} runs that are`} not over ${open === 1 ? 'works' : 'work'} with the connection "${name}", which ${open === 1 ? 'its' : 'their'} start has chosen. Let ${open === 1 ? 'it' : 'them'} come to an end first, or stop ${open === 1 ? 'it' : 'them'}.` }]
            const said = sayNeeds(name, await needsIn(tx, name), after?.kind ?? null)
            return said === null ? [] : [{ path: [], message: said }]
          },
          async doubts(_tx: AreaTx, { key: name, before, after }: { key: string; before: ConnectionSettings | undefined; after: ConnectionSettings | undefined }, now: (of: string) => unknown) {
            if (whyNoCall(before) !== null || whyNoCall(after) === null || !areaOf(id).features.includes('schedules')) return []
            const calls = Object.values(now('schedules') as AreaSchedules).filter(({ call }) => call?.connection === name).map(({ title }) => `"${title}"`)
            const named = calls.length > 5 ? `${calls.slice(0, 5).join(', ')} and ${calls.length - 5} more` : calls.join(', ')
            return calls.length === 0 ? [] : [{ code: 'schedules_call', message: `${calls.length === 1 ? `The schedule ${named} calls` : `These schedules call`} an address over it${calls.length === 1 ? ' and stops' : `, and stop: ${named}`}.` }]
          },
        }
      },
    }),
    ...(bring && { bring }),
    async apply(tx, { areaId, key: name, before, after, by, at }) {
      // a value that was given for one server never goes to another one, and one that somebody left behind does not come back
      const [were, are] = [before ? placesOf(before) : new Map<string, SecretPlace>(), after ? placesOf(after) : new Map<string, SecretPlace>()]
      // a place in the file that a connection still names is not taken away
      if (before?.secret && before.secret !== 'stored') await putConnection(tx, { name, ...setConnection(before), secret: null, by, at })
      for (const secret of new Set([name, ...were.keys(), ...are.keys()])) {
        const part = after?.moreSecrets?.find((one) => one.name === secret)?.field ?? before?.moreSecrets?.find((one) => one.name === secret)?.field
        if (after && before && !leadsElsewhere(before, after, part) && were.get(secret) === 'stored' && are.get(secret) === 'stored') continue
        if (await deleteStoredSecret(tx, secret)) {
          await addAreaEvent(tx, clock, { type: 'connection.secret_removed', v: 1, actor: { kind: 'person', id: by }, details: { connection: name, ...(part !== undefined && { part }) } })
        } else await deleteSecret(tx, secret)
      }
      if (after === undefined) await deleteConnection(tx, name)
      else {
        const isOfFile = after === ofFile.get(areaId)?.[name]
        await putConnection(tx, { name, ...setConnection(after), by: isOfFile ? OF_THE_FILE : by, at })
        for (const [secret, place] of are) if (place !== 'stored') await keepPlace(tx, secret, place, folder, at)
      }
      await forgetConnectionLook(tx, name)
    },
  })
}
