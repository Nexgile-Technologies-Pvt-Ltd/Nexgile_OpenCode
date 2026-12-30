/** The question for an access token (RFC 6749): to the service that signs in to a business system, for the account of a connection or for a person. */
import { isHeaderValue } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import { retryAfterOf } from '../models/failures.ts'
import { CallFailure, clockWords, networkFailure, SIGN_IN_NEEDED } from './failure.ts'
import { readJson, textOf } from './json.ts'
import type { RenewsItself, TokenServiceSettings } from './settings.ts'

/** What the program signs to prove that a client is its own: for this client, and for this service alone. */
export type Signer = (client: { clientId: string; issuer: string }) => string

/** Where a service has the token and its end that answers in words of its own, and not in those of RFC 6749. */
export interface OwnAnswer { token(answer: unknown): unknown; endsAt(answer: unknown): unknown }

export interface Client {
  /** `certificate`: the line shows who asks (RFC 8705), and the form only names the client. */
  settings: Omit<TokenServiceSettings, 'client_in'> & { client_in?: TokenServiceSettings['client_in'] | 'certificate'; asksInJson?: true; asksBeside?: Readonly<Record<string, string>>; rightsIn?: 'permissions'; answerAt?: readonly (string | number)[]; renewsItself?: RenewsItself }
  /** Null for a client that needs none. */
  secret: string | null
  /** What is signed for each question with a key of the connection: in place of the secret of the client, or as the grant itself (RFC 7523, and RFC 7522 for a statement in SAML). */
  proof?: { as: 'client' | 'grant'; make(): string } | { as: 'saml'; make(): string; beside: Readonly<Record<string, string>> } | { as: 'bearer'; make(): string; answer: OwnAnswer }
  /** How the business system is called in a message for a person. */
  system: string
  /** What somebody has to look at when the service does not take what is signed. Without it, what the settings file calls "signed". */
  isWrong?: string
}
/** The settings of a ready connection have a client, a key and, where the system wants one, an account, and nothing that is called "signed". */
export const wrongOfReady = (hasAccount: boolean): string => `The client${hasAccount ? ', its key, or the account as which it works' : ' or its key'}`

export interface GivenTokens {
  access: string
  /** With it, the next one is asked for. Null: the service gave none, or none that is new. */
  refresh: string | null
  /** What the service says that the token may do. Null: it says nothing, and then it is what was asked for (RFC 6749, 5.1). */
  scope?: string | null
  /** A token is renewed a while before its end. */
  renewAt: number
  endsAt: number
  /** The service says nothing about an end, so these two are only a guess. */
  isEndGuessed?: true
}

const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const SAML_BEARER = 'urn:ietf:params:oauth:grant-type:saml2-bearer'
const JWT_OF_CLIENT = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'

const ASK_WITHIN_MS = 15_000
const MOST_BYTES = 1_000_000
/** A token is renewed this long before its end, or after three quarters of a short life. */
const BEFORE_END_MS = 60_000
/** When a service does not say how long a token holds. A 401 renews it in any case. */
const USUAL_LIFE_S = 3_600

/** The service answered, and gave no token. */
export class TokenRefused extends CallFailure {
  constructor(
    /** What the person agreed to does not hold any more: they have to sign in there again. Otherwise the settings and the service do not fit together. */
    readonly isOver: boolean,
    message: string,
    /** Whether another secret of the client can change it. */
    readonly isOfClient = !isOver,
    /** The word of the service (RFC 6749, 5.2). */
    readonly word: string | null = null,
  ) {
    super('not_sent', SIGN_IN_NEEDED, message)
  }
}

/**
 * The words of the services for "sign in again" (#1520). RFC 6749 has only the first one.
 *
 * - Microsoft Entra: another factor, a new password or a new rule of the company.
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow (read on 25 December 2026)
 * - GitHub, with the status 200:
 *   https://docs.github.com/en/apps/oauth-apps/maintaining-oauth-apps/troubleshooting-oauth-app-access-token-request-errors
 */
const OVER: ReadonlySet<string> = new Set(['invalid_grant', 'interaction_required', 'login_required', 'consent_required', 'bad_refresh_token', 'bad_verification_code'])

/** ServiceNow says 401 `server_error` with "access_denied" to a refresh token that is over, and to a wrong secret of the client alike. */
const saysNoToAnyone = (status: number, error: string | null): boolean => status === 401 && (error === 'server_error' || error === 'access_denied')

/**
 * To a renewal, which names no scope, this word can only mean what the person agreed to. Keycloak says it when the client asks for more than
 * that by now ("Client no longer has requested consent from user"). For a person who has just agreed, it means the settings.
 */
const wantsMore = (error: string | null): boolean => error === 'invalid_scope'

interface Around { fetch: Fetch; now: () => Date; sign?: Signer; withinMs?: number }

/** An access for a code, for a refresh token, or for the program itself. Where an access is renewed with itself, `refresh` is this access too. */
export async function askForTokens(client: Client, grant: Record<string, string>, around: Around): Promise<GivenTokens> {
  const own = client.settings.renewsItself
  if (own === undefined) return asked(client, grant, around)
  if (grant.grant_type === 'refresh_token') return longAccess(client, own, { token: grant.refresh_token!, isNew: false }, around)
  const { access, scope = null } = await asked(client, grant, around)
  return { ...(await longAccess(client, own, { token: access, isNew: true }, around)), scope }
}

/**
 * An access that is there gets a new end, or becomes a long one (Instagram, Threads, Facebook). It is a question with GET, and the access and the secret stand
 * behind the "?", so its address stands in no message.
 */
async function longAccess({ secret, system }: Client, { change, renew, afterMs }: RenewsItself, { token, isNew }: { token: string; isNew: boolean }, { fetch, now, withinMs = ASK_WITHIN_MS }: Around): Promise<GivenTokens> {
  const { service, failed } = wordsOf(system)
  const [{ url, grant }, at] = [isNew ? change : renew, now()]
  if (isNew && secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs the secret of its client, and none is stored.`)
  const address = new URL(url)
  for (const [name, value] of Object.entries({ grant_type: grant, ...(isNew && { client_secret: secret! }), access_token: token })) address.searchParams.set(name, value)
  const { status, answer } = await heard(address.href, { headers: new Headers({ accept: 'application/json' }) }, { service, failed, fetch, at, withinMs, method: 'GET' })
  const { access_token: access, expires_in: seconds, error } = (typeof answer === 'object' && answer !== null ? answer : {}) as { access_token?: unknown; expires_in?: unknown; error?: { code?: unknown } }
  if (status !== 200) {
    // "190: access token has expired": https://developers.facebook.com/docs/graph-api/guides/error-handling
    const isOver = !isNew && error?.code === ACCESS_IS_OVER
    throw new TokenRefused(isOver, `${service} gives no access (HTTP ${status}). ${isOver ? 'This access is over.' : isNew ? 'The client or its secret in the settings of the connection may be wrong.' : 'It does not renew this one.'}`)
  }
  if (typeof access !== 'string' || !isHeaderValue(access)) throw failed(`${service} gave an answer without an access token that can be used.`)
  const life = Number(seconds)
  const { renewAt, endsAt } = lifeOf(Number.isFinite(life) && life > 0 ? life : USUAL_LIFE_S, at)
  // nobody comes back on the last day of an access. So it gets a new end whenever it is used, once it is old enough for that
  return { access, refresh: access, scope: null, renewAt: Math.min(renewAt, at.getTime() + afterMs), endsAt }
}
/** What Meta says of an access that has ended or was taken back. */
const ACCESS_IS_OVER = 190

const wordsOf = (system: string) => ({
  service: `the service that signs in to ${system}`,
  failed: (message: string, mayPass = false, waitMs: number | null = null) => new CallFailure('not_sent', 'sign_in_not_possible', message, mayPass, waitMs),
})

/** Where a service can put its whole answer, or the answer itself. */
function answerIn(answer: unknown, at: readonly (string | number)[]): unknown {
  const there = at.reduce<unknown>((value, step) => (typeof value === 'object' && value !== null ? (value as Record<string | number, unknown>)[step] : undefined), answer)
  return typeof there === 'object' && there !== null ? there : answer
}

async function asked({ settings, secret, system, proof, isWrong = 'The client, its key, or what "signed" says' }: Client, grant: Record<string, string>, { fetch, now, sign, withinMs = ASK_WITHIN_MS }: Around): Promise<GivenTokens> {
  const { service, failed } = wordsOf(system)
  const { token_url, client_id, issuer, resource } = settings
  if (proof?.as === 'bearer') return withOwnStatement(token_url, proof, { service, failed, fetch, now, withinMs })
  const isOwnGrant = proof?.as === 'grant' || proof?.as === 'saml'
  // whoever brings a signed grant is known by it, unless the settings want the client as well
  const client_in = settings.client_in ?? (proof ? null : 'header')
  const form = new URLSearchParams(proof?.as === 'saml' ? { ...grant, ...proof.beside, client_id, grant_type: SAML_BEARER, assertion: proof.make() } : isOwnGrant ? { ...grant, grant_type: JWT_BEARER, assertion: proof.make() } : grant)
  const headers = new Headers({ accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' })
  if (resource !== undefined) form.set('resource', resource)
  if (client_in === null ? !isOwnGrant : client_in !== 'header') form.set('client_id', client_id)
  if (proof?.as === 'client') {
    form.set('client_assertion_type', JWT_OF_CLIENT)
    form.set('client_assertion', proof.make())
  } else if (client_in === null) {
    // the grant says it all
  } else if (client_in === 'signed') {
    if (!sign || issuer === undefined) throw failed(`The Runtime has no key to sign with at ${service}, or the connection does not name the service.`)
    form.set('client_assertion_type', JWT_OF_CLIENT)
    form.set('client_assertion', sign({ clientId: client_id, issuer }))
  } else if (client_in === 'none' || client_in === 'certificate') {
    // the answer comes back to an address that the service knows, and with a value that only this program has (PKCE). Or the line has shown it
  } else if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${system} needs the secret of its client, and none is stored.`)
  else if (client_in === 'body') form.set('client_secret', secret)
  else headers.set('authorization', `Basic ${Buffer.from(`${encodeURIComponent(client_id)}:${encodeURIComponent(secret)}`).toString('base64')}`)

  const at = now()
  if (settings.asksInJson) headers.set('content-type', 'application/json')
  const body = settings.asksInJson ? JSON.stringify(Object.fromEntries(form)) : form.toString()
  const { status, answer, clock } = await heard(token_url, { headers, body }, { service, failed, fetch, at, withinMs })
  const said = (typeof answer === 'object' && answer !== null ? answerIn(answer, settings.answerAt ?? []) : {}) as Record<string, unknown>
  const { access_token, refresh_token, token_type, expires_in, [settings.rightsIn ?? 'scope']: rights, error } = said
  const scope = Array.isArray(rights) ? rights.join(' ') : rights
  if (status !== 200 || typeof error === 'string') {
    const code = typeof error === 'string' && /^[a-z_]{1,60}$/.test(error) ? error : null
    if (code === 'temporarily_unavailable') throw failed(`${service} says that it cannot answer now (HTTP ${status}, ${code}).`, true)
    // whoever has renewed an access before had the right client, so the access is the likelier reason
    // what the Runtime has signed itself was never given by anybody, so nobody has to sign in again
    const isOver = !isOwnGrant && code !== null && (OVER.has(code) || (grant.grant_type === 'refresh_token' && (saysNoToAnyone(status, code) || wantsMore(code))))
    const why = isOver ? 'This access is over, or was used before.' : isOwnGrant && code === 'consent_required' ? 'The account in the settings of the connection has not agreed over there that this client works in its name.' : proof ? `${isWrong} in the settings of the connection may be wrong.` : 'The client or its secret in the settings of the connection may be wrong.'
    throw new TokenRefused(isOver, `${service} gives no access (HTTP ${status}${code === null ? '' : `, ${code}`}). ${why}${proof ? clock : ''}`, isOwnGrant || code === null || !OVER.has(code), code)
  }
  if (typeof access_token !== 'string' || !isHeaderValue(access_token) || (token_type !== undefined && String(token_type).toLowerCase() !== 'bearer')) throw failed(`${service} gave an answer without an access token that can be used.`)
  // some services write the number as a text
  const seconds = Number(expires_in ?? USUAL_LIFE_S)
  return { access: access_token, refresh: typeof refresh_token === 'string' && refresh_token !== '' ? refresh_token : null, scope: typeof scope === 'string' ? scope : null, ...lifeOf(Number.isFinite(seconds) ? Math.max(0, seconds) : USUAL_LIFE_S, at), ...((expires_in ?? null) === null && { isEndGuessed: true }) }
}

interface Asking {
  service: string
  failed(message: string, mayPass?: boolean, waitMs?: number | null): CallFailure
  fetch: Fetch
  withinMs: number
  /** Without it, POST. */
  method?: 'GET' | 'POST'
}
/** What the service answers, whatever it is. `clock`: how far its clock is from ours, for a statement that holds only for a while. */
async function heard(address: string, request: { headers: Headers; body?: string }, { service, failed, fetch, at, withinMs, method = 'POST' }: Asking & { at: Date }): Promise<{ status: number; answer: unknown; clock: string }> {
  try {
    const { status, headers, body } = await fetch(address, { method, ...request, redirect: 'manual', signal: AbortSignal.timeout(withinMs) })
    if (status === 429 || status >= 500) {
      await body?.cancel()
      throw failed(`${service} has a problem (HTTP ${status}).`, true, retryAfterOf(headers, at))
    }
    let text = ''
    for await (const part of textOf(body, { maxBytes: MOST_BYTES, system: service })) text += part
    return { status, answer: readJson(text), clock: clockWords(headers, at) }
  } catch (error) {
    const failure = error instanceof CallFailure ? error : networkFailure(error, service)
    // whatever became of this question, the call itself has not left
    throw failure.kind === 'not_sent' ? failure : failed(failure.message, failure.mayPass)
  }
}

/** The statement of an installed app stands in the header, and nothing in the body: the service knows from the address whom the app wants to be. */
async function withOwnStatement(address: string, { make, answer: places }: { make(): string; answer: OwnAnswer }, { service, failed, fetch, now, withinMs }: Asking & { now: () => Date }): Promise<GivenTokens> {
  const at = now()
  const headers = new Headers({ accept: 'application/json', authorization: `Bearer ${make()}` })
  const { status, answer, clock } = await heard(address, { headers }, { service, failed, fetch, at, withinMs })
  // 404 is what it says of an account that is not there, or that does not have this app any more
  if (status < 200 || status >= 300) throw new TokenRefused(false, `${service} gives no access (HTTP ${status}). ${status === 404 ? 'The "user" in the settings of the connection may be wrong, or the app is not installed there any more.' : 'The client or its key may be wrong, or the app may not work there now.'}${clock}`, true)
  const [access, ends] = [places.token(answer), Date.parse(String(places.endsAt(answer)))]
  if (typeof access !== 'string' || !isHeaderValue(access)) throw failed(`${service} gave an answer without an access token that can be used.`)
  return { access, refresh: null, scope: null, ...lifeOf(Number.isNaN(ends) ? USUAL_LIFE_S : Math.max(0, (ends - at.getTime()) / 1000), at) }
}

/** When a token that holds for so many seconds is renewed, and when it ends. */
export function lifeOf(seconds: number, at: Date): Pick<GivenTokens, 'renewAt' | 'endsAt'> {
  const life = seconds * 1000
  return { renewAt: at.getTime() + Math.max(life - BEFORE_END_MS, life * 0.75), endsAt: at.getTime() + life }
}
/** A token that holds until the system refuses it. */
export const UNTIL_REFUSED: Pick<GivenTokens, 'renewAt' | 'endsAt'> = { renewAt: Number.MAX_SAFE_INTEGER, endsAt: Number.MAX_SAFE_INTEGER }
