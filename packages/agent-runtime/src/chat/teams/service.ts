/**
 * The calls to Microsoft Teams (CHN-2), over plain HTTP: the Bot Connector, for which Microsoft Entra gives the bot a token, and the places where
 * files lie. No library of Microsoft is needed for the few calls that are made here.
 *
 * Read on 28 December 2026: https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference,
 * https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit and .../how-to/bots-filesv4
 */
import { type Fetch, retryAfterOf } from '../http.ts'
import { addressOf, answerIn, askFor, bytesOf, hostOf, listAnswered } from '../calls.ts'
import { ChannelProblem } from '../channel.ts'
import { assertionOf, readCertificate } from './certificate.ts'
import { KeysNotRead } from '../signing-keys.ts'
import { SigningKeys } from './proof.ts'

const SECOND = 1000
/** The whole question must be answered within the time that nobody else takes a message, also with a new token and a second try. */
const WITHIN_MS = 10 * SECOND
const FILE_WITHIN_MS = 25 * SECOND
/** A token is asked for anew so long before it ends. */
const RENEW_BEFORE_S = 5 * 60
const BOT_SCOPE = 'https://api.botframework.com/.default'
const GRAPH_SCOPE = 'https://graph.microsoft.com/.default'
/** Longer than this nobody waits for Microsoft Graph within a call: it takes one a second for each channel. */
const SHORT_WAIT_MS = 3 * SECOND
const MOST_STEPS = 4
/** Why a sign-in was refused, where the word of OAuth says too little: https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes */
const SIGN_IN_WORDS: Readonly<Record<string, string>> = { 90002: 'no_such_tenant', 7000222: 'secret_ended' }
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Where people have their files, in each cloud of Microsoft. */
const SHAREPOINT = /^[a-z0-9-]+\.sharepoint(?:-mil|-df)?\.(?:com|us|cn|de)$/

export interface TeamsSettings {
  /** The number of the app in Microsoft Entra. It is the number of the bot too. */
  appId: string
  /** The number of the tenant, or one of its names such as `acme.onmicrosoft.com`. */
  tenant: string
  /** Null: nobody has given one yet. */
  secret(): Promise<string | null>
  /** A certificate with its key, as PEM. It proves the bot in place of the secret, and files need it. */
  certificate(): Promise<string | null>
}

interface GivenToken {
  access: string
  renewAt: number
}

export interface TeamsDeps {
  fetch: Fetch
  now: () => Date
  /** For a made-up service: `<at>/smba.trafficmanager.net/…` stands for `https://smba.trafficmanager.net/…`. */
  at?: string
}

export class TeamsService {
  /** The keys of the Bot Connector, for everything that comes in. */
  readonly botKeys: SigningKeys
  private readonly tokens = new Map<string, GivenToken>()
  private readonly asking = new Map<string, Promise<GivenToken>>()
  private people: { keys: SigningKeys; tenantId: string } | null = null

  constructor(
    private readonly settings: TeamsSettings,
    private readonly deps: TeamsDeps,
  ) {
    this.botKeys = new SigningKeys(`${addressOf('login.botframework.com', deps.at)}/v1/.well-known/openidconfiguration`, deps)
  }

  private get login(): string {
    return addressOf('login.microsoftonline.com', this.deps.at)
  }

  /** The tenant by its number, and the keys with which Entra signs a token of its people. */
  async tenant(): Promise<{ keys: SigningKeys; tenantId: string }> {
    if (this.people) return this.people
    const { tenant } = this.settings
    const keys = new SigningKeys(`${this.login}/${encodeURIComponent(tenant)}/v2.0/.well-known/openid-configuration`, this.deps)
    if (GUID.test(tenant)) return (this.people = { keys, tenantId: tenant.toLowerCase() })
    // "https://login.microsoftonline.com/{tenant number}/v2.0"
    const { issuer } = await keys.get().catch((error: unknown) => {
      // for a name that nobody has, Microsoft answers 400 with `invalid_tenant`
      throw error instanceof KeysNotRead && error.word === 'keys_400' ? new ChannelProblem('login', 'no_such_tenant') : error
    })
    const tenantId = issuer.split('/').findLast((part) => GUID.test(part))
    if (tenantId === undefined) throw new ChannelProblem('login', 'no_such_tenant')
    return (this.people = { keys, tenantId: tenantId.toLowerCase() })
  }

  /** A token of the bot. It is kept until it runs out. `onlyCertificate`: SharePoint takes none that was asked for with a secret. */
  private async token(tenant: string, scope: string, onlyCertificate = false): Promise<string> {
    const name = `${tenant} ${scope}`
    const kept = this.tokens.get(name)
    if (kept && this.deps.now().getTime() < kept.renewAt) return kept.access
    const asks = this.asking.get(name) ?? this.askForToken(tenant, scope, onlyCertificate).finally(() => this.asking.delete(name))
    this.asking.set(name, asks)
    const given = await asks
    this.tokens.set(name, given)
    return given.access
  }

  private async askForToken(tenant: string, scope: string, onlyCertificate: boolean): Promise<GivenToken> {
    const { appId } = this.settings
    const [certificate, secret] = await Promise.all([this.settings.certificate(), this.settings.secret()])
    if (certificate === null && (onlyCertificate || secret === null)) throw new ChannelProblem('login', onlyCertificate ? 'no_certificate' : 'no_secret')
    const address = `${this.login}/${tenant}/oauth2/v2.0/token`
    const now = this.deps.now()
    let proof: Record<string, string> = { client_secret: secret! }
    if (certificate !== null) {
      const read = readCertificate(certificate)
      if ('problem' in read) throw new ChannelProblem('login', 'certificate_not_usable')
      proof = { client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await assertionOf(read, { appId, address, now }) }
    }
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: appId, scope, ...proof })
    const answer = await this.fetch(address, { method: 'POST', headers: { accept: 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(WITHIN_MS) })
    const { access_token: access, expires_in: lasts, error, error_codes: codes } = await answerIn(answer)
    // it says what is wrong with the login with 400 or 401, such as `invalid_client`
    if (!answer.ok && answer.status !== 429 && answer.status < 500) {
      const known = Array.isArray(codes) ? codes.map((code) => SIGN_IN_WORDS[String(code)]).find((word) => word !== undefined) : undefined
      throw new ChannelProblem('login', known ?? (typeof error === 'string' && /^[a-z_]{1,60}$/.test(error) ? error : 'token_refused'))
    }
    if (!answer.ok || typeof access !== 'string') throw new ChannelProblem('away', 'token_service_away', retryAfterOf(answer.headers, now))
    return { access, renewAt: now.getTime() + Math.max((Number(lasts) || 0) - RENEW_BEFORE_S, 60) * SECOND }
  }

  /** Whether the login holds. */
  async signIn(): Promise<void> {
    const { tenantId } = await this.tenant()
    this.tokens.delete(`${tenantId} ${BOT_SCOPE}`)
    await this.token(tenantId, BOT_SCOPE)
  }

  /** One question with a token of the bot, and once more with a new one: somebody has given the bot another secret, and what the old one had opened is closed. */
  private async askWith(scope: string, address: string, init: RequestInit & { headers: Record<string, string> }): Promise<Response> {
    const { tenantId } = await this.tenant()
    const ask = async (): Promise<Response> => this.fetch(address, { signal: AbortSignal.timeout(WITHIN_MS), ...init, headers: { ...init.headers, authorization: `Bearer ${await this.token(tenantId, scope)}` } })
    const answer = await ask()
    if (answer.status !== 401) return answer
    await answer.body?.cancel()
    this.tokens.delete(`${tenantId} ${scope}`)
    return ask()
  }

  /**
   * Something that Microsoft Graph gives (`/teams/…`). `right`: what a refusal says that the app does not have.
   * https://learn.microsoft.com/en-us/graph/api/channel-list-messages (read on 31 December 2026)
   */
  async graph(path: string, right: string): Promise<Record<string, unknown>> {
    return answerIn(await this.graphed(path, right, { redirect: 'error' }))
  }

  private async graphed(path: string, right: string, init: RequestInit): Promise<Response> {
    for (let isAgain = false; ; isAgain = true) {
      const answer = await this.askWith(GRAPH_SCOPE, `${addressOf('graph.microsoft.com', this.deps.at)}/v1.0${path}`, { ...init, method: 'GET', headers: { accept: 'application/json' } })
      if (answer.ok || (answer.status >= 300 && answer.status < 400)) return answer
      const retry = retryAfterOf(answer.headers, this.deps.now())
      const code = codeIn(await answerIn(answer))
      if (answer.status === 429 && !isAgain && (retry ?? SECOND) <= SHORT_WAIT_MS) {
        await new Promise((resolve) => setTimeout(resolve, retry ?? SECOND))
        continue
      }
      if (answer.status === 403) throw new ChannelProblem('refused', 'no_consent', null, right)
      throw problemOf(answer.status, code, retry)
    }
  }

  /** The bytes of something in Microsoft Graph, which leads to where files lie. */
  async graphBytes(path: string, right: string, most: number): Promise<Uint8Array> {
    const answer = await this.graphed(path, right, { redirect: 'manual', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
    const next = answer.headers.get('location')
    if (next === null) return bytesOf(answer, most)
    await answer.body?.cancel()
    return this.follow(next, new Headers(), most)
  }

  /** One call to the Bot Connector. Every answer that is no yes ends with a `ChannelProblem`. */
  async call(method: 'POST' | 'PUT' | 'GET' | 'DELETE', address: string, body?: object): Promise<Record<string, unknown>> {
    const answer = await this.askWith(BOT_SCOPE, address, { method, headers: { accept: 'application/json', ...(body && { 'content-type': 'application/json; charset=utf-8' }) }, ...(body && { body: JSON.stringify(body) }), redirect: 'error' })
    const said = await answerIn(answer)
    if (answer.ok) return said
    throw problemOf(answer.status, codeIn(said), retryAfterOf(answer.headers, this.deps.now()))
  }

  /** The same for an answer that is a list. One that is none is no answer: a list that lacks somebody would be read as one in which they are not. */
  async list(address: string): Promise<Array<Record<string, unknown>>> {
    const answer = await this.askWith(BOT_SCOPE, address, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error' })
    if (!answer.ok) throw problemOf(answer.status, codeIn(await answerIn(answer)), retryAfterOf(answer.headers, this.deps.now()))
    const said = await listAnswered(answer)
    if (said === null) throw new ChannelProblem('away', 'no_list')
    return said
  }

  /** The bytes of a file that somebody has sent, at most so many and one more. */
  async load(address: string, { tenant, most, isPicture }: { tenant: string | null; most: number; isPicture: boolean }): Promise<Uint8Array> {
    const { tenantId } = await this.tenant()
    const headers = new Headers()
    if (isPicture) headers.set('authorization', `Bearer ${await this.token(tenantId, BOT_SCOPE)}`)
    else await this.openFile(headers, address, tenant ?? tenantId)
    return this.follow(address, headers, most, isPicture)
  }

  private async follow(address: string, headers: Headers, most: number, isPicture = false): Promise<Uint8Array> {
    let to = address
    for (let steps = 1; ; steps++) {
      if (!isPicture && !this.isOfFiles(to)) throw new ChannelProblem('refused', 'file_elsewhere')
      const answer = await this.fetch(to, { headers, redirect: 'manual', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
      const next = answer.headers.get('location')
      if (answer.ok) return bytesOf(answer, most)
      await answer.body?.cancel()
      if (isPicture || next === null || answer.status < 300 || answer.status > 399 || steps === MOST_STEPS) throw problemOf(answer.status, 'file_not_given', retryAfterOf(answer.headers, this.deps.now()))
      to = new URL(next, to).href
      // the token is for the first host alone
      headers.delete('authorization')
    }
  }

  /** Brings a file to where a person said. */
  async bring(address: string, tenant: string | null, bytes: Uint8Array): Promise<void> {
    if (!this.isOfFiles(address)) throw new ChannelProblem('refused', 'file_elsewhere')
    const headers = new Headers({ 'content-type': 'application/octet-stream', 'content-range': `bytes 0-${bytes.length - 1}/${bytes.length}` })
    await this.openFile(headers, address, tenant ?? (await this.tenant()).tenantId)
    const answer = await this.fetch(address, { method: 'PUT', headers, body: bytes as Uint8Array<ArrayBuffer>, redirect: 'error', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
    await answer.body?.cancel()
    if (!answer.ok) throw problemOf(answer.status, 'file_not_taken', retryAfterOf(answer.headers, this.deps.now()))
  }

  private isOfFiles(address: string): boolean {
    return SHAREPOINT.test(hostOf(address, this.deps.at) ?? '')
  }

  /** From March 2027 on, no file opens without a token of the bot for its host. Until then an address with `tempauth` opens by itself, also for a bot without a certificate. */
  private async openFile(headers: Headers, address: string, tenant: string): Promise<void> {
    if (!this.isOfFiles(address)) return
    try {
      headers.set('authorization', `Bearer ${await this.token(tenant, `https://${hostOf(address, this.deps.at)}/.default`, true)}`)
    } catch (error) {
      if (!(error instanceof ChannelProblem) || error.code !== 'login' || !new URL(address).searchParams.has('tempauth')) throw error
    }
  }

  private fetch(address: string, init: RequestInit): Promise<Response> {
    return askFor(this.deps.fetch, address, init)
  }
}

/** What a refusal means for the message. The words are those of Microsoft: https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/conversation-messages#status-codes-from-agent-conversational-apis */
function problemOf(status: number, code: string, retryAfterMs: number | null): ChannelProblem {
  if (status === 429) return new ChannelProblem('busy', code, retryAfterMs ?? 2 * SECOND)
  // "Precondition failed, please try again": two calls for the same conversation at the same moment
  if (status === 412) return new ChannelProblem('busy', code, SECOND)
  if (status >= 500 || status === 408) return new ChannelProblem('away', code, retryAfterMs)
  if (status === 401 || code === 'BotDisabledByAdmin' || code === 'BotNotRegistered') return new ChannelProblem('login', code)
  return new ChannelProblem(status === 403 || status === 404 ? 'gone' : 'refused', code)
}

/** `BotNotInConversationRoster`. The sentence beside it can hold what somebody has written. */
function codeIn({ error }: Record<string, unknown>): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : error
  return typeof code === 'string' ? code : 'no_reason'
}
