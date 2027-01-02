/**
 * The connectors to business systems, and which one belongs to a connection of an area. Only the gateway and the program may import from
 * this folder: nothing else calls a business system.
 */
import type { DoorNeeds } from '@nexgile/agent-connectors/proof'
import type { SystemSession } from '@nexgile/document-systems/session'
import { skillKey } from '@nexgile/agent-spec/a2a'
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import type { ConnectionTest, GitRepositories, LinkedSystems, TestAsked, ToolConnector } from '../contracts/index.ts'
import type { DocumentReader } from '../documents/index.ts'
import type { MayCall } from '../http/index.ts'
import type { SecretsToTry } from '../secrets/index.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { type A2aConnector, type A2aConnectorOptions, type A2aSettings, createA2aConnector, notAllowed as skillNotAllowed, skillsSeen, StoredTalks, type TalkBook } from './a2a/index.ts'
import { confirmedToolDigests, getArea, getPersonInArea, type ConnectionRow, type Store } from '../store/index.ts'
import type { DayBook } from './http/day.ts'
import { type ComingFile, createFileFetcher, createHttpConnector, type FetchedFile, headersOfSite, type HeadersOfSite, type HttpConnector, isBelow, storedPaces } from './http/index.ts'
import { type AppConnector, type AppConnectorOptions, asksNobodyIn, createAppConnector, type DayLimitsHeard, timed } from './app/index.ts'
import type { AreaAccess } from './area/index.ts'
import type { PersonAccess } from './person/index.ts'
import { CallFailure } from './failure.ts'
import { createGitConnector, createGitRepositories, type GitConnectorOptions, type GivenInTests, type GitSettings, USUALLY_NOT_IN_CODE } from './git/index.ts'
import { createLinkedSystems, linkedSystemOf } from './linked/index.ts'
import { createMcpConnector, type McpConnector, type McpConnectorOptions, notAllowed } from './mcp/index.ts'
import { isKnowledgeAccount } from './knowledge/account.ts'
import { createServiceNowConnector } from './servicenow/index.ts'
import { createSftpConnector } from './sftp/index.ts'
import { createSharePointConnector } from './sharepoint/index.ts'
import { needsNoSecret } from './settings.ts'
import { areaSignInOf, digestOf, personSignInOf, settingsAt } from './sign-in.ts'
import { createSqlConnector, isApp, type SqlConnector } from './sql/index.ts'
import { rowNow, secretFor, together } from './together.ts'
import { createWebConnector, USUALLY_HIDDEN, type WebConnectorOptions, type WebSettings } from './web/index.ts'

/** `madeUp`: the bot of a test talks with a made-up copy at this address, and its key goes nowhere else. */
export interface BotOfChannel { key: string; madeUp?: string }

export interface ConnectorsParts {
  store: Store
  /** A secret of the area, for the one connector that needs it now, with the one before while that one goes on. Rejects when it cannot be read. */
  secretOf(areaId: string, name: string): Promise<SecretsToTry>
  /** The bot with which people talk in this channel of the area. Null: there is none, or nobody lets it answer. Without it, nothing signs in as one. */
  botOf?(areaId: string, channel: string): Promise<BotOfChannel | null>
  /** The access of a person with their own account. Without it, nothing is done for a person. */
  people?: Pick<PersonAccess, 'tokenOf'>
  /** The accounts of the area to which an administrator agreed. Without it, nothing signs in with one. */
  accounts?: Pick<AreaAccess, 'accessOf'>
  /** A call has met another tool than the approved one: `ToolWatch.sawAtCall`. */
  toolChanged?: McpConnectorOptions['changed']
  /** Whether agents of other platforms may be asked from this area (OPN-3). Without it, from none. */
  mayAskAgents?(areaId: string): boolean
  /** Where such an agent tells that a task has gone on. Null: nobody can reach this program from outside. */
  callBackAt?: A2aConnectorOptions['callBackAt']
  /** Whether the web may be read from this area (CNX-10). Without it, from none. */
  mayReadWeb?(areaId: string): boolean
  /** Whether a system that is no database may be asked like one from this area (ACR-8). Without it, from none. */
  mayAskApps?(areaId: string): boolean
  /** How the program reaches the internet. Without it, by the names that this machine knows and by the proxy of its environment. */
  web?: Pick<WebConnectorOptions, 'browserFor' | 'fetch' | 'lookUp' | 'pagesFor' | 'reach'>
  /** What workbenches have prepared for a push (TOL-5). Without it, nothing is pushed. `fetch`: in the tests of a package, the server that stands in the test. */
  git?: Pick<GitConnectorOptions, 'changes' | 'serverFor'> & GivenInTests
  /** Whether the new parts of MCP are on in this area: texts, prompts, and what a server asks back. */
  hasNewMcp?(areaId: string): boolean
  /** The area reads Excel, PowerPoint, emails and more in documents that it finds (FIL-3). */
  readsEveryKind?(areaId: string): boolean
  /** Who reads the documents that it finds. */
  documents?: DocumentReader
  /** Hears when a system of the catalogue takes no more calls today, and when it does again (CNX-8). */
  dayLimits?: DayLimitsHeard
  /** Counts the calls of a day, and holds back what the connection does not allow any more (#2215). */
  days?: DayBook
  /** `AppConnectorOptions.eventsOf` */
  eventsOf?: AppConnectorOptions['eventsOf']
  /** Tests a connection of the kind `index`: the lines to it belong to the search. */
  testIndex?(asked: TestAsked): Promise<ConnectionTest | null>
  /** Of a Neo4j in which facts of a knowledge base lie (KNW-4). */
  testGraph?(asked: TestAsked): Promise<ConnectionTest | null>
  /** The document systems from which knowledge bases read (KBS-8). No agent calls them either. */
  testDocuments?(asked: TestAsked): Promise<ConnectionTest | null>
  /** One of them, open with the account of a connection, for files that stay there. Without it, none of those is read. */
  documentSession?(areaId: string, connection: string, signal?: AbortSignal): Promise<SystemSession>
  /** With what the program shows at a sign-in service that its client is its own. */
  sign?: McpConnectorOptions['sign']
  /** When something was read. The actions of a run have the same time, so that it is known what was read before and after them. */
  now?: () => Date
  /** `Network.fetch` of the program. */
  fetch?: McpConnectorOptions['fetch']
  /** `OpenNetwork.mayCall` of the program, for databases and servers for files. */
  mayCall?: MayCall
  /** In the tests of a package, what answers in place of Microsoft: the documents stand in the test. */
  documentsFetch?: McpConnectorOptions['fetch']
  /** In the tests of a package, what stands in place of a connector: the files of a test lie in the test. */
  insteadOf?(areaId: string, connection: string, connector: ToolConnector): ToolConnector
  /** The knowledge bases of the area (`KNOWLEDGE`). They stand in no settings, so their names are those of `baseAccount`. Null: they are switched off there. */
  basesOf?(areaId: string): ToolConnector | null
  /** The connectors of the other kinds of connections, such as `worker`. */
  others?: Partial<Record<string, ToolConnector>>
  /** For systems that are made for one try: where each connection leads there. One without an address there does not exist: it may lead to a real system. */
  urlOf?(connection: string): string | null
}

/** What a check needs of the connector of the catalogue (RDY-3). */
export interface ConnectorOfCheck extends Pick<DoorNeeds, 'app' | 'own' | 'hears' | 'took'> {
  /** `digestOf` the connection for which somebody wanted the check. Leads it somewhere else by now, nothing goes there. */
  of: string
  /**
   * For what takes away again what the check has made: the settings may allow others to make something there, and nobody to delete it. It says what the next
   * call may go to, which is something of the check. Null: the settings hold.
   */
  takesAway: (() => Allowed) | null
}
/** For an action and a field of it, the values that it may have, as `only` in the settings of a connection says them. */
export type Allowed = Record<string, Record<string, string[]>>
/** What a call of a check hears when its connection is another one by now. */
export const CHANGED_SINCE = 'changed_since'

export interface Connectors {
  /** The connector for a connection of the area, or null when there is no such connection or nobody can speak with its kind. */
  of(areaId: string, connection: string): Promise<ToolConnector | null>
  /** For an administrator: what the account of a database may do. */
  inspectDatabase: SqlConnector['inspect']
  /**
   * For the page of a connection: whether it works, question by question. It changes nothing; of a database it asks for a change that has to be refused.
   * Null when there is no such connection, or nobody can speak with its kind.
   */
  test(asked: TestAsked): Promise<ConnectionTest | null>
  /** The same of a database with settings and a secret that nobody has saved yet. Nothing of them stays. */
  tryDatabase: SqlConnector['tryOut']
  /** The same of a ready connection, with what the system said about its account. */
  testAccount: AppConnector['tested']
  /** For the page of a ready connection: whose account it has, and which rights are missing. It changes nothing. */
  accountOf: AppConnector['account']
  /** For whoever builds an agent: which kinds of records a ready connection has, and the fields of one, as its account sees them. No record is read. */
  kindsOf: AppConnector['kinds']
  fieldsOf: AppConnector['fields']
  /** The same for what a company has set up there: its projects, the states of one. */
  choicesOf: AppConnector['choices']
  /** What has happened since a time, for a start of the kind `app`. It changes nothing. */
  happened: AppConnector['happened']
  /** For a check of a ready connection, whose calls the gateway makes (`gateway/of-check.ts`). */
  ofCheck(needs: ConnectorOfCheck): AppConnector
  /** For the watch: all tools that a server offers now, or the skills on the card of another agent. */
  lookAtTools: McpConnector['look']
  /** The agents of other platforms: for the page that adds one, and for the program that follows their tasks. */
  agents: A2aConnector
  /** For the page that adds an MCP server: what it offers, and one of its prompts. Nothing of it is saved. */
  surveyMcp: McpConnector['survey']
  mcpPrompt: McpConnector['prompt']
  /** For the watch: what a database says about the tables, columns and queries that entries rest on. */
  lookAtDatabase: SqlConnector['look']
  /** For the drafts and checks of the business map: what a database says about its tables. */
  catalogueOf: SqlConnector['catalogue']
  /** For the list of sources of the company (CMP-3): whether a database answers, and the names of its tables. */
  databaseAnswers: SqlConnector['answers']
  contentsOfDatabase: SqlConnector['contents']
  /** For the watch: what a service says about itself. */
  descriptionOf: HttpConnector['description']
  /**
   * A file by its address, which an event brought. `from`: the connections below whose address the area takes files from. Null: it lies below
   * none of them, and nothing was fetched.
   */
  fetchFile(file: { areaId: string; from: readonly string[]; address: string; signal?: AbortSignal }, take: (file: ComingFile) => Promise<void>): Promise<FetchedFile | null>
  /** Files that stay where they are, and of which only parts are read (STP-7). */
  linked: LinkedSystems
  /** What goes along when a knowledge base reads a website with this connection. Null: the area has no such one, or it signs in in a way that fits no site, or its secret is not there. Rejects while the place of the secret is away. */
  signInOfSite(areaId: string, connection: string): Promise<HeadersOfSite | null>
  /** For the workbenches: the way to the repositories of a Git server, for the service of the boxes. */
  repositories: GitRepositories
  /** Reads that run end first. */
  close(): Promise<void>
}

export { type CertificateEndsDeps, tellCertificateEnds } from './certificate-ends.ts'
export { type ShownCertificate, showsCertificate } from './certificates.ts'
export { certificateIn, lookAtSecret, mayGoOn, ownParts, partsOf, type SecretLook, secretText } from './secret-look.ts'
export { CallFailure, SETTINGS_AWAY } from './failure.ts'
export { whyNotAcross } from './across/index.ts'
export { hasLinkedFiles, linkedSystemOf } from './linked/index.ts'
export { needsNoSecret } from './settings.ts'
export { dayShareOf } from './day-share.ts'
export { connectionWithSecret, rowNow } from './together.ts'
export { areaSignInOf, calledTo, digestOf, type Lacking, personSignInOf, rightsLacking, settingsAt, systemWithFields } from './sign-in.ts'
export type { FormField } from './form-fields.ts'
export { agentForms, type ConnectionForm, type ConnectionForms, connectionForms, formsOfArea, titleOfDatabase, type WayToSignIn } from './forms.ts'
export { OWN_DOCUMENTS, shelvedDocuments } from './own-documents/index.ts'

/** The connection, its settings and its secret are read again for each call: a change works at once, without a restart. */
export function connectorsOf({ store, secretOf, botOf, people, accounts, toolChanged, mayAskAgents, mayReadWeb, mayAskApps, web: ofWeb, git: ofGit, callBackAt, hasNewMcp, sign, fetch, mayCall, documentsFetch = fetch, others = {}, insteadOf, basesOf, urlOf, readsEveryKind, documents, days, dayLimits, testIndex, testGraph, testDocuments, documentSession, eventsOf, now }: ConnectorsParts): Connectors {
  const rowOf = async (areaId: string, name: string): Promise<ConnectionRow | null> => {
    const url = urlOf?.(name)
    if (url === null) return null
    const row = await rowNow(store, areaId, name)
    // whatever asks it: with its part off, it is not there
    if (row?.kind === 'sql' && isApp(String(row.settings.system)) && !mayAskApps?.(areaId)) return null
    return row && url !== undefined ? { ...row, settings: settingsAt(row.settings, url) } : row
  }
  const secretsOf = (areaId: string, row: ConnectionRow, name: string) => secretFor(row, { secretOf, again: () => rowOf(areaId, row.name) }, areaId, name)
  const sql = createSqlConnector({
    days,
    connectionOf: together(async (areaId, name) => {
      const row = await rowOf(areaId, name)
      if (row?.kind !== 'sql') return null
      // the machine proves who it is, so nothing is stored
      if (row.secret === null) return needsNoSecret(row.settings) ? { settings: row.settings, password: '' } : null
      const { value, old } = await secretsOf(areaId, row, row.secret)
      return { settings: row.settings, password: value, old }
    }),
    addressOf: async (areaId, person) => (await store.inArea(areaId, (tx) => getPersonInArea(tx, person), 'connectors.person'))?.email ?? null,
    fetch,
    now,
    mayCall,
  })
  const connectionsOf = (kind: 'http' | 'mcp' | 'a2a' | 'servicenow' | 'sharepoint' | 'app' | 'git' | 'web', isRight: (row: ConnectionRow) => void = () => {}) => together(async (areaId: string, name: string, forPerson: string | null) => {
    const row = await rowOf(areaId, name)
    if (row?.kind !== kind) return null
    isRight(row)
    const { settings } = row
    if (personSignInOf(settings) || forPerson !== null) {
      // the account of the connection never stands in for a person. The connector refuses a call that mixes the two ways
      if (!personSignInOf(settings) || forPerson === null || !people) return { settings, secret: null }
      const secret = await people.tokenOf(areaId, name, forPerson)
      // the line needs the certificate of the connection, whoever the call is for
      const own = settings.client_certificate === true && row.secret !== null ? await secretsOf(areaId, row, row.secret) : null
      return { settings, secret, own: own?.value ?? null, old: own?.old ?? null, renew: () => people.tokenOf(areaId, name, forPerson, secret), tokenFor: (scope: string, refused: string | null) => people.tokenOf(areaId, name, forPerson, refused, scope) }
    }
    if (areaSignInOf(settings)) {
      if (!accounts) return { settings, secret: null }
      const { token, scope } = await accounts.accessOf(areaId, name)
      return { settings, secret: token, scope, renew: async () => (await accounts.accessOf(areaId, name, token)).token, tokenFor: async (other: string, refused: string | null) => (await accounts.accessOf(areaId, name, refused, other)).token }
    }
    if (settings.sign_in === 'channel') {
      const bot = await botOf?.(areaId, String(settings.app))
      if (!bot) throw new CallFailure('not_sent', 'no_secret', `The connection "${name}" signs in as the bot of the channel "${settings.app}", and this area has no such bot that may answer people.`)
      return { settings: bot.madeUp === undefined ? settings : { ...settings, made_up: bot.madeUp }, secret: bot.key }
    }
    if (row.secret === null) return { settings, secret: null }
    const { value, old } = await secretsOf(areaId, row, row.secret)
    return { settings, secret: value, old }
  })
  const httpOf = connectionsOf('http')
  const http = createHttpConnector({ connectionOf: httpOf, fetch, now, days })
  const fileFetcher = createFileFetcher({ connectionOf: httpOf, fetch, now, days })
  const servicenow = createServiceNowConnector({ connectionOf: connectionsOf('servicenow'), fetch, now, days })
  const sharepoint = createSharePointConnector({ connectionOf: connectionsOf('sharepoint'), fetch: documentsFetch, now, days, ...(readsEveryKind && { readsEveryKind }), ...(documents && { reader: documents }) })
  const git = createGitConnector({ connectionOf: connectionsOf('git'), fetch, now, days, ...ofGit })
  const connectionToWeb = connectionsOf('web')
  const web = createWebConnector({
    async connectionOf(areaId, name, forPerson) {
      const connection = mayReadWeb?.(areaId) ? await connectionToWeb(areaId, name, forPerson) : null
      // the search of a test takes any key, and gets none that opens something
      return connection && ofWeb?.pagesFor ? { ...connection, secret: 'a-key-for-tests' } : connection
    },
    fetch, now, days, dayLimits, ...ofWeb, ...(readsEveryKind && { readsEveryKind }), ...(documents && { reader: documents }),
  })
  const sftp = createSftpConnector({
    connectionOf: together(async (areaId, name) => {
      const row = await rowOf(areaId, name)
      if (row?.kind !== 'sftp') return null
      if (row.secret === null) return { settings: row.settings, secret: null }
      const { value, old } = await secretsOf(areaId, row, row.secret)
      return { settings: row.settings, secret: value, old }
    }),
    now,
    mayCall,
  })
  const mcp = createMcpConnector({
    connectionOf: connectionsOf('mcp'),
    confirmed: ({ areaId, connection, tool, digest }) => store.inArea(areaId, (tx) => confirmedToolDigests(tx, { connection, tool, pinnedDigest: digest }), 'connectors.confirmed_tools'),
    changed: toolChanged,
    isNew: hasNewMcp,
    sign,
    fetch,
    now,
  })
  const talks: TalkBook = new StoredTalks({ store, clock: { now: now ?? (() => new Date()) } })
  const agentOf = connectionsOf('a2a')
  const agents = createA2aConnector({
    talks,
    connectionOf: async (areaId, name, forPerson) => (mayAskAgents?.(areaId) ? agentOf(areaId, name, forPerson) : null),
    confirmed: ({ areaId, connection, tool, digest }) => store.inArea(areaId, (tx) => confirmedToolDigests(tx, { connection, tool: skillKey(tool), pinnedDigest: digest }), 'connectors.confirmed_skills'),
    changed: async ({ areaId, connection, skill, card }) => toolChanged?.({ areaId, connection, tool: skillKey(skill), seen: await skillsSeen(card.card) }),
    callBackAt,
    fetch,
    now,
    days,
  })
  // a check goes beside the other calls to the same system, and all of them together keep its limits
  const zoneOf = (areaId: string): Promise<string | null> => store.inArea(areaId, async (tx) => (await getArea(tx))?.timeZone ?? null, 'connectors.area_zone')
  const ofApps = { gates: new Map(), now, days, dayLimits, zoneOf, paces: storedPaces(store) }
  const app = createAppConnector({ ...ofApps, connectionOf: connectionsOf('app'), fetch, eventsOf })
  const ofCheck = ({ app: description, own, hears, took, of, takesAway }: ConnectorOfCheck): AppConnector => {
    const theSame = connectionsOf('app', (row) => {
      if (digestOf(row) !== of) throw new CallFailure('not_sent', CHANGED_SINCE, `Somebody has changed the connection "${row.name}" since the check began.`)
    })
    return createAppConnector({
      ...ofApps, hears, apps: { [description.id]: description }, fetch: timed(fetch ?? globalThis.fetch, now ?? (() => new Date()), took),
      async connectionOf(areaId, name, forPerson) {
        const connection = await theSame(areaId, name, forPerson)
        if (!connection) return null
        const { settings } = connection
        if (takesAway) return { ...connection, settings: { ...settings, actions: Object.keys(description.actions), only: takesAway() } }
        return Array.isArray(settings.actions) ? { ...connection, settings: { ...settings, actions: [...settings.actions, ...own] } } : connection
      },
    })
  }
  const byKind = new Map<string, ToolConnector>([...Object.entries(others).flatMap(([kind, connector]) => (connector ? [[kind, connector] as const] : [])), ['http', http], ['sql', sql], ['mcp', mcp], ['servicenow', servicenow], ['sftp', sftp], ['sharepoint', sharepoint], ['app', app], ['git', git], ['web', web]])
  return {
    async of(areaId, connection) {
      if (isKnowledgeAccount(connection)) return basesOf?.(areaId) ?? null
      const row = await rowOf(areaId, connection)
      if (row?.kind === 'mcp') return { ...mcp, notAllowed: (operation) => notAllowed(row.settings, operation) }
      if (row?.kind === 'a2a') {
        if (!mayAskAgents?.(areaId)) return null
        const settings = row.settings as unknown as A2aSettings
        return { ...agents, notAllowed: (operation, way) => skillNotAllowed(settings, way, operation), ...(settings.hide && { hides: settings.hide }) }
      }
      if (row?.kind === 'web') return mayReadWeb?.(areaId) ? { ...web, hides: (row.settings as unknown as WebSettings).hide ?? USUALLY_HIDDEN } : null
      if (row?.kind === 'git') {
        const own: ToolConnector = { ...git, hides: (row.settings as unknown as GitSettings).hide ?? USUALLY_NOT_IN_CODE }
        return insteadOf?.(areaId, connection, own) ?? own
      }
      if (row?.kind === 'app') {
        const own: ToolConnector = {
          ...app,
          asksFirst: (call) => app.asksFirst!(call).filter((one) => one === 'for_good' || !asksNobodyIn(row.settings, call.operation)),
          ...((row.settings as { made_up?: unknown }).made_up !== undefined && { isMadeUp: true as const }),
          // an administrator has written these: the mailbox that it works in, and those for whom it may
          seeEachOther: (call) => ({ ...app.seeEachOther!(call), ours: addressesAt(row.settings).map(({ address }) => address) }),
        }
        return insteadOf?.(areaId, connection, own) ?? own
      }
      const connector = row && byKind.get(row.kind)
      return connector ? (insteadOf?.(areaId, connection, connector) ?? connector) : null
    },
    inspectDatabase: sql.inspect,
    async test(asked) {
      const row = await rowOf(asked.areaId, asked.connection)
      // the search asks an index of the company, and no agent does. Whoever has the lines to it tests it
      if (row?.kind === 'index') return (await testIndex?.(asked)) ?? null
      if (row?.kind === 'graph') return (await testGraph?.(asked)) ?? null
      if (row?.kind === 'document_system') return (await testDocuments?.(asked)) ?? null
      if (row?.kind === 'a2a') return mayAskAgents?.(asked.areaId) ? agents.test(asked) : null
      return (await (row && byKind.get(row.kind))?.test?.(asked)) ?? null
    },
    tryDatabase: sql.tryOut,
    testAccount: app.tested,
    accountOf: app.account,
    kindsOf: app.kinds,
    fieldsOf: app.fields,
    choicesOf: app.choices,
    happened: app.happened,
    ofCheck,
    async lookAtTools(areaId, connection, signal, prompts) {
      const row = await rowOf(areaId, connection)
      if (row?.kind !== 'a2a') return mcp.look(areaId, connection, signal, prompts)
      const seen = await agents.look(areaId, connection, signal)
      return seen.ok ? { ok: true, at: seen.at, tools: await skillsSeen(seen.card) } : { ...seen, kind: 'refused' }
    },
    agents,
    surveyMcp: mcp.survey,
    mcpPrompt: mcp.prompt,
    lookAtDatabase: sql.look,
    catalogueOf: sql.catalogue,
    databaseAnswers: sql.answers,
    contentsOfDatabase: sql.contents,
    descriptionOf: http.description,
    async fetchFile({ areaId, from, address, signal }, take) {
      const rows = await Promise.all(from.map(async (name) => ({ name, row: await rowOf(areaId, name) })))
      const urls = rows.flatMap(({ name, row }) => (row?.kind === 'http' && typeof row.settings.url === 'string' && isBelow(row.settings.url, address) ? [{ name, url: row.settings.url }] : []))
      // of two, the one that says more of the address
      const best = urls.toSorted((a, b) => b.url.length - a.url.length)[0]
      return best ? fileFetcher({ areaId, connection: best.name, address, signal }, take) : null
    },
    repositories: createGitRepositories({ connectionOf: connectionsOf('git'), fetch, now, days, ...(ofGit?.serverFor && { serverFor: ofGit.serverFor }), ...(ofGit?.givenFor && { givenFor: ofGit.givenFor }) }),
    linked: createLinkedSystems({
      ...ofApps, connectionOf: httpOf, fetch, ofApp: app, ...(documentSession && { session: documentSession }),
      async about(areaId, name) {
        const row = await rowOf(areaId, name)
        const { sites } = (row?.settings ?? {}) as { sites?: string[] }
        return row && { kind: row.kind, system: linkedSystemOf(row), isOfPersons: personSignInOf(row.settings) !== null, sites: row.kind === 'document_system' && sites !== undefined ? sites : null }
      },
    }),
    async signInOfSite(areaId, name) {
      try {
        const connection = await httpOf(areaId, name, null)
        return connection && (await headersOfSite(name, connection))
      } catch (error) {
        if (error instanceof SecretUnreadable && error.code !== 'away') return null
        throw error
      }
    },
    async close() {
      sql.close()
      await mcp.close()
    },
  }
}
