/**
 * How an administrator adds an MCP server on a page (CNX-11, #2019): what the server says about itself, who signs in to it and how this program is
 * known there, what it offers, and the connection that is saved then. docs/agents/mcp.md is the page.
 *
 * Whoever looks at a server makes this program call an address of their choice. So each address, also one that the server names, is held to the
 * rules for what a page may save, before anything is sent there.
 */
import type { SettingAnswer, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import { CallFailure, type Connectors, needsNoSecret } from '@nexgile/agent-runtime/connectors'
import {
  type Challenge, clientByDocument, clientInOf, findSignIn, hostOf, type KnownClient, type McpAllow, type McpOffer, McpSettingsSchema, register, scopeFor, signInAddresses, type SignInFor, signInSettings, type SignInService, waysToBeKnown,
} from '@nexgile/agent-runtime/connectors/mcp'
import type { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import type { Clock, Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Fetch } from '@nexgile/agent-runtime/http'
import { type AreaSecrets, type KeptSecrets, nameIn, SecretUnreadable, type ShownConnection, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { type PromptAsk, toolEffect, type ToolEffect } from '@nexgile/agent-spec/mcp'
import { wellKnownAt, type WellKnownServer } from '@nexgile/agent-connectors/servers'
import { insteadOfFile, isInsteadOfFile, notOffered, type ServerRules, serversFor } from './area-settings/connections.ts'
import { type ConnectionSettings, type ConnectionsNow, clientAddress, CONNECT_PATH } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { fileOfPrompt, fileOfText, fileOfTool, ordersIn, type PackageFile } from './mcp-package-file.ts'
import type { McpServersSettings, Settings } from './settings.ts'

/** How a server is signed in to, as a person chooses it. A secret goes to the server and, with the connection, into the database. It is never an answer. */
export type SignInGiven =
  | { way: 'none' }
  | { way: 'key'; secret: string | null }
  | { way: 'header'; header: string; secret: string | null }
  /** `client`: one that somebody has made at the service. Null: this program makes itself known. `issuer`: the service that the person has seen. */
  | { way: SignInFor; issuer: string | null; client: { id: string; secret: string | null } | null }
export type SignInWay = SignInGiven['way']

/** How the service knows this program: by the document at its address, by a client that it makes there when the connection is saved, or by one that somebody makes there. Null: not possible in this way. */
export type KnownBy = 'document' | 'registration' | 'by_hand' | null

export interface FoundService {
  issuer: string
  host: string
  /** For the program itself, and for each person. */
  program: KnownBy
  person: KnownBy
  scopes: string[]
}

export interface OfferedTool {
  name: string
  title: string | null
  description: string | null
  effect: ToolEffect
  /** Its description holds an order to a model, such as "ignore your instructions". */
  hasOrders: boolean
  /** Why it cannot be used. */
  problem: string | null
}
export interface Offered {
  name: string | null
  version: string | null
  protocol: string
  instructions: string | null
  tools: OfferedTool[]
  texts: Array<{ address: string; name: string; description: string | null; fields: string[]; mediaType: string | null; size: number | null; problem: string | null }>
  prompts: Array<{ name: string; title: string | null; description: string | null; values: string[] }>
}

export interface Looked {
  /** How it was asked, or how it would be: without a sign-in, or in the way that fits best. */
  way: SignInWay
  /** Who signs in to it. Null: nobody was asked for, or nobody could say it. */
  service: FoundService | null
  /** The server wants a sign-in and does not say who does it. */
  noService: string | null
  /** The program has signed in for itself, and its token holds for so many seconds. */
  tokenHoldsS: number | null
  /** Null: nobody could look yet. */
  offer: Offered | null
  problem: { code: string; message: string } | null
}

export type LookAnswer = { kind: 'looked'; looked: Looked } | { kind: 'refused'; field: string; message: string }

/** A saved connection, for the pages. */
export interface SavedServer {
  name: string
  address: string
  /** Its id in the list. */
  server: string | null
  way: SignInWay
  /** The name of the header that has the secret. */
  header: string | null
  from: 'file' | 'page'
  needsSecret: boolean
  /** The secret of the area with which it is signed in to. Null: one of its own, or none. */
  named: string | null
  /** The Runtime keeps a secret of its own for it. */
  hasOwn: boolean
  pausedAt: Date | null
  allow: Required<McpAllow> | null
  passOn: string[]
  test: boolean
  change: number | null
}

export interface ServerSaved {
  number: number | null
  /** Another administrator has to agree first. */
  proposal: string | null
  /** `kept`: the Runtime has it. `missing`: somebody has to give it. `none`: there is none. */
  secret: 'kept' | 'missing' | 'none'
}
export type SaveAnswer =
  | { kind: 'saved'; saved: ServerSaved }
  | { kind: 'refused'; field: string; message: string }
  /** The server names another service than the person has seen. */
  | { kind: 'other_service'; message: string }
  /** The service could not be asked, or does not know this program. */
  | { kind: 'no_sign_in'; message: string }
  | (SettingAnswer & { kind: 'refused'; code: string })

export interface ServerToSave {
  name: string
  address: string
  /** Null: as it is saved now. */
  signIn: SignInGiven | null
  /** The secret of the area with which it is signed in to in place of one of its own (TOL-1). Null: its own again. Left out: as it is, unless `signIn` brings one. */
  named?: string | null | undefined
  passOn: readonly string[]
  allow: Required<McpAllow>
  /** Tests and drafts may reach it. */
  test: boolean
  /** The number of its newest change that the person has seen. Null: there is no connection with this name. */
  replaces: number | null
  reason: string
  by: string
}

export interface McpServersOptions {
  settings: Pick<Settings, 'address' | 'areas'>
  now: ConnectionsNow
  rules: ServerRules
  connectors: Pick<Connectors, 'surveyMcp' | 'mcpPrompt'>
  desk: Pick<SettingsDesk, 'one' | 'change' | 'wouldBe'>
  secrets: Pick<AreaSecrets, 'read'>
  kept: Pick<KeptSecrets, 'put'>
  people: Pick<PersonAccess, 'tokenOf'>
  fetch: Fetch
  clock: Clock
  log: Log
}

const NO_CHALLENGE: Challenge = { error: null, scopes: [], metadata: null }
/** Longer texts of a server are cut for the page. What an agent gets stands whole in the text for a package. */
const MOST_SIGNS = 2_000
const refused = (field: string, message: string) => ({ kind: 'refused' as const, field, message })
const cut = (text: string | null): string | null => (text !== null && text.length > MOST_SIGNS ? `${text.slice(0, MOST_SIGNS).toWellFormed()}…` : text)

type Survey = Awaited<ReturnType<Connectors['surveyMcp']>>
type SignIn = ConnectionSettings['settings']['sign_in']

export class McpServers {
  constructor(private readonly options: McpServersOptions) {}

  /** For the page: what of the list this area offers, and what somebody types at a service where they make a client. */
  about(areaId: string): { servers: WellKnownServer[]; others: boolean; hosts: string[]; canSave: boolean; redirectUri: string; document: string } {
    const { settings } = this.options
    const rules = this.rulesOf(areaId)
    return { servers: serversFor(rules), others: rules.others, hosts: rules.hosts, canSave: hasFeature(settings, areaId, 'settings'), redirectUri: this.redirectUri, document: clientAddress(settings) }
  }

  /** The connections of the area to MCP servers. `kept`: what `KeptSecrets.list` says about all of its connections. */
  async list(areaId: string, kept: readonly ShownConnection[]): Promise<SavedServer[]> {
    const { now, desk } = this.options
    // another copy of the Runtime may have saved one a moment ago
    await now.look()
    const byName = new Map(kept.map((one) => [one.name, one]))
    return now.of(areaId).all.filter(({ kind }) => kind === 'mcp').map(({ name, settings, test }) => {
      const [row, address, allow] = [byName.get(name), String(settings.url), settings.allow as McpAllow | undefined]
      return {
        name, address, server: wellKnownAt(address)?.id ?? null, way: wayOf(settings.sign_in), header: wayOf(settings.sign_in) === 'header' ? String((settings.sign_in as JsonObject).header) : null,
        from: now.savedBy(areaId, name) === null ? 'file' : 'page',
        needsSecret: row?.secret?.named ? !row.secret.named.isGiven : row?.secret?.source === 'stored' && row.secret.kept === null,
        named: row?.secret?.named?.name ?? null, hasOwn: row?.secret?.source === 'stored' && row.secret.kept !== null,
        pausedAt: row?.pausedAt ?? null,
        allow: allow ? { tools: allow.tools ?? [], texts: allow.texts ?? [], prompts: allow.prompts ?? [] } : null,
        passOn: (settings.pass_on as string[] | undefined) ?? [], test: test !== undefined,
        change: desk.one(areaId, `connections.${name}`).change?.row.number ?? null,
      }
    })
  }

  /** Looks at a server that nobody has saved. Without `signIn`, it finds out by itself how the server wants it. */
  async look(areaId: string, { address, signIn }: { address: string; signIn: SignInGiven | null }, signal?: AbortSignal): Promise<LookAnswer> {
    const wrong = await this.wrongAddress(areaId, address)
    if (wrong !== null) return refused('address', wrong)
    if (signIn && 'secret' in signIn && signIn.secret === null) return refused('signIn.secret', 'is missing')
    if (signIn?.way === 'key' || signIn?.way === 'header') return this.looked(signIn.way, null, await this.survey(areaId, { url: address, sign_in: signIn.way === 'key' ? 'bearer' : { header: signIn.header } }, signIn.secret, signal))
    const open = await this.survey(areaId, { url: address, sign_in: 'none' }, null, signal)
    if (signIn === null ? open.ok || open.code !== 'sign_in_needed' : signIn.way === 'none') return this.looked('none', null, open)
    const { service, message } = await this.serviceOf(areaId, address, open, signal)
    const known = wellKnownAt(address)
    if (!service) return { kind: 'looked', looked: { ...NOT_LOOKED, way: signIn?.way ?? (known?.signIn[0] === 'person' ? 'person' : 'key'), noService: message } }
    const found = this.found(service)
    const what = signIn ? (signIn as SignInGiven & { way: SignInFor }).way : bestWay(found, known)
    const waits = { kind: 'looked' as const, looked: { ...NOT_LOOKED, way: what, service: found, offer: open.ok ? offered(open) : null } }
    if (what !== 'program') return waits
    if (signIn && 'client' in signIn && signIn.client?.secret === null) return refused('signIn.client.secret', 'is missing: a program that signs in for itself has to prove who it is')
    const client = signIn && 'client' in signIn && signIn.client ? byHand(service, signIn.client) : found.program === 'document' ? clientByDocument(service, clientAddress(this.options.settings)) : null
    if (!client) return waits
    return this.looked('program', found, await this.survey(areaId, { url: address, sign_in: signInSettings(service, client, 'program', scopeFor(service, { toRenew: false })) }, client.secret, signal))
  }

  /** Looks at one that is saved, with what it signs in with. For one on which each person signs in, that is the account of whoever looks. Null: there is none. */
  async lookAgain(areaId: string, name: string, person: string, signal?: AbortSignal): Promise<Looked | null> {
    const connection = await this.of(areaId, name)
    if (!connection) return null
    const way = wayOf(connection.settings.sign_in)
    const opened = await this.opened(areaId, connection, person)
    const { looked } = 'problem' in opened ? { looked: { ...NOT_LOOKED, way, problem: opened.problem } } : this.looked(way, null, await this.options.connectors.surveyMcp(opened, signal))
    return { ...looked, service: serviceIn(connection.settings.sign_in) }
  }

  /** One thing of a saved server as a file of a package. Null: there is no such connection. */
  async forPackage(areaId: string, name: string, person: string, what: { tool: string } | { text: string } | { prompt: string; fixed: Record<string, string> }, signal?: AbortSignal): Promise<PackageFile | { problem: { code: string; message: string } } | null> {
    const connection = await this.of(areaId, name)
    if (!connection) return null
    const opened = await this.opened(areaId, connection, person)
    if ('problem' in opened) return opened
    const offer = await this.options.connectors.surveyMcp(opened, signal)
    if (!offer.ok) return { problem: { code: offer.code, message: offer.message } }
    const gone = (message: string) => ({ problem: { code: 'not_there', message } })
    const day = this.options.clock.now().toISOString().slice(0, 10)
    if ('tool' in what) return fileOfTool(name, offer.tools.filter(({ definition }) => definition.name === what.tool), day) ?? gone(`The server has no tool with the name "${what.tool}".`)
    if ('text' in what) return fileOfText(name, offer.texts.find(({ address }) => address === what.text), day) ?? gone(`The server has no text at "${what.text}".`)
    const listed = offer.prompts.find((one) => one.name === what.prompt)
    if (!listed) return gone(`The server has no prompt with the name "${what.prompt}".`)
    const ask: PromptAsk = { name: what.prompt, fixed: what.fixed, open: listed.values.map((value) => value.name).filter((value) => !Object.hasOwn(what.fixed, value)) }
    const prompt = await this.options.connectors.mcpPrompt(opened, ask, signal)
    return prompt.ok ? fileOfPrompt(name, ask, prompt.prompt, day) : { problem: { code: prompt.code, message: prompt.message } }
  }

  /** Saves the connection, and then its secret. Another administrator may have to agree first: then nothing is kept of the secret. */
  async save(areaId: string, server: ServerToSave): Promise<SaveAnswer> {
    const { desk, kept, log, now: connections } = this.options
    const { name, address, signIn, reason, by } = server
    const wrong = await this.wrongAddress(areaId, address)
    if (wrong !== null) return refused('address', wrong)
    const setting = `connections.${name}`
    await connections.look()
    const now = desk.one(areaId, setting)
    const before = now.value as { settings: JsonObject; secret?: Json } | null
    // somebody has taken away the one that had this name. A new one writes over nobody
    const replaces = server.replaces ?? (before === null ? now.change?.row.number ?? null : null)
    if (signIn === null && before?.settings.url !== address) return refused('signIn', 'is missing')
    const secret = secretOf(signIn)
    const usable = secret === null ? null : usableAsSecret(secret)
    if (usable && 'problem' in usable) return refused(signIn?.way === 'program' || signIn?.way === 'person' ? 'signIn.client.secret' : 'signIn.secret', usable.problem)

    const chosen = secret !== null ? null : server.named === undefined ? nameIn(before?.secret) : server.named
    const valueWith = (sign_in: SignIn, named = chosen): { value: Json; needsSecret: boolean } => {
      const { url: _url, sign_in: _way, pass_on: _headers, allow: _allow, ...rest } = before?.settings.url === address ? before.settings : ({} as JsonObject)
      const settings = { ...rest, url: address, sign_in: sign_in!, ...(server.passOn.length > 0 && { pass_on: [...server.passOn] }), allow: server.allow } as JsonObject
      const needsSecret = !needsNoSecret(settings as Parameters<typeof needsNoSecret>[0])
      const value: JsonObject = { kind: 'mcp', settings, ...(needsSecret && { secret: named === null ? 'stored' : { named } }), ...(server.test && { test: true }) }
      // what a page has taken over from the settings file stays with the page
      return { value: isInsteadOfFile(now.change?.row.value) ? insteadOfFile(value) : value, needsSecret }
    }
    const change = { name: setting, replaces, reason, by }
    let next: { value: Json; needsSecret: boolean }
    let own = secret
    if (signIn === null) next = valueWith(before!.settings.sign_in)
    else if (signIn.way === 'none') next = valueWith('none')
    else if (signIn.way === 'key') next = valueWith('bearer')
    else if (signIn.way === 'header') next = valueWith({ header: signIn.header })
    else {
      const { service, message } = await this.serviceOf(areaId, address, await this.survey(areaId, { url: address, sign_in: 'none' }, null))
      if (!service) return { kind: 'no_sign_in', message }
      if (signIn.issuer !== null && signIn.issuer !== service.issuer) return { kind: 'other_service', message: `The server names another service that signs in now: ${hostOf(service.issuer)}. Look at it again.` }
      const known = this.found(service)[signIn.way]
      if (known === null) return { kind: 'no_sign_in', message: signIn.way === 'program' ? `The service ${hostOf(service.issuer)} lets no program sign in for itself.` : `The service ${hostOf(service.issuer)} has no page on which a person can agree safely (PKCE).` }
      if (!signIn.client && known === 'by_hand') return refused('signIn.client.id', `is missing: somebody makes a client at ${hostOf(service.issuer)} first`)
      if (signIn.way === 'program' && signIn.client?.secret === null && chosen === null) return refused('signIn.client.secret', 'is missing: a program that signs in for itself has to prove who it is')
      const scope = scopeFor(service, { toRenew: signIn.way === 'person' })
      // what is made there gets a secret of its own
      const valueFor = (client: Pick<KnownClient, 'clientId' | 'clientIn'>) => valueWith(signInSettings(service, client, signIn.way, scope), signIn.client ? chosen : null)
      if (signIn.client) next = valueFor(byHand(service, signIn.client, signIn.client.secret !== null || chosen !== null))
      else if (known === 'document') next = valueFor(clientByDocument(service, clientAddress(this.options.settings)))
      else {
        // the service keeps what is made there, so first everything else has to be right
        const tried = await desk.wouldBe(areaId, { ...change, value: valueFor({ clientId: 'not-made-yet', clientIn: signIn.way === 'program' ? 'header' : 'none' }).value })
        if (tried.kind === 'refused') return tried
        try {
          const client = await register(service, signIn.way, { fetch: this.guarded(areaId), redirectUri: this.redirectUri, home: this.home, scope })
          log.info('mcp_client_made', { area: areaId, connection: name, service: hostOf(service.issuer), by })
          next = valueFor(client)
          own = client.secret
        } catch (error) {
          if (!(error instanceof CallFailure)) throw error
          return { kind: 'no_sign_in', message: error.message }
        }
      }
    }

    const made = await desk.change(areaId, { ...change, value: next.value })
    // the same connection with another key
    const answer = made.kind === 'refused' && made.code === 'unchanged' && own !== null && next.needsSecret ? { kind: 'changed' as const, number: replaces! } : made
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'saved', saved: { number: null, proposal: answer.proposal, secret: next.needsSecret ? 'missing' : 'none' } }
    if (!next.needsSecret) return { kind: 'saved', saved: { number: answer.number, proposal: null, secret: 'none' } }
    if (own === null) return { kind: 'saved', saved: { number: answer.number, proposal: null, secret: signIn === null || chosen !== null ? 'kept' : 'missing' } }
    const put = await kept.put(areaId, name, own, { kind: 'person', id: by })
    if (put.kind === 'refused') log.warn('mcp_secret_not_kept', { area: areaId, connection: name, code: put.code })
    return { kind: 'saved', saved: { number: answer.number, proposal: null, secret: put.kind === 'kept' ? 'kept' : 'missing' } }
  }

  private async of(areaId: string, name: string): Promise<ConnectionSettings | null> {
    const { now } = this.options
    await now.look()
    return now.of(areaId).all.find((one) => one.name === name && one.kind === 'mcp') ?? null
  }
  private rulesOf = (areaId: string): McpServersSettings => this.options.settings.areas.find(({ id }) => id === areaId)!.mcpServers
  private get home(): string {
    const { origin, path } = this.options.settings.address
    return `${origin}${path}`
  }
  private get redirectUri(): string {
    return `${this.home}${CONNECT_PATH}/callback`
  }

  private async wrongAddress(areaId: string, address: string): Promise<string | null> {
    const wrong = McpSettingsSchema.shape.url.safeParse(address).error?.issues[0]!.message ?? notOffered(address, this.rulesOf(areaId)) ?? (await this.options.rules.look(areaId, address))
    if (wrong !== null) return wrong
    // a host inside that the settings file names. Only the file can say that everybody on the way may read along
    return McpSettingsSchema.safeParse({ url: address, sign_in: 'none' }).success ? null : 'has to begin with "https:"'
  }

  /** What stands in a page of a server can lead anywhere, so each address is looked at before it is asked. */
  private guarded(areaId: string): Fetch {
    const { fetch, rules } = this.options
    return async (input, init) => {
      const address = input instanceof Request ? input.url : String(input)
      const wrong = await rules.look(areaId, address)
      if (wrong !== null) throw new CallFailure('not_sent', 'not_outside', `${hostOf(address)}, which the server names, ${wrong}.`)
      return fetch(input, init)
    }
  }

  private async survey(areaId: string, settings: JsonObject, secret: string | null, signal?: AbortSignal): Promise<Survey> {
    for (const [, address] of signInAddresses(settings.sign_in)) {
      const wrong = await this.options.rules.look(areaId, address)
      if (wrong !== null) return { ok: false, kind: 'not_sent', code: 'not_outside', message: `${hostOf(address)}, which the server names, ${wrong}.` }
    }
    return this.options.connectors.surveyMcp({ settings, secret }, signal)
  }

  private async serviceOf(areaId: string, url: string, open: Survey, signal?: AbortSignal): Promise<{ service: SignInService; message: '' } | { service: null; message: string }> {
    try {
      return { service: await findSignIn({ fetch: this.guarded(areaId), url, challenge: (open.ok ? undefined : open.challenge) ?? NO_CHALLENGE, signal }), message: '' }
    } catch (error) {
      if (error instanceof CallFailure) return { service: null, message: error.message }
      throw error
    }
  }

  private found(service: SignInService): FoundService {
    const at = { document: clientAddress(this.options.settings), redirectUri: this.redirectUri }
    const known = (what: SignInFor): KnownBy => waysToBeKnown(service, what, at)[0] ?? 'by_hand'
    return { issuer: service.issuer, host: hostOf(service.issuer), program: service.isForPrograms === false ? null : known('program'), person: service.authorizeUrl === null ? null : known('person'), scopes: service.scopes ?? [] }
  }

  private looked(way: SignInWay, service: FoundService | null, answer: Survey): LookAnswer & { kind: 'looked' } {
    if (!answer.ok) return { kind: 'looked', looked: { ...NOT_LOOKED, way, service, problem: { code: answer.code, message: answer.message } } }
    return { kind: 'looked', looked: { ...NOT_LOOKED, way, service, tokenHoldsS: answer.tokenHoldsS, offer: offered(answer) } }
  }

  private async opened(areaId: string, { name, settings, secret }: ConnectionSettings, person: string): Promise<{ settings: JsonObject; secret: string | null } | { problem: { code: string; message: string } }> {
    try {
      if (wayOf(settings.sign_in) === 'person') return { settings, secret: await this.options.people.tokenOf(areaId, name, person) }
      return { settings, secret: secret === null ? null : await this.options.secrets.read(areaId, name) }
    } catch (error) {
      if (error instanceof CallFailure) return { problem: { code: error.code, message: error.message } }
      if (error instanceof SecretUnreadable) return { problem: { code: 'no_secret', message: error.message } }
      throw error
    }
  }
}

const NOT_LOOKED: Omit<Looked, 'way'> = { service: null, noService: null, tokenHoldsS: null, offer: null, problem: null }

/** What a person has to do least for. A server of the list says itself what is usual there. */
function bestWay({ program, person }: FoundService, known: WellKnownServer | null): SignInFor {
  const usual = known?.signIn.find((way): way is SignInFor => way === 'program' || way === 'person')
  if (usual) return usual
  return program === 'document' || person === null || (program === 'registration' && person === 'by_hand') ? 'program' : 'person'
}

const byHand = (service: SignInService, { id, secret }: { id: string; secret: string | null }, hasSecret = secret !== null): KnownClient => ({ clientId: id, secret, clientIn: clientInOf(service, hasSecret) })

const secretOf = (signIn: SignInGiven | null): string | null => (signIn === null || signIn.way === 'none' ? null : 'secret' in signIn ? signIn.secret : signIn.client?.secret ?? null)

/** The way of a saved connection. */
export function wayOf(signIn: unknown): SignInWay {
  if (signIn === 'bearer') return 'key'
  if (typeof signIn !== 'object' || signIn === null) return 'none'
  return 'oauth' in signIn ? 'program' : 'person' in signIn ? 'person' : 'header'
}

/** What a saved connection says about its service. How the program is known there was found out when it was saved. */
function serviceIn(signIn: unknown): FoundService | null {
  if (typeof signIn !== 'object' || signIn === null) return null
  const [way, client] = 'oauth' in signIn ? ['program' as const, signIn.oauth as JsonObject] : 'person' in signIn ? ['person' as const, signIn.person as JsonObject] : [null, null]
  if (way === null) return null
  const issuer = String(client.issuer ?? client.token_url)
  const known: KnownBy = client.client_in === 'signed' || URL.canParse(String(client.client_id)) ? 'document' : 'by_hand'
  return { issuer, host: hostOf(issuer), program: way === 'program' ? known : null, person: way === 'person' ? known : null, scopes: typeof client.scope === 'string' ? client.scope.split(' ') : [] }
}

function offered({ about, tools, texts, prompts }: McpOffer): Offered {
  const { name, version, protocol, instructions } = about
  const digests = new Map<string, Set<string | null>>()
  for (const { definition, digest } of tools) digests.set(definition.name, (digests.get(definition.name) ?? new Set()).add(digest))
  const once = <T>(items: readonly T[], key: (item: T) => string): T[] => [...new Map(items.toReversed().map((item) => [key(item), item])).values()].toReversed()
  return {
    name, version, protocol, instructions: cut(instructions),
    tools: once(tools, ({ definition }) => definition.name).map(({ definition, problem }) => ({
      name: definition.name, title: definition.title, description: cut(definition.description), effect: toolEffect(definition), hasOrders: ordersIn(definition.description) || ordersIn(definition.title),
      problem: digests.get(definition.name)!.size > 1 ? 'There is another tool with this name.' : problem,
    })),
    texts: once(texts, ({ address }) => address).map(({ address, title, name: called, description, fields, mediaType, size, problem }) => ({ address, name: title ?? called, description: cut(description), fields, mediaType, size, problem })),
    prompts: once(prompts, (one) => one.name).map(({ name: called, title, description, values }) => ({ name: called, title, description: cut(description), values: values.map((value) => value.name) })),
  }
}
