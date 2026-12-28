/**
 * The calls to Microsoft Teams (CHN-2), over plain HTTP: the Bot Connector, for which Microsoft Entra gives the bot a token, and the places where
 * files lie. No library of Microsoft is needed for the few calls that are made here.
 *
 * Read on 28 December 2026: https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-api-reference,
 * https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit and .../how-to/bots-filesv4
 */
import type { Fetch } from '../../http/index.ts'
import { retryAfterOf } from '../../models/failures.ts'
import { ChannelProblem } from '../channel.ts'
import { assertionOf, readCertificate } from './certificate.ts'
import { SigningKeys } from './proof.ts'

const SECOND = 1000
/** The whole question must be answered within the time that nobody else takes a message, also with a new token and a second try. */
const WITHIN_MS = 10 * SECOND
const FILE_WITHIN_MS = 25 * SECOND
const MOST_BYTES = 1_000_000
/** A token is asked for anew so long before it ends. */
const RENEW_BEFORE_S = 5 * 60
const BOT_SCOPE = 'https://api.botframework.com/.default'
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

/** What stands in an address before the path, `https://smba.trafficmanager.net` or its made-up copy. */
export const addressOf = (host: string, at?: string): string => (at === undefined ? `https://${host}` : `${at}/${host}`)
/** The host in an address, also behind the one of a made-up service. Null: it is no address that can be asked. */
export function hostOf(address: string, at?: string): string | null {
  if (at !== undefined && address.startsWith(`${at}/`)) return address.slice(at.length + 1).split('/')[0]!.toLowerCase()
  const url = URL.canParse(address) ? new URL(address) : null
  return url?.protocol === 'https:' ? url.hostname.toLowerCase() : null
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
    const tenantId = (await keys.get()).issuer.split('/').find((part) => GUID.test(part))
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
    const { access_token: access, expires_in: lasts, error } = objectIn(await textIn(answer))
    // it says what is wrong with the login with 400 or 401, such as `invalid_client`
    if (!answer.ok && answer.status !== 429 && answer.status < 500) throw new ChannelProblem('login', typeof error === 'string' && /^[a-z_]{1,60}$/.test(error) ? error : 'token_refused')
    if (!answer.ok || typeof access !== 'string') throw new ChannelProblem('away', 'token_service_away', retryAfterOf(answer.headers, now))
    return { access, renewAt: now.getTime() + Math.max((Number(lasts) || 0) - RENEW_BEFORE_S, 60) * SECOND }
  }

  /** Whether the login holds. */
  async signIn(): Promise<void> {
    const { tenantId } = await this.tenant()
    this.tokens.delete(`${tenantId} ${BOT_SCOPE}`)
    await this.token(tenantId, BOT_SCOPE)
  }

  /** One call to the Bot Connector. Every answer that is no yes ends with a `ChannelProblem`. */
  async call(method: 'POST' | 'PUT' | 'GET', address: string, body?: object): Promise<Record<string, unknown>> {
    const { tenantId } = await this.tenant()
    const ask = async (): Promise<Response> => {
      const authorization = `Bearer ${await this.token(tenantId, BOT_SCOPE)}`
      return this.fetch(address, { method, headers: { authorization, accept: 'application/json', ...(body && { 'content-type': 'application/json; charset=utf-8' }) }, ...(body && { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(WITHIN_MS) })
    }
    let answer = await ask()
    // somebody has given the bot another secret, and what the old one had opened is closed
    if (answer.status === 401) {
      await answer.body?.cancel()
      this.tokens.delete(`${tenantId} ${BOT_SCOPE}`)
      answer = await ask()
    }
    const said = objectIn(await textIn(answer))
    if (answer.ok) return said
    throw problemOf(answer.status, codeIn(said), retryAfterOf(answer.headers, this.deps.now()))
  }

  /** The bytes of a file that somebody has sent, at most so many and one more. */
  async load(address: string, { tenant, most, isPicture }: { tenant: string | null; most: number; isPicture: boolean }): Promise<Uint8Array> {
    const { tenantId } = await this.tenant()
    const headers = new Headers()
    if (isPicture) headers.set('authorization', `Bearer ${await this.token(tenantId, BOT_SCOPE)}`)
    else await this.openFile(headers, address, tenant ?? tenantId)
    let to = address
    for (let steps = 0; ; steps++) {
      if (!isPicture && !this.isOfFiles(to)) throw new ChannelProblem('refused', 'file_elsewhere')
      const answer = await this.fetch(to, { headers, redirect: 'manual', signal: AbortSignal.timeout(FILE_WITHIN_MS) })
      const next = answer.headers.get('location')
      if (answer.ok) return bytesOf(answer, most)
      await answer.body?.cancel()
      if (isPicture || next === null || answer.status < 300 || answer.status > 399 || steps === 3) throw problemOf(answer.status, 'file_not_given', retryAfterOf(answer.headers, this.deps.now()))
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

  private async fetch(address: string, init: RequestInit): Promise<Response> {
    try {
      return await this.deps.fetch(address, init)
    } catch (error) {
      throw new ChannelProblem('away', error instanceof Error && error.name === 'TimeoutError' ? 'no_answer_in_time' : 'no_connection')
    }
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

function objectIn(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** `BotNotInConversationRoster`. The sentence beside it can hold what somebody has written. */
function codeIn({ error }: Record<string, unknown>): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : error
  return typeof code === 'string' ? code : 'no_reason'
}

async function textIn(answer: Response): Promise<string> {
  return new TextDecoder().decode(await bytesOf(answer, MOST_BYTES))
}

/** At most one byte more than `most`: whoever gets it sees that it is too large. */
async function bytesOf(answer: Response, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for await (const part of (answer.body ?? []) as AsyncIterable<Uint8Array>) {
      parts.push(part)
      size += part.length
      if (size > most) break
    }
  } catch {
    throw new ChannelProblem('away', 'no_connection')
  }
  return new Uint8Array(Buffer.concat(parts).subarray(0, most + 1))
}
