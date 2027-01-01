/**
 * The company's sign-in service, by OpenID Connect: the authorization code flow with PKCE. The Runtime asks it who somebody is and in
 * which groups they are, at the sign-in and again every few minutes while they are signed in.
 *
 * Two kinds of errors: `ServiceDown`, when it does not answer, and `SignInRefused`, when it answers and says no, or says something that
 * cannot be right. Neither has a token or the text of an answer in it.
 */
import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet, type JWTPayload } from 'jose'
import { z } from 'zod'
import { directoryIdOf } from '@nexgile/agent-runtime/channels/teams'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { whyHeldBack, wholeText } from '@nexgile/agent-runtime/http'
import { startOf } from '@nexgile/agent-spec/cut'
import type { SignInSettings } from '../settings.ts'

/** How long an answer of the service may take. */
const ANSWER_MS = 10_000
/** The keys of a large service and what it says about a person have some KB. */
const MOST_BYTES = 4_000_000
/** Its addresses and keys are read again after this time, and keys at once when a token names one that is not there. */
const KEEP_MS = 3_600_000
/** Signatures with a public key alone. With a shared secret, everybody who knows it could write a token. */
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA']
const MOST_GROUPS = 5000
/** Anybody can send a token with a key that nobody knows. The service is asked for new ones this often because of it, and no more. */
const NEW_KEYS_MS = 60_000
/** So much later a token still counts, because clocks differ. */
export const CLOCKS_DIFFER_S = 60
/** What a signed token can be besides one for access. A token of another kind was not made to be shown to others. */
const OTHER_TOKENS = ['ID', 'Refresh', 'Offline', 'Logout']
const ACCESS_TOKEN_TYPES = [undefined, 'JWT', 'AT+JWT', 'APPLICATION/AT+JWT']

export class ServiceDown extends Error {
  override readonly name = 'ServiceDown'
}

export type RefusedCode =
  /** The person said no, or the service does not let them in. */
  | 'denied'
  /** The code or the refresh token does not hold (any more). */
  | 'ended'
  /** As `ended`, and the service says that it is because somebody has closed the account. */
  | 'closed'
  /** The client id, its secret or the address of this Runtime is not what the service knows. */
  | 'wrong_client'
  /** A token that this Runtime cannot trust. */
  | 'bad_token'

export class SignInRefused extends Error {
  override readonly name = 'SignInRefused'
  constructor(
    readonly code: RefusedCode,
    message: string,
  ) {
    super(message)
  }
}

/** What the service says about a person. */
export interface Identity {
  subject: string
  name: string
  /** The address, when the service says that it is verified, or the settings trust it. It can give roles. */
  email: string | null
  groups: string[]
  /** The service has named the groups, also when there are none. Otherwise it was not asked for them in its own way (docs/agents/runtime.md). */
  namesGroups: boolean
  /** The service left the groups out because there are too many (Microsoft Entra ID does from 200 on). */
  groupsLeftOut: boolean
  /** The number in the directory of Microsoft Entra, `<tenant>/<object>`: a chat program of Microsoft names people with it (docs/agents/teams-channel.md). */
  directoryId?: string
  refreshToken: string | null
}

const Discovery = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  userinfo_endpoint: z.url().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
})
type Discovery = z.output<typeof Discovery>
const Tokens = z.object({ access_token: z.string().optional(), id_token: z.string().optional(), refresh_token: z.string().optional() })
type Tokens = z.output<typeof Tokens>
const Refusal = z.object({ error: z.string(), error_description: z.string().optional().catch(undefined), error_codes: z.array(z.number()).optional().catch(undefined) })

/** Microsoft Entra ID: the account is disabled, or is not in the directory any more. */
const ENTRA_CLOSED = [50057, 50034]
/** Microsoft Entra ID: the time of the client secret is over. */
const ENTRA_SECRET_ENDED = 7000222
/**
 * Whether a refused renewal says that the account is closed. OAuth has no word for it, so only the services that say it in their own way are
 * known here: Keycloak and Entra ID. A deleted account is, for Keycloak, a session that has ended. The words are a hint and no more: whoever
 * can sign in is not closed.
 */
const saysClosed = ({ error, error_description, error_codes }: z.output<typeof Refusal>): boolean =>
  error === 'invalid_grant' && (error_description === 'User disabled' || (error_codes?.some((code) => ENTRA_CLOSED.includes(code)) ?? false))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A claim by its name, or by its way: Keycloak has the roles in `realm_access.roles`. */
function claimOf(claims: Record<string, unknown>, name: string): unknown {
  if (Object.hasOwn(claims, name)) return claims[name]
  let value: unknown = claims
  for (const part of name.split('.')) {
    if (!isObject(value) || !Object.hasOwn(value, part)) return undefined
    value = value[part]
  }
  return value
}

/** Whom an access token stands for (OPN-4). */
export interface ProvenProgram {
  /** The name that the service has for the program which got the token. */
  client: string
  /** Null: the program came for itself. */
  person: { subject: string; directoryId: string | null } | null
  endsAt: Date
}

/**
 * Whether a program got this token for itself. There is no word for it in the standards: RFC 9068 says that `sub` then names the program, and the
 * others are what Entra ID, Auth0 and Keycloak do. Whatever does not say so clearly counts as the token of a person, and that person has to be known here.
 */
function isOwnToken({ sub, oid, scp, idtyp, gty, preferred_username, sid, session_state }: JWTPayload, client: string): boolean {
  if (sub === client || sub === `${client}@clients` || idtyp === 'app' || gty === 'client-credentials') return true
  if (oid !== undefined && oid === sub && scp === undefined && idtyp === undefined) return true
  // a person who took such a name for themselves has a session
  return preferred_username === `service-account-${client.toLowerCase()}` && sid === undefined && session_state === undefined
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export class SignInService {
  private discovery: { value: Discovery; at: number } | null = null
  private keys: { value: JSONWebKeySet; at: number } | null = null
  private newKeysAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly settings: SignInSettings,
    private readonly options: { clock: Clock; fetch: Fetch; redirectUri: string },
  ) {}

  private now(): number {
    return this.options.clock.now().getTime()
  }

  /** The answer as JSON and its status. Any answer from 500 on, and none, is `ServiceDown`. */
  private async ask(url: string, what: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
    let response: Response
    let text: string
    try {
      response = await this.options.fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(ANSWER_MS), headers: { accept: 'application/json', ...init.headers } })
      text = await wholeText(response, MOST_BYTES)
    } catch (err) {
      throw new ServiceDown(whyHeldBack(err, `the sign-in service (${what})`) ?? `The sign-in service does not answer (${what}).`, { cause: err })
    }
    if (response.status >= 500 || response.status === 429) throw new ServiceDown(`The sign-in service answers with ${response.status} (${what}).`)
    try {
      return { status: response.status, body: JSON.parse(text) }
    } catch {
      return { status: response.status, body: null }
    }
  }

  private async find(): Promise<Discovery> {
    if (this.discovery && this.now() - this.discovery.at < KEEP_MS) return this.discovery.value
    try {
      const { status, body } = await this.ask(`${this.settings.issuer}/.well-known/openid-configuration`, 'its description')
      const read = Discovery.safeParse(body)
      if (status !== 200 || !read.success) throw new ServiceDown('The address of the sign-in service does not have the description of one.')
      // whoever answers there must say that they are the one of the settings
      if (read.data.issuer.replace(/\/+$/, '') !== this.settings.issuer) throw new ServiceDown('The sign-in service says that its issuer is another one than the settings have.')
      this.discovery = { value: read.data, at: this.now() }
    } catch (err) {
      // the old description is better than none
      if (!this.discovery) throw err
    }
    return this.discovery.value
  }

  private async keySet(again: boolean): Promise<JSONWebKeySet> {
    if (!again && this.keys && this.now() - this.keys.at < KEEP_MS) return this.keys.value
    const { jwks_uri } = await this.find()
    const { status, body } = await this.ask(jwks_uri, 'its keys')
    if (status !== 200 || !isObject(body) || !Array.isArray(body.keys)) throw new ServiceDown('The sign-in service does not give its keys.')
    this.keys = { value: body as unknown as JSONWebKeySet, at: this.now() }
    return this.keys.value
  }

  /** What a token says that the service has signed for `audience`. `fromAnybody`: whoever sent it did not get it from here. */
  private async signed(token: string, { audience, fromAnybody }: { audience: string; fromAnybody: boolean }): Promise<JWTPayload> {
    const { issuer } = await this.find()
    const check = async (keys: JSONWebKeySet) =>
      (await jwtVerify(token, createLocalJWKSet(keys), { issuer, audience, algorithms: ALGORITHMS, clockTolerance: CLOCKS_DIFFER_S, currentDate: new Date(this.now()), requiredClaims: ['sub', 'exp', 'iat'] })).payload
    let claims: JWTPayload
    try {
      const keys = await this.keySet(false)
      claims = await check(keys).catch(async (err: unknown) => {
        // a key that is new since the last look
        if (!(err instanceof errors.JWKSNoMatchingKey) || (fromAnybody && this.now() - this.newKeysAt < NEW_KEYS_MS)) throw err
        if (fromAnybody) this.newKeysAt = this.now()
        return check(await this.keySet(true))
      })
    } catch (err) {
      if (err instanceof ServiceDown) throw err
      throw new SignInRefused('bad_token', `The token of the sign-in service cannot be trusted (${err instanceof errors.JOSEError ? err.code : 'unknown error'}).`)
    }
    if (!claims.sub || claims.sub.length > 255) throw new SignInRefused('bad_token', 'The sign-in service does not say who this is.')
    return claims
  }

  private async verify(token: string, nonce: string | null): Promise<JWTPayload> {
    const claims = await this.signed(token, { audience: this.settings.clientId, fromAnybody: false })
    if (nonce !== null && claims.nonce !== nonce) throw new SignInRefused('bad_token', 'The token of the sign-in service belongs to another sign-in.')
    // a token for several clients has to name the one that asked for it
    if (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== this.settings.clientId) throw new SignInRefused('bad_token', 'The token of the sign-in service was made for another program.')
    return claims
  }

  /** Whether programs can come with a token of the service, and where they get one. Null: the settings do not say so, or the service was not there yet. */
  async forPrograms(): Promise<{ tokenUrl: string; scopes: readonly string[]; describedAt: string } | null> {
    const { programs, issuer } = this.settings
    if (!programs) return null
    try {
      return { tokenUrl: (await this.find()).token_endpoint, scopes: programs.scopes, describedAt: `${issuer}/.well-known/openid-configuration` }
    } catch (err) {
      if (err instanceof ServiceDown) return null
      throw err
    }
  }

  /** Who stands behind an access token that a program has brought. `SignInRefused`: it was not made for this Runtime, or it does not hold. */
  async programOf(token: string): Promise<ProvenProgram> {
    const { programs } = this.settings
    if (!programs) throw new SignInRefused('bad_token', 'This Runtime takes no token of the sign-in service.')
    const claims = await this.signed(token, { audience: programs.audience, fromAnybody: true })
    const { azp, appid, client_id, cid, typ, cnf, nonce, at_hash, c_hash, sub, tid, oid } = claims
    const kind = (JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8')) as { typ?: unknown }).typ
    const isForAccess = ACCESS_TOKEN_TYPES.includes(typeof kind === 'string' ? kind.toUpperCase() : (kind as undefined)) && !OTHER_TOKENS.includes(typ as string) && [nonce, at_hash, c_hash].every((one) => one === undefined)
    if (!isForAccess) throw new SignInRefused('bad_token', 'This is a token of the sign-in service, but none for access.')
    // whoever stole such a token could not use it where the proof beside it is looked at, and here nobody looks at it
    if (cnf !== undefined) throw new SignInRefused('bad_token', 'This token only holds together with a proof, which this Runtime does not take.')
    const client = [azp, appid, client_id, cid].find((one): one is string => typeof one === 'string' && one !== '' && one.length <= 300)
    if (client === undefined) throw new SignInRefused('bad_token', 'This token does not say which program got it.')
    const directoryId = typeof tid === 'string' && typeof oid === 'string' && oid !== '' && this.isTenant(tid) ? directoryIdOf(tid, oid) : null
    return { client, person: isOwnToken(claims, client) ? null : { subject: sub!, directoryId }, endsAt: new Date((claims.exp! + CLOCKS_DIFFER_S) * 1000) }
  }

  /** Only a service that signs for this one tenant can say who somebody is in it: https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference */
  private isTenant(tid: string): boolean {
    return new URL(this.settings.issuer).pathname.split('/').includes(tid)
  }

  private async tokens(form: Record<string, string>): Promise<Tokens> {
    const discovery = await this.find()
    const { clientId, clientSecret } = this.settings
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' }
    const body = new URLSearchParams(form)
    const ways = discovery.token_endpoint_auth_methods_supported ?? ['client_secret_basic']
    if (clientSecret === null) body.set('client_id', clientId)
    else if (!ways.includes('client_secret_basic') && ways.includes('client_secret_post')) {
      body.set('client_id', clientId)
      body.set('client_secret', clientSecret)
    } else {
      // RFC 6749, 2.3.1: both are encoded as in a form before they are joined
      const encode = (text: string) => encodeURIComponent(text).replace(/%20/g, '+')
      headers.authorization = `Basic ${Buffer.from(`${encode(clientId)}:${encode(clientSecret)}`).toString('base64')}`
    }
    const { status, body: answer } = await this.ask(discovery.token_endpoint, 'a token', { method: 'POST', headers, body: body.toString() })
    if (status !== 200) {
      const refusal = Refusal.safeParse(answer).data
      const error = refusal?.error
      if (error === 'temporarily_unavailable' || error === 'server_error') throw new ServiceDown('The sign-in service says that it cannot answer now.')
      if (error === 'invalid_client' || error === 'unauthorized_client' || status === 401) throw new SignInRefused('wrong_client', refusal?.error_codes?.includes(ENTRA_SECRET_ENDED) ? 'The client secret of this Runtime has ended at the sign-in service. Make a new one there, and put it in the place of signIn.clientSecret.' : 'The sign-in service does not know this Runtime by its client id and secret. The secret may have ended there.')
      if (refusal && form.grant_type === 'refresh_token' && saysClosed(refusal)) throw new SignInRefused('closed', 'The account is closed at the sign-in service.')
      // a renewal names no scope: Keycloak says so when this program asks for more by now than the person agreed to
      const wantsMore = form.grant_type === 'refresh_token' && error === 'invalid_scope'
      if (wantsMore || error === 'invalid_grant' || error === 'interaction_required' || error === 'login_required' || error === 'consent_required') throw new SignInRefused('ended', 'The sign-in has ended, or was used before.')
      throw new SignInRefused('wrong_client', `The sign-in service refuses the request of this Runtime (${status}).`)
    }
    const read = Tokens.safeParse(answer)
    if (!read.success) throw new SignInRefused('bad_token', 'The sign-in service answered without a token.')
    return read.data
  }

  /** The service's page about the person. Null: it has none, does not answer this token, or speaks of somebody else. */
  private async page(accessToken: string | undefined, subject: string): Promise<Record<string, unknown> | null> {
    const { userinfo_endpoint } = await this.find()
    if (!accessToken || !userinfo_endpoint) return null
    const { status, body } = await this.ask(userinfo_endpoint, 'the person', { headers: { authorization: `Bearer ${accessToken}` } })
    return status === 200 && isObject(body) && body.sub === subject ? body : null
  }

  private identity(all: Record<string, unknown> & { sub: string }, refreshToken: string | null): Identity {
    const { groupsClaim, trustAddresses } = this.settings
    const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? startOf(value.trim(), 300) : null)
    const given = claimOf(all, groupsClaim)
    const groups = (Array.isArray(given) ? given : [given]).filter((group): group is string => typeof group === 'string' && group !== '')
    const names = all._claim_names
    const { tid, oid } = all
    const verified = all.email_verified === true || all.email_verified === 'true'
    const email = text(all.email) ?? (trustAddresses ? text(all.preferred_username) : null)
    return {
      subject: all.sub,
      name: text(all.name) ?? text(all.preferred_username) ?? text(all.email) ?? all.sub,
      email: email !== null && /^[^\s@]+@[^\s@]+$/.test(email) && (verified || trustAddresses) ? email : null,
      groups: [...new Set(groups)].slice(0, MOST_GROUPS),
      namesGroups: given !== undefined,
      groupsLeftOut: groups.length > MOST_GROUPS || (given === undefined && ((isObject(names) && groupsClaim in names) || all.hasgroups === true)),
      ...(typeof tid === 'string' && typeof oid === 'string' && oid !== '' && this.isTenant(tid) && { directoryId: directoryIdOf(tid, oid) }),
      refreshToken,
    }
  }

  /** Where the browser goes to sign in. `again`: the service asks who it is, also when somebody is signed in there (OpenID Connect Core 1.0, 3.1.2.1). */
  async begin(attempt: { state: string; nonce: string; challenge: string; again?: boolean }): Promise<string> {
    const { authorization_endpoint } = await this.find()
    const url = new URL(authorization_endpoint)
    const fixed = { response_type: 'code', client_id: this.settings.clientId, redirect_uri: this.options.redirectUri, scope: this.settings.scopes.join(' '), state: attempt.state, nonce: attempt.nonce, code_challenge: attempt.challenge, code_challenge_method: 'S256' }
    for (const [name, value] of Object.entries({ ...this.settings.parameters, ...fixed, ...(attempt.again && { prompt: 'login' }) })) url.searchParams.set(name, value)
    return url.toString()
  }

  /** What the signed token says; for what it lacks, what the page about the person says. */
  private async about(claims: JWTPayload, accessToken: string | undefined): Promise<Record<string, unknown> & { sub: string }> {
    const lacks = claimOf(claims, this.settings.groupsClaim) === undefined || claims.email === undefined
    return { ...(lacks ? await this.page(accessToken, claims.sub!) : null), ...claims, sub: claims.sub! }
  }

  /** The person of the code that the browser brought back. */
  async complete(input: { code: string; verifier: string; nonce: string }): Promise<Identity> {
    const tokens = await this.tokens({ grant_type: 'authorization_code', code: input.code, redirect_uri: this.options.redirectUri, code_verifier: input.verifier })
    if (!tokens.id_token) throw new SignInRefused('bad_token', 'The sign-in service answered without a token about the person.')
    return this.identity(await this.about(await this.verify(tokens.id_token, input.nonce), tokens.access_token), tokens.refresh_token ?? null)
  }

  /** The person as they are now. `SignInRefused`: the service does not let them on, or does not say who they are. */
  async again(refreshToken: string, subject: string): Promise<Identity> {
    const tokens = await this.tokens({ grant_type: 'refresh_token', refresh_token: refreshToken })
    let all: (Record<string, unknown> & { sub: string }) | null
    if (tokens.id_token) {
      const claims = await this.verify(tokens.id_token, null)
      if (claims.sub !== subject) throw new SignInRefused('bad_token', 'The sign-in service speaks of another person than before.')
      all = await this.about(claims, tokens.access_token)
    } else {
      // a service may leave the token about the person out here; then its page has to say it
      const page = await this.page(tokens.access_token, subject)
      all = page && { ...page, sub: subject }
    }
    if (!all) throw new SignInRefused('ended', 'The sign-in service does not say any more who this is.')
    return this.identity(all, tokens.refresh_token ?? refreshToken)
  }
}
