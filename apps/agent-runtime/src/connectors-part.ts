/**
 * The business systems of an area in the program: what the settings say about them goes into the database, and the connectors read it there
 * at each call. What an area no longer names is taken out again.
 */
import { needsEventSecret } from '@nexgile/agent-connectors/all'
import { mirrorSecret, siteSecretName, sitesWithSignIn } from '@nexgile/agent-connectors/secrets'
import { z } from 'zod'
import { eachOf, machineNow } from '@nexgile/agent-runtime/clock'
import { SHAPES_BY_CHOICE } from '@nexgile/agent-spec/content'
import type { PackagesFrom } from '@nexgile/agent-spec/schema'
import { connectorsOf, type Connectors, type ConnectorsParts, needsNoSecret } from '@nexgile/agent-runtime/connectors'
import { A2aSettingsSchema } from '@nexgile/agent-runtime/connectors/a2a'
import { AppEvents, type AppEventsDeps, appSettingsSchema } from '@nexgile/agent-runtime/connectors/app'
import { CompanyIndexSchema } from '@nexgile/agent-runtime/connectors/company-index'
import { FactGraphSchema } from '@nexgile/agent-runtime/connectors/fact-graph'
import { DocumentSystemSchema } from '@nexgile/agent-runtime/connectors/document-systems'
import { GitSettingsSchema } from '@nexgile/agent-runtime/connectors/git'
import { HttpSettingsSchema } from '@nexgile/agent-runtime/connectors/http'
import { AreaAccess, type ConsentDeps, DayCalls, DayLimits, type ReadyConnections } from '@nexgile/agent-runtime/connectors/area'
import { McpSettingsSchema, programSigner } from '@nexgile/agent-runtime/connectors/mcp'
import { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import { ServiceNowSettingsSchema } from '@nexgile/agent-runtime/connectors/servicenow'
import { SharePointSettingsSchema } from '@nexgile/agent-runtime/connectors/sharepoint'
import { type Mirror, type WebBrowser, WebSettingsSchema } from '@nexgile/agent-runtime/connectors/web'
import { SftpSettingsSchema } from '@nexgile/agent-runtime/connectors/sftp'
import { isApp, SqlSettingsSchema } from '@nexgile/agent-runtime/connectors/sql'
import type { Clock, JsonObject, ToolConnector } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader, type OpensOldFiles } from '@nexgile/agent-runtime/documents'
import type { Network, OpenNetwork } from '@nexgile/agent-runtime/http'
import { connectionsIn, partsToGive } from '@nexgile/agent-runtime/models'
import type { PostgresQuestions } from '@nexgile/agent-runtime/people'
import { type CallTrouble, whyNoCall } from '@nexgile/agent-runtime/schedules'
import { AreaSecrets, type AreaSecretsDeps, connectionOfModelKey, EVENT_SECRET, eventSecretName, isMemoryServiceKey, keyServices, localSecrets, namedOfRow, nextOfRow, referenceOf, rowOfNamed, SECRET_PLACES, secretPlace, type SecretSettings, SecretUnreadable, type SecretPlace } from '@nexgile/agent-runtime/secrets'
import { deleteConnection, deleteSecret, getSecretRow, holdSettings, listConnectionRows, listConnections, listSecrets, putConnection, putSecret, type AreaTx, type SetConnection, type SetConnections, type SetPlace, type Store } from '@nexgile/agent-runtime/store'
import { WORKER_SECRET, workerSecretName, WorkerSettingsSchema } from '@nexgile/agent-runtime/workers'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { type ConnectionEvents, connectionEventsSchema } from './event-secrets.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Environment } from './models-part.ts'
import { callsAt } from './other-agents-part.ts'
import { AREAS_AT_ONCE } from './parts.ts'
import type { Settings } from './settings.ts'

/** The name that a package has in its `connections.yaml`. */
export const CONNECTION_NAME = /^[a-z][a-z0-9-]{0,62}$/
const LONGEST_NAME = 63
const secret = secretPlace.optional()

const forTests = z.literal(true, { error: 'has to be true, and only for a system that is there for tests' })
/** Where the systems for one test are made, and which of them this connection leads to (docs/agents/tests.md). Of a worker: which one its functions work with. */
const worlds = z.strictObject({
  worlds: z.url({ protocol: /^https?$/, error: 'is not the address at which such systems are made: http://127.0.0.1:4151/_dev/worlds' }).refine((value) => !/[?#]/.test(value) && (URL.parse(value)?.username ?? '') === '', 'has no "?", no "#" and no login in it'),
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
    z.string().regex(CONNECTION_NAME),
    z
      .discriminatedUnion(
        'kind',
        [
          // an agent of another platform (docs/agents/other-agents.md)
          z.strictObject({ kind: z.literal('a2a'), settings: A2aSettingsSchema, secret, test: testOrWorlds }),
          // a system of the catalogue: its addresses and requests stand there (docs/agents/ready-connections.md)
          z.strictObject({ kind: z.literal('app'), settings: appSettingsSchema(), secret, events: connectionEventsSchema.optional(), test: testOrWorlds }),
          // an account with which the sources of knowledge bases read (docs/agents/document-systems.md). A test of a package brings its own documents
          z.strictObject({ kind: z.literal('document_system'), settings: DocumentSystemSchema, secret, test: z.undefined({ error: 'is nothing for a document system: a test of a package says itself what stands in a knowledge base' }).optional() }),
          // the repositories in which agents work (docs/agents/repositories.md). A test of a package brings its own ones
          z.strictObject({ kind: z.literal('git'), settings: GitSettingsSchema, secret, test }),
          // a Neo4j in which the facts of a knowledge base lie, or that is asked together with them (docs/agents/knowledge-facts.md)
          z.strictObject({ kind: z.literal('graph'), settings: FactGraphSchema, secret, test: z.undefined({ error: 'is nothing for a graph: a test of a package says itself what stands in a knowledge base' }).optional() }),
          z.strictObject({ kind: z.literal('http'), settings: HttpSettingsSchema, secret, test: testOrWorlds }),
          // where the parts of a knowledge base are searched (docs/agents/company-index.md). A test of a package brings its own documents, so `test` is for
          // whoever checks the connection alone: such a check makes an index of its own there (docs/agents/check-a-connection.md)
          z.strictObject({ kind: z.literal('index'), settings: CompanyIndexSchema, secret, test }),
          z.strictObject({ kind: z.literal('mcp'), settings: McpSettingsSchema, secret, test: testOrWorlds }),
          z.strictObject({ kind: z.literal('servicenow'), settings: ServiceNowSettingsSchema, secret, test: testOrWorlds }),
          // files over SSH, behind the switch "files" (docs/agents/file-places.md#sftp)
          z.strictObject({ kind: z.literal('sftp'), settings: SftpSettingsSchema, secret, test }),
          z.strictObject({ kind: z.literal('sharepoint'), settings: SharePointSettingsSchema, secret, test }),
          z.strictObject({ kind: z.literal('sql'), settings: SqlSettingsSchema, secret, test }),
          // the sites that may be opened, and who searches them (docs/agents/web.md)
          z.strictObject({ kind: z.literal('web'), settings: WebSettingsSchema, secret, /** The password of each site of `sign_ins`. */ secrets: z.record(z.string(), secretPlace).optional(), test }),
          // a program of the customer: it comes to the Runtime with an access key, and gets for each function the secrets that stand here
          z.strictObject({ kind: z.literal('worker'), settings: WorkerSettingsSchema.prefault({}), secrets: z.record(z.string().regex(WORKER_SECRET), secretPlace).default({}), test: testOrWorlds }),
        ],
        { error: 'is not a kind of connection that this version knows: a2a, app, document_system, graph, git, http, index, mcp, servicenow, sftp, sharepoint, sql, web or worker' },
      )
      .superRefine((connection, ctx) => {
        if (connection.kind === 'worker') return checkWorker(connection, ctx)
        const { settings, secret: place } = connection
        if (connection.kind === 'web') checkSignIns(connection, ctx)
        const signsIn = connection.kind === 'graph' || !((connection.kind === 'web' || 'sign_in' in settings || 'system' in settings) && needsNoSecret(connection.settings))
        if (signsIn && place === undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: `is missing: ${SECRET_PLACES}` })
        if (!signsIn && place !== undefined) ctx.addIssue({ code: 'custom', path: ['secret'], message: connection.kind === 'web' ? 'is never sent: it is the key of a search, and "search" is not in "settings"' : `is never sent, because "sign_in" ${'sign_in' in settings && settings.sign_in === 'none' ? 'is none' : 'needs none'}` })
        if (connection.kind === 'app' && connection.settings.made_up !== undefined && connection.test === undefined) ctx.addIssue({ code: 'custom', path: ['settings', 'made_up'], message: 'leads to a made-up copy of the system. Write "test: true" beside "settings", so that nobody takes it for the real one' })
        if (connection.kind === 'app' && connection.events?.places?.[0] === 'stored' && !needsEventSecret(connection.settings)) ctx.addIssue({ code: 'custom', path: ['events', 'secret'], message: 'is given by nobody: the system signs its events with the secret of the program that signs in' })
        if (isAsBot(connection) && typeof connection.test === 'object') ctx.addIssue({ code: 'custom', path: ['settings', 'sign_in'], message: 'is the bot with which people talk, and it never goes to a system that is made for a test. Sign in with a key that is there for tests' })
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
    const bases = { index: new Map<string, string>(), graph: new Map<string, string>() }
    for (const [name, connection] of Object.entries(all)) {
      if (connection?.kind === 'index' || connection?.kind === 'graph') {
        const { base } = connection.settings
        const others = bases[connection.kind]
        const other = others.get(base)
        if (other !== undefined) ctx.addIssue({ code: 'custom', path: [name, 'settings', 'base'], message: `is the knowledge base "${base}", which has its ${connection.kind} at the connection "${other}" already` })
        others.set(base, name)
      }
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
      if (connection.kind === 'app') {
        const place = connection.events?.places[0] ?? (needsEventSecret(settings as JsonObject) ? 'stored' : null)
        return { ...own, secret: connection.secret ?? null, ...(connection.events && { events: connection.events }), ...(place && { moreSecrets: [{ name: eventSecretName(name), field: EVENT_SECRET, place }] }) }
      }
      if (connection.kind === 'web' && connection.secrets) return { ...own, secret: connection.secret ?? null, moreSecrets: Object.entries(connection.secrets).map(([site, place]) => ({ name: siteSecretName(name, site), field: site, place })) }
      if (connection.kind !== 'worker') return { ...own, secret: connection.secret ?? null }
      return { ...own, secret: null, moreSecrets: Object.entries(connection.secrets).map(([secret, place]) => ({ name: workerSecretName(name, secret), field: secret, place })) }
    }),
  )

/** Whether a ready connection signs in as the bot of a channel of the area. */
export const isAsBot = ({ kind, settings }: { kind: string; settings: object }): boolean => kind === 'app' && 'sign_in' in settings && settings.sign_in === 'channel'

/** The databases that a connection could read before there was a switch. */
const BEFORE_THE_SWITCH = ['postgresql', 'sqlserver']

/** What the connections of an area need and its `features` do not have. */
export function checkSwitches({ connections, features }: { connections: readonly ConnectionSettings[]; features: readonly AreaFeature[] }, ctx: z.RefinementCtx): void {
  // after a mistake in one of the two it is not in its form yet, and that mistake is said first
  if (!Array.isArray(connections) || !Array.isArray(features)) return
  for (const { name, kind, settings } of connections) {
    if (kind === 'a2a' && !features.includes('a2a')) ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is an agent of another platform, and those are off in this area. Write "features: [a2a]" beside "connections" to switch them on', input: undefined })
    if (kind === 'web' && !features.includes('web')) ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is the web, which is off in this area. Write "features: [web]" beside "connections" to switch it on', input: undefined })
    if (kind === 'web' && settings.sign_ins !== undefined && !features.includes('computers')) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'sign_ins'], message: 'is for agents with a computer of their own, which are off in this area. Write "features: [computers]" beside "connections" to switch them on', input: undefined })
    const ofBench = kind === 'web' && !features.includes('workbench') ? (['programs', 'packages'] as const).find((field) => settings[field] !== undefined) : undefined
    if (ofBench) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', ofBench], message: 'is for agents with a workbench, which are off in this area. Write "features: [workbench]" beside "connections" to switch them on', input: undefined })
    if (kind === 'index' && !(features.includes('knowledge') && features.includes('outside_index'))) ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is an index outside of the Runtime for a knowledge base, which is off in this area. Write "features: [knowledge, outside_index]" beside "connections" to switch it on', input: undefined })
    if (kind === 'graph' && !(features.includes('knowledge') && features.includes('knowledge_facts'))) ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is a graph for the facts of a knowledge base, which are off in this area. Write "features: [knowledge, knowledge_facts]" beside "connections" to switch them on', input: undefined })
    if (kind === 'document_system' && !features.includes('knowledge')) ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is a document system from which a knowledge base reads, and those are off in this area. Write "features: [knowledge]" beside "connections" to switch them on', input: undefined })
    const place = kind === 'mcp' && !features.includes('mcp') ? newInMcp(settings) : null
    if (place) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', ...place], message: 'is a new part of MCP servers, which is off in this area. Write "features: [mcp]" beside "connections" to switch it on', input: undefined })
    const files = features.includes('files') ? null : kind === 'sftp' ? 'kind' : kind === 'sharepoint' && settings.files !== undefined ? 'files' : null
    if (files) ctx.addIssue({ code: 'custom', path: ['connections', name, ...(files === 'kind' ? ['kind'] : ['settings', 'files'])], message: `is about files${files === 'kind' ? ' on a server' : ' in SharePoint'}, and those are off in this area. Write "features: [files]" beside "connections" to switch them on`, input: undefined })
    const chosen = features.includes('organization_rules') || !Array.isArray(settings.hide) ? -1 : settings.hide.findIndex((one: unknown) => (SHAPES_BY_CHOICE as readonly unknown[]).includes(one))
    if (chosen !== -1) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'hide', String(chosen)], message: 'is found by a part that is off in this area. Write "features: [organization_rules]" beside "connections" to switch it on', input: undefined })
    if (kind === 'sql' && isApp(String(settings.system)) && !(features.includes('connections') && features.includes('app_sources'))) {
      ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'system'], message: 'is a business system that is asked like a database, and those are off in this area. Write "features: [connections, app_sources]" beside "connections" to switch them on', input: undefined })
      continue
    }
    if (features.includes('connections')) continue
    if (kind === 'git') ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is a server of Git repositories, and those are off in this area. Write "features: [connections]" beside "connections" to switch them on', input: undefined })
    if (kind === 'app') ctx.addIssue({ code: 'custom', path: ['connections', name, 'kind'], message: 'is a ready connection, and those are off in this area. Write "features: [connections]" beside "connections" to switch them on', input: undefined })
    const newWay = kind === 'http' ? newInHttp(settings) : null
    if (newWay) ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', ...newWay], message: 'is a new part of connections over HTTP, which is off in this area. Write "features: [connections]" beside "connections" to switch it on', input: undefined })
    if (kind !== 'sql') continue
    if (BEFORE_THE_SWITCH.includes(settings.system as string)) {
      if (settings.system === 'sqlserver' && settings.sign_in !== undefined && settings.sign_in !== 'password') ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'sign_in'], message: 'is a new way to sign in, which is off in this area. Write "features: [connections]" beside "connections" to switch it on', input: undefined })
      continue
    }
    ctx.addIssue({ code: 'custom', path: ['connections', name, 'settings', 'system'], message: 'is one of the new databases, which are off in this area. Write "features: [connections]" beside "connections" to switch them on', input: undefined })
  }
}

/** Where the settings of a system over HTTP say something that a Runtime without the switch does not do, or null (docs/agents/sign-ins.md). */
function newInHttp(settings: JsonObject): string[] | null {
  const field = ['client_certificate', 'ca', 'number_header'].find((name) => settings[name] !== undefined)
  if (field !== undefined) return [field]
  const signIn = settings.sign_in
  if (signIn === 'key_as_user') return ['sign_in']
  if (typeof signIn !== 'object' || signIn === null || Array.isArray(signIn)) return null
  const way = ['signed_token', 'aws', 'signed_body', 'soap_header'].find((name) => name in signIn)
  if (way !== undefined) return ['sign_in', way]
  const oauth = signIn.oauth as JsonObject | undefined
  if (oauth?.signed !== undefined) return ['sign_in', 'oauth', 'signed']
  return oauth?.client_in === 'certificate' ? ['sign_in', 'oauth', 'client_in'] : null
}

/** Where the settings of an MCP server say something that a Runtime without the switch does not do, or null. */
function newInMcp({ sign_in: signIn, pass_on, allow, number_header }: JsonObject): string[] | null {
  if (pass_on !== undefined) return ['pass_on']
  if (number_header !== undefined) return ['number_header']
  if (allow !== undefined) return ['allow']
  if (typeof signIn !== 'object' || signIn === null || Array.isArray(signIn)) return null
  if ('oauth' in signIn) return ['sign_in', 'oauth']
  const person = signIn.person as JsonObject | undefined
  const field = person && ['issuer', 'resource', 'tells_issuer'].find((name) => name in person)
  if (field !== undefined) return ['sign_in', 'person', field]
  return person && ['none', 'signed'].includes(String(person.client_in)) ? ['sign_in', 'person', 'client_in'] : null
}

/** Each account has its password beside the settings, and there is no other one. */
function checkSignIns({ settings, secrets = {} }: { settings: { sign_ins?: Record<string, unknown>; packages?: Record<string, unknown> }; secrets?: Record<string, unknown> }, ctx: z.RefinementCtx): void {
  const sites = sitesWithSignIn(settings)
  for (const site of sites) if (!Object.hasOwn(secrets, site)) ctx.addIssue({ code: 'custom', path: ['secrets', site], message: `is missing: the password with which ${site.startsWith(mirrorSecret('')) ? 'the Runtime asks for packages' : 'an agent signs in'} there. ${SECRET_PLACES}` })
  for (const site of Object.keys(secrets)) if (!sites.includes(site)) ctx.addIssue({ code: 'custom', path: ['secrets', site], message: site.startsWith(mirrorSecret('')) ? 'goes to nobody: say in "login" of these packages with which account the Runtime asks there' : 'goes to nobody: say in "settings.sign_ins" with which account an agent signs in there' })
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
  kind: 'a2a' | 'app' | 'document_system' | 'git' | 'graph' | 'http' | 'index' | 'mcp' | 'servicenow' | 'sftp' | 'sharepoint' | 'sql' | 'web' | 'worker'
  settings: JsonObject
  /** A draft that somebody tries may reach it as it is: the settings say `test: true`, or the program is one for development. */
  forTests: boolean
  secret: SecretPlace | null
  /** True: the system, or the worker, is there for tests. Else where a system is made for each test and each try. Without it, no test of a package calls it. */
  test?: true | TestWorlds
  /** Of a ready connection: the secrets with which its system signs its events, when they have one of their own. */
  events?: ConnectionEvents
  /**
   * Those beside its own one, by the names that they have in the database. Of a worker: what its functions get, with `field` as they know it. Of a
   * ready connection: the one with which its system signs events, when it has one of its own (`field` is `events`). Of the web: the password of each
   * site on which an agent signs in (`field` is the site).
   */
  moreSecrets?: Array<{ name: string; field: string; place: SecretPlace }>
}

/** The names that the secrets of a connection have in the database: its own one is called like it. */
export const secretNames = ({ name, secret, moreSecrets = [] }: Pick<ConnectionSettings, 'name' | 'secret' | 'moreSecrets'>): string[] => [...(secret ? [name] : []), ...moreSecrets.map((one) => one.name)]

/** Whoever changed a row in another way keeps it: only what came from the settings file goes with it. */
export const OF_THE_FILE = 'settings'

export const setConnection = ({ name, kind, settings, forTests, secret }: Pick<ConnectionSettings, 'name' | 'kind' | 'settings' | 'forTests' | 'secret'>): SetConnection => ({ kind, settings, forTests, secret: secret && name })

/** What an area has now, in the forms in which it is asked for. */
interface OfArea {
  all: readonly ConnectionSettings[]
  connections: ReadonlyMap<string, SetConnection>
  places: ReadonlyMap<string, SetPlace>
  passOn: readonly string[]
}

/**
 * The connections that hold now: those of the settings file, and those that administrators have saved on a page beside them (`connections.<name>`,
 * CNX-11). Every part of the program asks here at each call, so a saved one holds without a restart.
 */
export class ConnectionsNow {
  private saved: Pick<AreaSettingsNow, 'look' | 'numberOf' | 'of' | 'stored'> | null = null
  private readonly file: ReadonlyMap<string, Readonly<Record<string, ConnectionSettings>>>
  private readonly named: ReadonlyMap<string, SecretSettings>
  private readonly forms = new WeakMap<object, OfArea>()

  constructor(private readonly settings: Pick<Settings, 'areas' | 'folder' | 'models'>) {
    this.file = new Map(settings.areas.map(({ id, connections }) => [id, Object.fromEntries(connections.map((one) => [one.name, one]))]))
    this.named = new Map(settings.areas.map(({ id, secrets }) => [id, secrets]))
  }

  /** The database is open before the settings in it can be read. Until then only the file counts. */
  andSaved(saved: NonNullable<ConnectionsNow['saved']>): void {
    this.saved = saved
  }

  of(areaId: string): OfArea {
    const all = this.saved?.of(areaId, 'connections') ?? this.file.get(areaId) ?? NONE
    const known = this.forms.get(all)
    if (known) return known
    const forms = this.inForms(Object.values(all))
    this.forms.set(all, forms)
    return forms
  }

  /** Whether an administrator of the area gives the key of this connection to models. */
  givesModelKey(areaId: string, connection: string): boolean {
    const all = this.saved?.of(areaId, 'modelConnections') ?? connectionsIn(this.settings.models, areaId)
    return Object.hasOwn(all, connection) && partsToGive(all[connection]!).length > 0
  }

  /** What the area says of its secrets with a name of their own, by their names. */
  secretsOf = (areaId: string): SecretSettings => this.saved?.of(areaId, 'secrets') ?? this.named.get(areaId) ?? {}
  /** Where a named secret lies. Null: the area has none with this name. */
  placeOfSecret(areaId: string, secret: string): SetPlace | null {
    const all = this.secretsOf(areaId)
    return Object.hasOwn(all, secret) ? placeOf(all[secret]!.place, this.settings.folder) : null
  }

  /** The number of the newest change that is known here. */
  numberOf = (areaId: string): number => this.saved?.numberOf(areaId) ?? 0
  look = async (): Promise<void> => this.saved?.look()
  /** Who has saved it. Null: it stands in the file. */
  savedBy(areaId: string, name: string): string | null {
    const change = this.saved?.stored(areaId).get(`connections.${name}`)
    return change && change.not === null && change.row.value !== null ? (change.row.approvedBy ?? change.row.by) : null
  }

  /** What the settings file says of this name, also when a page has taken it over. Null: nothing. */
  ofFile(areaId: string, name: string): ConnectionSettings | null {
    const all = this.file.get(areaId) ?? NONE
    return Object.hasOwn(all, name) ? all[name]! : null
  }

  private inForms(all: readonly ConnectionSettings[]): OfArea {
    const { folder } = this.settings
    return {
      all,
      connections: new Map(all.map((one) => [one.name, setConnection(one)])),
      places: new Map(all.flatMap(({ name, secret, moreSecrets = [] }) => [
        ...(secret ? [[name, placeOf(secret, folder)] as const] : []),
        ...moreSecrets.map((one) => [one.name, placeOf(one.place, folder)] as const),
      ])),
      passOn: [...new Set(all.flatMap(({ kind, settings }) => (kind === 'mcp' ? ((settings.pass_on as string[] | undefined) ?? []) : [])).map((name) => name.toLowerCase()))],
    }
  }
}
const NONE: Readonly<Record<string, ConnectionSettings>> = {}
const placeOf = (place: SecretPlace, folder: string): SetPlace => (place === 'stored' ? { source: place } : referenceOf(place, folder))

/** The headers that the MCP servers of an area get from the start of a run: `pass_on` of their settings. */
export const headersPassedOn = (now: ConnectionsNow) => (areaId: string): readonly string[] => now.of(areaId).passOn

/** Why a schedule cannot call over a connection of the area by itself now. Null: it can. */
export const whyNoCallIn = (now: ConnectionsNow) => (areaId: string, connection: string): CallTrouble | null => whyNoCall(now.of(areaId).all.find(({ name }) => name === connection))

/** With which account an agent signs in on a site, as the settings of the connection say, and its password from the vault of the area. Null: there is none. */
export const signInsOfSites = (now: ConnectionsNow, secrets: Pick<AreaSecrets, 'read'>) => async (areaId: string, connection: string, site: string): Promise<{ name: string; password: string } | null> => {
  const { settings } = now.of(areaId).all.find(({ name, kind }) => kind === 'web' && name === connection) ?? {}
  if (!settings || !sitesWithSignIn(settings).includes(site)) return null
  try {
    return { name: (settings.sign_ins as unknown as Record<string, { name: string }>)[site]!.name, password: await secrets.read(areaId, siteSecretName(connection, site)) }
  } catch (error) {
    if (error instanceof SecretUnreadable && error.code !== 'away') return null
    throw error
  }
}

/**
 * The password for the mirror from which the commands on a workbench get their packages. It goes only to the address that the settings of this program
 * name, whatever the database says of the connection.
 */
export const passwordsOfMirrors = (now: ConnectionsNow, secrets: Pick<AreaSecrets, 'read'>) => async (areaId: string, connection: string, { kind: from, address }: { kind: PackagesFrom; address: string }): Promise<string | null> => {
  const { settings } = now.of(areaId).all.find(({ name, kind }) => kind === 'web' && name === connection) ?? {}
  const mirror = (settings?.packages as Partial<Record<PackagesFrom, Mirror>> | undefined)?.[from]
  if (!settings || mirror?.address !== address || !sitesWithSignIn(settings).includes(mirrorSecret(from))) return null
  try {
    return await secrets.read(areaId, siteSecretName(connection, mirrorSecret(from)))
  } catch (error) {
    if (error instanceof SecretUnreadable && error.code !== 'away') return null
    throw error
  }
}

/**
 * What the program believes about its connections: what its own settings say, and not what the database says. Whoever may write into the
 * database could else lead a connection to another address, or name another place for a secret, and get what the Runtime signs in with. What a
 * page saved is a setting too: each row of those has a seal, and without it nobody believes it.
 */
export function setConnections(now: ConnectionsNow, log: Log): SetConnections {
  const told = new Set<string>()
  return {
    connection: (area, name) => now.of(area).connections.get(name) ?? null,
    secret: (area, name) => {
      // an administrator gives it on the page "Memory", and nothing else reads it
      if (isMemoryServiceKey(name)) return { source: 'stored' }
      const [named, next] = [namedOfRow(name), nextOfRow(name)]
      if (named !== null) return now.placeOfSecret(area, named)
      // the new value of one waits here, wherever the secret lies
      if (next !== null) return now.placeOfSecret(area, next) && { source: 'stored' }
      const connection = connectionOfModelKey(name)
      return connection === null ? (now.of(area).places.get(name) ?? null) : now.givesModelKey(area, connection) ? { source: 'stored' } : null
    },
    onOther({ area, what, name, changedAt }) {
      const key = JSON.stringify([area, what, name, changedAt])
      if (told.has(key)) return
      told.add(key)
      log.warn('connection_is_not_as_set', { area, what, name, changed_at: changedAt.toISOString() })
    },
    look: now.look,
  }
}

/** While others save connections, the program looks so often again before it writes what it knows. */
const MOST_LOOKS = 5

/** Brings the connections of every area to what the settings say. A row that says the same already stays as it is. */
export async function putConnections(now: ConnectionsNow, { areas, folder }: Pick<Settings, 'areas' | 'folder'>, store: Store, log: Log, at: Date): Promise<void> {
  await eachOf(areas, AREAS_AT_ONCE, async ({ id }) => {
    let gone: string[] | null = null
    for (let look = 1; gone === null; look++) {
      gone = await store.inArea(id, (tx) => putAll(tx, now, { area: id, folder, at, isLast: look === MOST_LOOKS }), 'connections.settings')
      if (gone === null) await now.look()
    }
    if (gone.length > 0) log.warn('connections_removed', { area: id, connections: gone.join(', ') })
  })
}

/** The names of those that are gone. Null: somebody has saved one that is not known here yet. */
async function putAll(tx: AreaTx, now: ConnectionsNow, { area, folder, at, isLast }: { area: string; folder: string; at: Date; isLast: boolean }): Promise<string[] | null> {
  // whoever saves one waits until this is done
  const place = await holdSettings(tx)
  if (place && place.next - 1 !== now.numberOf(area) && !isLast) return null
  const connections = now.of(area).all
  const known = await listConnectionRows(tx)
  const rows = await listSecrets(tx)
  for (const { name, kind, settings, forTests, secret: where, moreSecrets = [] } of connections) {
    const by = now.savedBy(area, name) ?? OF_THE_FILE
    for (const one of moreSecrets) {
      if (one.place !== 'stored') await keepPlace(tx, one.name, one.place, folder, at)
      // an administrator gives it, and until then the place of before holds no more
      else if (rows.some((row) => row.name === one.name && row.changedBy === OF_THE_FILE)) await deleteSecret(tx, one.name)
    }
    const row = known.find((one) => one.name === name)
    const wanted = setConnection({ name, kind, settings, forTests, secret: where })
    if (where && where !== 'stored') await keepPlace(tx, name, where, folder, at)
    else if (row?.secret === name && rows.some((one) => one.name === name && one.changedBy === OF_THE_FILE)) {
      // what an administrator gives comes later, and until then the place of before holds no more
      await putConnection(tx, { name, ...wanted, secret: null, by, at })
      await deleteSecret(tx, name)
      row.secret = null
    }
    const isSame = row && (row.changedBy === OF_THE_FILE) === (by === OF_THE_FILE) && Bun.deepEquals({ kind: row.kind, settings: row.settings, forTests: row.forTests, secret: row.secret }, wanted, true)
    if (!isSame) await putConnection(tx, { name, ...wanted, by, at })
  }
  const named = Object.keys(now.secretsOf(area)).map((name) => ({ row: rowOfNamed(name), place: now.secretsOf(area)[name]!.place }))
  for (const { row, place } of named) {
    if (place !== 'stored') await keepPlace(tx, row, place, folder, at)
    // an administrator gives it, and until then the place of before holds no more
    else if (rows.some((one) => one.name === row && one.source !== 'stored')) await deleteSecret(tx, row)
  }
  const old = known.filter(({ name, changedBy }) => changedBy === OF_THE_FILE && !connections.some((one) => one.name === name))
  for (const { name } of old) await deleteConnection(tx, name)
  const used = new Set([...connections.flatMap(secretNames), ...named.map(({ row }) => row)])
  for (const { name, source, changedBy } of await listSecrets(tx)) if ((changedBy === OF_THE_FILE || (source !== 'stored' && namedOfRow(name) !== null)) && !used.has(name)) await deleteSecret(tx, name)
  return old.map(({ name }) => name)
}

/** Only where it is. The value never comes into the database. */
export async function keepPlace(tx: AreaTx, name: string, place: Exclude<SecretPlace, 'stored'>, folder: string, at: Date): Promise<void> {
  const wanted = referenceOf(place, folder)
  const row = await getSecretRow(tx, name)
  if (row?.source !== wanted.source || row.reference !== wanted.reference) await putSecret(tx, { name, ...wanted, by: OF_THE_FILE, at })
}

interface Base {
  settings: Settings
  store: Store
  network: Network
  env: Environment
  clock: Clock
  log: Log
}

/** The key services that the settings name. */
export const servicesOf = ({ settings, network, env, clock }: Pick<Base, 'settings' | 'network' | 'env' | 'clock'>): ReturnType<typeof keyServices> =>
  keyServices(settings.secrets, { fetch: network.fetch, own: localSecrets(env, settings.folder), now: () => machineNow(clock), env })

export function createSecrets({ settings, store, network, env, clock, log, isKey }: Base & Pick<AreaSecretsDeps, 'isKey'>): AreaSecrets {
  return new AreaSecrets({ store, clock, keys: settings.encryptionKeys, env, services: servicesOf({ settings, network, env, clock }), log, ...(isKey && { isKey }) })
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
    secretOf: (areaId, name) => secrets.toTry(areaId, name),
    fetch: network.fetch,
    clock,
    sign: programSigner(settings.encryptionKeys, () => clock.now()),
    redirectUri: `${page}/callback`,
  }
}

/** The accounts of the areas themselves. */
export const createAreaAccess = (base: Parameters<typeof consentIn>[0]): AreaAccess => new AreaAccess(consentIn(base))

/** What the systems of the catalogue tell by themselves. */
export const createAppEvents = ({ store, network, secrets, eventSecretsOf, readyConnections, clock, look }: Pick<Base, 'store' | 'network' | 'clock'> & Pick<ConnectionsNow, 'look'> & { secrets: AreaSecrets; readyConnections: Pick<ReadyConnections, 'accountOf'> } & Pick<AppEventsDeps, 'eventSecretsOf'>): AppEvents =>
  new AppEvents({
    async connectionsIn(areaId) {
      // another copy of the program may have changed a moment ago where the secret of the events lies, and a sender may tell something only once
      await look().catch(() => {})
      return (await store.inArea(areaId, (tx) => listConnections(tx), 'app_events.connections')).filter(({ kind }) => kind === 'app')
    },
    secretOf: (areaId, name) => secrets.toTry(areaId, name),
    eventSecretsOf,
    accountOf: (areaId, connection) => readyConnections.accountOf(areaId, connection, AbortSignal.timeout(ACCOUNT_MS)),
    fetch: network.fetch,
    now: () => clock.now(),
  })
/** The system that sent an event waits for the answer. */
const ACCOUNT_MS = 5_000

export function createPersonAccess({ questions, ...base }: Parameters<typeof consentIn>[0] & { questions: PostgresQuestions }): PersonAccess {
  const { origin, path } = base.settings.address
  return new PersonAccess({ ...consentIn(base), questions, linkTo: (area, connection) => `${origin}${path}${CONNECT_PATH}?${new URLSearchParams({ area, connection })}` })
}

export type ConnectorsBase = { now: ConnectionsNow; office: OpensOldFiles | null } & Pick<Base, 'settings' | 'store' | 'log'> & { network: Pick<OpenNetwork, 'fetch' | 'mayCall' | 'proxyOf'>; secrets: AreaSecrets; worker: ToolConnector } & Pick<ConnectorsParts, 'people' | 'accounts' | 'basesOf' | 'toolChanged' | 'documentsFetch' | 'web' | 'git' | 'insteadOf' | 'testIndex' | 'testGraph' | 'botOf' | 'testDocuments' | 'documentSession' | 'eventsOf'> & { clock: Pick<Clock, 'now'> }

/** One for the whole program: the limits of a system and its access tokens hold for all runs together. */
export async function createConnectors({ now, botOf, settings, store, network, secrets, worker, people, accounts, basesOf, testIndex, testGraph, testDocuments, documentSession, eventsOf, log, toolChanged, documentsFetch, web, git, insteadOf, clock, office }: ConnectorsBase): Promise<Connectors> {
  // like the key of a model, a secret that is not there stops one connection and not the program. A key service is not asked: it may be slow
  for (const { id } of settings.areas) {
    const all = now.of(id).all.flatMap(({ name, secret: place, moreSecrets = [] }) => [{ row: name, place, field: `${name}.secret` }, ...moreSecrets.map((one) => ({ row: one.name, place: one.place, field: `${name}.secrets.${one.field}` }))])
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
  const limits = new DayLimits({ store, clock })
  const days = new DayCalls({ store, clock, log })
  // the answer of the system counts, also when nobody can write down what it says about the day
  const told = (area: string, connection: string, work: Promise<void>) => work.catch((err: unknown) => log.warn('day_limit_not_told', { area, connection, ...errorWords(err) }))
  const dayLimits: ConnectorsParts['dayLimits'] = { usedUp: (area, connection, system) => told(area, connection, limits.usedUp(area, connection, system)), works: (area, connection) => told(area, connection, limits.works(area, connection)) }
  const connectors = connectorsOf({ store, people, accounts, toolChanged, basesOf, days, dayLimits, ...byFeatures({ settings, clock }), ...ofAgents(settings), documents: createDocumentReader({ office }), fetch: network.fetch, mayCall: network.mayCall, documentsFetch, web: { ...webOf(network), ...web }, ...(git && { git }), ...(insteadOf && { insteadOf }), now: () => clock.now(), secretOf: (areaId, name) => secrets.toTry(areaId, name), ...(botOf && { botOf }), others: { worker }, testIndex, testGraph, testDocuments, documentSession, eventsOf })
  return {
    ...connectors,
    async close() {
      await connectors.close()
      await days.write()
    },
  }
}

/**
 * The same ways to the systems with other secrets: a new value of a named one is tried in every place that uses it, before a call does (TOL-1). Only tests go
 * this way, and nothing that they find out is told to anybody else.
 */
export const connectorsToTry = ({ settings, store, network, clock, office, documentsFetch, web, testIndex, testGraph, testDocuments }: Omit<ConnectorsBase, 'now' | 'worker' | 'secrets' | 'log'>, secrets: Pick<AreaSecrets, 'toTry'>): Connectors =>
  connectorsOf({ store, ...byFeatures({ settings, clock }), ...ofAgents(settings), documents: createDocumentReader({ office }), fetch: network.fetch, mayCall: network.mayCall, documentsFetch, web: { ...webOf(network), ...web }, now: () => clock.now(), secretOf: (areaId, name) => secrets.toTry(areaId, name), testIndex, testGraph, testDocuments })

/** What depends on the features of an area in every place that calls a system: the new parts of MCP (CNX-11, #2019), which files are read (FIL-3, #2024), the web (CNX-10, #2018), and systems that are no database (ACR-8, #2463). */
const byFeatures = ({ settings, clock }: Pick<ConnectorsBase, 'settings' | 'clock'>): Pick<ConnectorsParts, 'hasNewMcp' | 'mayAskApps' | 'mayReadWeb' | 'sign' | 'readsEveryKind'> => ({ mayReadWeb: (area) => hasFeature(settings, area, 'web'), mayAskApps: (area) => hasFeature(settings, area, 'app_sources'), readsEveryKind: (area) => hasFeature(settings, area, 'files'), hasNewMcp: (area) => hasFeature(settings, area, 'mcp'), sign: programSigner(settings.encryptionKeys, () => clock.now()) })

/** How this program reaches the pages of the web. */
const webOf = (network: Pick<OpenNetwork, 'proxyOf'>): NonNullable<ConnectorsParts['web']> => ({ reach: { isOpen: false, isOverProxy: (host) => network.proxyOf(host) !== null } })

/** Of agents of other platforms (OPN-3): from which areas they are asked, and where they call back. */
const ofAgents = (settings: Pick<Settings, 'areas' | 'address'>): Pick<ConnectorsParts, 'mayAskAgents' | 'callBackAt'> => ({ mayAskAgents: (area) => hasFeature(settings, area, 'a2a'), callBackAt: callsAt(settings) })

/**
 * The ways to systems that were made for one try: they have their own limits and access tokens. A person's own account is not used there, the
 * account of the area is one that this place gives (`accounts`), and a worker is none that anybody could make once more.
 */
export const connectorsInWorld = ({ settings, store, network, secrets, toolChanged, clock, office, browser }: Pick<ConnectorsBase, 'settings' | 'store' | 'network' | 'secrets' | 'toolChanged' | 'clock' | 'office'> & { browser: WebBrowser | null }, { urlOf, accounts }: WaysIntoWorld): Connectors =>
  connectorsOf({ store, toolChanged, ...byFeatures({ settings, clock }), ...ofAgents(settings), documents: createDocumentReader({ office }), fetch: network.fetch, mayCall: network.mayCall, web: { ...webOf(network), ...(browser && { browserFor: () => browser }) }, now: () => clock.now(), secretOf: (areaId, name) => secrets.toTry(areaId, name), urlOf, accounts })
export type WaysIntoWorld = { urlOf: NonNullable<ConnectorsParts['urlOf']>; accounts: NonNullable<ConnectorsParts['accounts']> }
