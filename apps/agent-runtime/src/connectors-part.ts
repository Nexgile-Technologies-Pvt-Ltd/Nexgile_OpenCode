/**
 * The business systems of an area in the program: what the settings say about them goes into the database, and the connectors read it there
 * at each call. What an area no longer names is taken out again.
 */
import { z } from 'zod'
import { connectorsOf, type Connectors, type ConnectorsParts, needsNoSecret } from '@nexgile/agent-runtime/connectors'
import { AppEvents, type AppEventsDeps, appSettingsSchema } from '@nexgile/agent-runtime/connectors/app'
import { HttpSettingsSchema } from '@nexgile/agent-runtime/connectors/http'
import { AreaAccess, type ConsentDeps, type ReadyConnections } from '@nexgile/agent-runtime/connectors/area'
import { McpSettingsSchema, programSigner } from '@nexgile/agent-runtime/connectors/mcp'
import { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import { ServiceNowSettingsSchema } from '@nexgile/agent-runtime/connectors/servicenow'
import { SharePointSettingsSchema } from '@nexgile/agent-runtime/connectors/sharepoint'
import { SqlSettingsSchema } from '@nexgile/agent-runtime/connectors/sql'
import type { Clock, JsonObject, ToolConnector } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import { AreaSecrets, keyServices, localSecrets, outerPlace, referenceOf, SECRET_PLACES, secretPlace, SecretUnreadable, type SecretPlace } from '@nexgile/agent-runtime/secrets'
import { deleteConnection, deleteSecret, getSecretRow, listConnectionRows, listConnections, listSecrets, putConnection, putSecret, type AreaTx, type SetConnection, type SetConnections, type Store } from '@nexgile/agent-runtime/store'
import { WORKER_SECRET, workerSecretName, WorkerSettingsSchema } from '@nexgile/agent-runtime/workers'
import { type ConnectionEvents, connectionEventsSchema } from './event-secrets.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

/** The name that a package has in its `connections.yaml`. */
const NAME = /^[a-z][a-z0-9-]{0,62}$/
const LONGEST_NAME = 63
const secret = secretPlace.optional()

const forTests = z.literal(true, { error: 'has to be true, and only for a system that is there for tests' })
/** Where the systems for one test are made, and which of them this connection leads to (docs/agents/tests.md). Of a worker: which one its functions work with. */
const worlds = z.strictObject({
  worlds: z.url({ protocol: /^https?$/, error: 'is not the address at which such systems are made: http://127.0.0.1:4151/_dev/worlds' }).refine((value) => !/[?#]/.test(value) && new URL(value).username === '', 'has no "?", no "#" and no login in it'),
  system: z.string().regex(/^[\w.-]{1,100}$/, 'is not the name of a system there'),
  /** What a read changes there too, such as a counter: `tokens`, `invoices.lastSeen`. */
  leaveOut: z.array(z.string().min(1).max(200)).max(50).default([]),
  /** Whose account over there is the one of the area, where an administrator would agree to it on a page: there is no page in a test. */
  account: z.string().min(1).max(200).optional(),
})
/** Only with this field a test of a package reaches the system, and so does a draft that somebody tries (docs/agents/try-a-draft.md). */
const test = forTests.optional()
const testOrWorlds = z.union([forTests, worlds], { error: 'is true for a system that is there for tests, or { worlds, system } for one that is made for each test' }).optional()

export const connectionsSchema = z
  .record(
    z.string().regex(NAME),
    z
      .discriminatedUnion(
        'kind',
        [
          // a system of the catalogue: its addresses and requests stand there (docs/agents/ready-connections.md)
          z.strictObject({ kind: z.literal('app'), settings: appSettingsSchema(), secret, events: connectionEventsSchema.optional(), test: testOrWorlds }),
          z.strictObject({ kind: z.literal('http'), settings: HttpSettingsSchema, secret, test: testOrWorlds }),
          z.strictObject({ kind: z.literal('mcp'), settings: McpSettingsSchema, secret, test: testOrWorlds }),
          z.strictObject({ kind: z.literal('servicenow'), settings: ServiceNowSettingsSchema, secret, test: testOrWorlds }),
          z.strictObject({ kind: z.literal('sharepoint'), settings: SharePointSettingsSchema, secret, test }),
          z.strictObject({ kind: z.literal('sql'), settings: SqlSettingsSchema, secret, test }),
          // a program of the customer: it comes to the Runtime with an access key, and gets for each function the secrets that stand here
          z.strictObject({ kind: z.literal('worker'), settings: WorkerSettingsSchema.prefault({}), secrets: z.record(z.string().regex(WORKER_SECRET), outerPlace).default({}), test: testOrWorlds }),
        ],
        { error: 'is not a kind of connection that this version knows: app, http, mcp, servicenow, sharepoint, sql or worker' },
      )
      .superRefine((connection, ctx) => {
        if (connection.kind === 'worker') return checkWorker(connection, ctx)
        const { settings, secret: place } = connection
        const signsIn = !('sign_in' in settings && needsNoSecret(settings))
        if (signsIn && place === undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: `is missing: ${SECRET_PLACES}` })
        if (!signsIn && place !== undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: `is never sent, because "sign_in" ${'sign_in' in settings && settings.sign_in === 'none' ? 'is none' : 'needs none'}` })
        if (connection.kind === 'app' && connection.settings.made_up !== undefined && connection.test === undefined) ctx.addIssue({ code: 'custom', path: ['settings', 'made_up'], message: 'leads to a made-up copy of the system. Write "test: true" beside "settings", so that nobody takes it for the real one' })
        // nobody can agree on a page during a test or a try
        const byConsent = connection.kind === 'app' && typeof connection.settings.sign_in === 'object' && 'area' in connection.settings.sign_in
        const { account } = typeof connection.test === 'object' ? connection.test : {}
        if (byConsent && typeof connection.test === 'object' && account === undefined) ctx.addIssue({ code: 'custom', path: ['test', 'account'], message: 'is missing: whose account over there is the one of the area, such as "mia"' })
        if (!byConsent && account !== undefined) ctx.addIssue({ code: 'custom', path: ['test', 'account'], message: 'is only for a connection with "sign_in: { area: … }"' })
      }),
  )
  .superRefine((all, ctx) => {
    // each secret has one name in the area: the one of a connection is called like it, and those of a worker like it and then themselves
    const taken = new Set(Object.keys(all))
    for (const [name, connection] of Object.entries(all)) {
      if (connection?.kind !== 'worker') continue
      for (const secret of Object.keys(connection.secrets ?? {})) {
        const row = workerSecretName(name, secret)
        if (row.length > LONGEST_NAME) ctx.addIssue({ code: 'custom', path: [name, 'secrets', secret], message: `makes the name "${row}", which has more than ${LONGEST_NAME} characters` })
        else if (taken.has(row)) ctx.addIssue({ code: 'custom', path: [name, 'secrets', secret], message: `makes the name "${row}", which another connection or secret of this area has already` })
        taken.add(row)
      }
    }
  })
  .nullish()
  .transform((all) =>
    Object.entries(all ?? {}).map(([name, connection]): ConnectionSettings => {
      const { kind, settings, test } = connection
      // a made-up copy is there for tests, also when a test gets one of its own
      const forTests = test === true || (connection.kind === 'app' && connection.settings.made_up !== undefined)
      const own = { name, kind, settings: settings as JsonObject, forTests, ...(test && { test }) }
      if (connection.kind === 'app') return { ...own, secret: connection.secret ?? null, ...(connection.events && { events: connection.events }) }
      if (connection.kind !== 'worker') return { ...own, secret: connection.secret ?? null }
      return { ...own, secret: null, functionSecrets: Object.entries(connection.secrets).map(([secret, place]) => ({ name: workerSecretName(name, secret), field: secret, place })) }
    }),
  )

/** The databases that a connection could read before there was a switch. */
const BEFORE_THE_SWITCH = ['postgresql', 'sqlserver']

/** What the connections of an area need and its `features` do not have. */
export function checkSwitches({ connections, features }: { connections: readonly ConnectionSettings[]; features: readonly AreaFeature[] }, ctx: z.RefinementCtx): void {
  // after a mistake in one of the two it is not in its form yet, and that mistake is said first
  if (!Array.isArray(connections) || !Array.isArray(features)) return
  for (const { name, kind, settings } of connections) {
    const place = kind === 'mcp' && !features.includes('mcp') ? newInMcp(settings) : null
    if (place) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', ...place], message: 'is a new part of MCP servers, which is off in this area. Write "features: [mcp]" beside "connections" to switch it on', input: undefined })
    if (features.includes('connections')) continue
    if (kind === 'app') ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is a ready connection, and those are off in this area. Write "features: [connections]" beside "connections" to switch them on', input: undefined })
    if (kind !== 'sql' || BEFORE_THE_SWITCH.includes(settings.system as string)) continue
    ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'system'], message: 'is one of the new databases, which are off in this area. Write "features: [connections]" beside "connections" to switch them on', input: undefined })
  }
}

/** Where the settings of an MCP server say something that a Runtime without the switch does not do, or null. */
function newInMcp({ sign_in: signIn, pass_on }: JsonObject): string[] | null {
  if (pass_on !== undefined) return ['pass_on']
  if (typeof signIn !== 'object' || signIn === null || Array.isArray(signIn)) return null
  if ('oauth' in signIn) return ['sign_in', 'oauth']
  const person = signIn.person as JsonObject | undefined
  const field = person && ['issuer', 'resource', 'tells_issuer'].find((name) => name in person)
  if (field !== undefined) return ['sign_in', 'person', field]
  return person && ['none', 'signed'].includes(String(person.client_in)) ? ['sign_in', 'person', 'client_in'] : null
}

function checkWorker({ settings: { functions }, secrets }: { settings: { functions: Record<string, { secrets: string[] }> }; secrets: Record<string, unknown> }, ctx: z.RefinementCtx): void {
  const used = new Set<string>()
  for (const [name, { secrets: names }] of Object.entries(functions)) {
    for (const [at, secret] of names.entries()) {
      used.add(secret)
      if (!Object.hasOwn(secrets, secret)) ctx.addIssue({ code: 'custom', path: ['settings', 'functions', name, 'secrets', at], message: `names "${secret}", which is missing in "secrets" beside "settings"` })
    }
  }
  for (const secret of Object.keys(secrets)) if (!used.has(secret)) ctx.addIssue({ code: 'custom', path: ['secrets', secret], message: 'goes to nobody: name it in "settings.functions" for the functions that need it' })
}

export interface TestWorlds {
  worlds: string
  system: string
  leaveOut: string[]
  /** Whose account is the one of the area there. Only with `sign_in: { area: … }`. */
  account?: string
}

export interface ConnectionSettings {
  name: string
  kind: 'app' | 'http' | 'mcp' | 'servicenow' | 'sharepoint' | 'sql' | 'worker'
  settings: JsonObject
  /** A draft that somebody tries may reach it as it is: the settings say `test: true`, or the program is one for development. */
  forTests: boolean
  secret: SecretPlace | null
  /** True: the system, or the worker, is there for tests. Else where a system is made for each test and each try. Without it, no test of a package calls it. */
  test?: true | TestWorlds
  /** Of a ready connection: the secrets with which its system signs its events, when they have one of their own. */
  events?: ConnectionEvents
  /** Of a worker: its secrets by the names that they have in the database, and `field` as its functions get them. */
  functionSecrets?: Array<{ name: string; field: string; place: Exclude<SecretPlace, 'stored'> }>
}

/** The headers that the MCP servers of an area get from the start of a run: `pass_on` of their settings. */
export function headersPassedOn({ areas }: Pick<Settings, 'areas'>): (areaId: string) => readonly string[] {
  const names = new Map(areas.map(({ id, connections }) => [id, [...new Set(connections.flatMap(({ kind, settings }) => (kind === 'mcp' ? ((settings.pass_on as string[] | undefined) ?? []) : [])).map((name) => name.toLowerCase()))]]))
  return (areaId) => names.get(areaId) ?? []
}

/** Whoever changed a row in another way keeps it: only what came from the settings goes with them. */
const BY = 'settings'

const setConnection = ({ name, kind, settings, forTests, secret }: Pick<ConnectionSettings, 'name' | 'kind' | 'settings' | 'forTests' | 'secret'>): SetConnection => ({ kind, settings, forTests, secret: secret && name })

/**
 * What the program believes about its connections: what its own settings say, and not what the database says. Whoever may write into the
 * database could else lead a connection to another address, or name another place for a secret, and get what the Runtime signs in with.
 */
export function setConnections({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, log: Log): SetConnections {
  const connections = new Map(areas.map(({ id, connections }) => [id, new Map(connections.map((one) => [one.name, setConnection(one)]))]))
  const places = new Map(areas.map(({ id, connections }) => [id, new Map(connections.flatMap(({ name, secret, functionSecrets = [] }) => [
    ...(secret ? [[name, secret === 'stored' ? { source: secret } : referenceOf(secret, folder)] as const] : []),
    ...functionSecrets.map((one) => [one.name, referenceOf(one.place, folder)] as const),
  ]))]))
  const told = new Set<string>()
  return {
    connection: (area, name) => connections.get(area)?.get(name) ?? null,
    secret: (area, name) => places.get(area)?.get(name) ?? null,
    onOther({ area, what, name, changedAt }) {
      const key = JSON.stringify([area, what, name, changedAt])
      if (told.has(key)) return
      told.add(key)
      log.warn('connection_is_not_as_set', { area, what, name, changed_at: changedAt.toISOString() })
    },
  }
}

/** Brings the connections of every area to what the settings say. A row that says the same already stays as it is. */
export async function putConnections({ areas, folder }: Pick<Settings, 'areas' | 'folder'>, store: Store, log: Log, at: Date): Promise<void> {
  for (const { id, connections } of areas) {
    const gone = await store.inArea(
      id,
      async (tx) => {
        const known = await listConnectionRows(tx)
        const rows = await listSecrets(tx)
        for (const { name, kind, settings, forTests, secret: place, functionSecrets = [] } of connections) {
          for (const one of functionSecrets) await keepPlace(tx, one.name, one.place, folder, at)
          const row = known.find((one) => one.name === name)
          const wanted = setConnection({ name, kind, settings, forTests, secret: place })
          if (place && place !== 'stored') await keepPlace(tx, name, place, folder, at)
          else if (row?.secret === name && rows.some((one) => one.name === name && one.changedBy === BY)) {
            // what an administrator gives comes later, and until then the place of before holds no more
            await putConnection(tx, { name, ...wanted, secret: null, by: BY, at })
            await deleteSecret(tx, name)
            row.secret = null
          }
          if (!row || !Bun.deepEquals({ kind: row.kind, settings: row.settings, forTests: row.forTests, secret: row.secret }, wanted, true)) await putConnection(tx, { name, ...wanted, by: BY, at })
        }
        const old = known.filter(({ name, changedBy }) => changedBy === BY && !connections.some((one) => one.name === name))
        for (const { name } of old) await deleteConnection(tx, name)
        const used = new Set(connections.flatMap(({ name, secret: place, functionSecrets = [] }) => [...(place ? [name] : []), ...functionSecrets.map((one) => one.name)]))
        for (const { name, changedBy } of await listSecrets(tx)) if (changedBy === BY && !used.has(name)) await deleteSecret(tx, name)
        return old.map(({ name }) => name)
      },
      'connections.settings',
    )
    if (gone.length > 0) log.warn('connections_removed', { area: id, connections: gone.join(', ') })
  }
}

/** Only where it is. The value never comes into the database. */
async function keepPlace(tx: AreaTx, name: string, place: Exclude<SecretPlace, 'stored'>, folder: string, at: Date): Promise<void> {
  const wanted = referenceOf(place, folder)
  const row = await getSecretRow(tx, name)
  if (row?.source !== wanted.source || row.reference !== wanted.reference) await putSecret(tx, { name, ...wanted, by: BY, at })
}

interface Base {
  settings: Settings
  store: Store
  network: Network
  env: Environment
  clock: Clock
  log: Log
}

export function createSecrets({ settings, store, network, env, clock, log }: Base): AreaSecrets {
  const now = () => clock.now()
  return new AreaSecrets({ store, clock, keys: settings.encryptionKeys, env, services: keyServices(settings.secrets, { fetch: network.fetch, own: localSecrets(env, settings.folder), now }), log })
}

/** By this address the sign-in services of MCP servers know the program. The document stands there (`oauth_client.document`). */
export const clientAddress = ({ address }: Pick<Settings, 'address'>): string => `${address.origin}${address.path}${CLIENT_PATH}`
export const CLIENT_PATH = '/connect/client.json'

/** The page on which a person connects their own account, and an administrator the one of the area. The questions of runs lead there, and the business system sends the browser back below it. */
export const CONNECT_PATH = '/connect'

/** Both kinds of accounts sign in over the same address: whoever registers the Runtime at a business system has one to write down. */
function consentIn({ settings, store, network, secrets, clock }: Pick<Base, 'settings' | 'store' | 'network' | 'clock'> & { secrets: AreaSecrets }): ConsentDeps {
  const page = `${settings.address.origin}${settings.address.path}${CONNECT_PATH}`
  return {
    store,
    keys: settings.encryptionKeys,
    secretOf: (areaId, name) => secrets.read(areaId, name),
    fetch: network.fetch,
    clock,
    sign: programSigner(settings.encryptionKeys, () => clock.now()),
    redirectUri: `${page}/callback`,
  }
}

/** The accounts of the areas themselves. */
export const createAreaAccess = (base: Parameters<typeof consentIn>[0]): AreaAccess => new AreaAccess(consentIn(base))

/** What the systems of the catalogue tell by themselves. */
export const createAppEvents = ({ store, secrets, eventSecretsOf, readyConnections, clock }: Pick<Base, 'store' | 'clock'> & { secrets: AreaSecrets; readyConnections: Pick<ReadyConnections, 'accountId'> } & Pick<AppEventsDeps, 'eventSecretsOf'>): AppEvents =>
  new AppEvents({
    connectionsIn: async (areaId) => (await store.inArea(areaId, (tx) => listConnections(tx), 'app_events.connections')).filter(({ kind }) => kind === 'app'),
    secretOf: (areaId, name) => secrets.read(areaId, name),
    eventSecretsOf,
    accountIdOf: (areaId, connection) => readyConnections.accountId(areaId, connection, AbortSignal.timeout(ACCOUNT_MS)),
    now: () => clock.now(),
  })
/** The system that sent an event waits for the answer. */
const ACCOUNT_MS = 5_000

export function createPersonAccess({ questions, ...base }: Parameters<typeof consentIn>[0] & { questions: PostgresQuestions }): PersonAccess {
  const { origin, path } = base.settings.address
  return new PersonAccess({ ...consentIn(base), questions, linkTo: (area, connection) => `${origin}${path}${CONNECT_PATH}?${new URLSearchParams({ area, connection })}` })
}

type ConnectorsBase = Pick<Base, 'settings' | 'store' | 'network' | 'log'> & { secrets: AreaSecrets; worker: ToolConnector } & Pick<ConnectorsParts, 'people' | 'accounts' | 'toolChanged' | 'documentsFetch'> & { clock: Pick<Clock, 'now'> }

/** One for the whole program: the limits of a system and its access tokens hold for all runs together. */
export async function createConnectors({ settings, store, network, secrets, worker, people, accounts, log, toolChanged, documentsFetch, clock }: ConnectorsBase): Promise<Connectors> {
  // like the key of a model, a secret that is not there stops one connection and not the program. A key service is not asked: it may be slow
  for (const { id, connections } of settings.areas) {
    const all = connections.flatMap(({ name, secret: place, functionSecrets = [] }) => [{ row: name, place, field: `${name}.secret` }, ...functionSecrets.map((one) => ({ row: one.name, place: one.place, field: `${name}.secrets.${one.field}` }))])
    for (const { row, place, field } of all) {
      if (!place || (place !== 'stored' && !('env' in place) && !('file' in place))) continue
      try {
        await secrets.look(id, row)
      } catch (err) {
        if (!(err instanceof SecretUnreadable)) throw err
        log.warn('connection_secret_missing', { field: `areas.${id}.connections.${field}`, why: err.message })
      }
    }
  }
  return connectorsOf({ store, people, accounts, toolChanged, ...ofMcp({ settings, clock }), fetch: network.fetch, documentsFetch, now: () => clock.now(), secretOf: (areaId, name) => secrets.read(areaId, name), others: { worker } })
}

/** What the new parts of MCP need in every place that calls a server (CNX-11, #2019). */
const ofMcp = ({ settings, clock }: Pick<ConnectorsBase, 'settings' | 'clock'>): Pick<ConnectorsParts, 'hasNewMcp' | 'sign'> => ({ hasNewMcp: (area) => hasFeature(settings, area, 'mcp'), sign: programSigner(settings.encryptionKeys, () => clock.now()) })

/**
 * The ways to systems that were made for one try: they have their own limits and access tokens. A person's own account is not used there, the
 * account of the area is one that this place gives (`accounts`), and a worker is none that anybody could make once more.
 */
export const connectorsInWorld = ({ settings, store, network, secrets, toolChanged, clock }: Pick<ConnectorsBase, 'settings' | 'store' | 'network' | 'secrets' | 'toolChanged' | 'clock'>, { urlOf, accounts }: WaysIntoWorld): Connectors =>
  connectorsOf({ store, toolChanged, ...ofMcp({ settings, clock }), fetch: network.fetch, now: () => clock.now(), secretOf: (areaId, name) => secrets.read(areaId, name), urlOf, accounts })
export type WaysIntoWorld = { urlOf: NonNullable<ConnectorsParts['urlOf']>; accounts: NonNullable<ConnectorsParts['accounts']> }
