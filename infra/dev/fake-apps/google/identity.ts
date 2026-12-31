/**
 * The sign-in of the made-up Google (BAS-3, #1982): a person agrees on a page (OAuth 2.0 for web servers), and the service
 * account of the app speaks for named people of the company (domain-wide delegation).
 *
 * - https://developers.google.com/identity/protocols/oauth2/web-server
 * - https://developers.google.com/identity/protocols/oauth2/service-account
 * - https://developers.google.com/identity/protocols/oauth2 (when a refresh token ends)
 * - https://developers.google.com/identity/openid-connect/openid-connect
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto'
import { BadCommand, formOf, onlyFields, PEOPLE, personOf, type Answer, type AppCall, type Around, type Command, type Input, type Person, type Refusal } from '../core.ts'
import { agreedAs, backTo, clientOf, escapeHtml, Grants, html, isLoopback, jwkOf, jwtOf, keys, readJwt, signedBy, type Grant } from '../oauth.ts'
import { accountIn, accountOf, DEV_GOOGLE, inCompany, SERVICE, type Account } from './accounts.ts'
import { ALL_SCOPES, scopeNamed } from './scopes.ts'

export const ACCOUNTS_HOST = 'accounts.google.com'
export const TOKEN_HOST = 'oauth2.googleapis.com'
export const USER_HOST = 'openidconnect.googleapis.com'

const WEB = 'https://developers.google.com/identity/protocols/oauth2/web-server'
const SERVER = 'https://developers.google.com/identity/protocols/oauth2/service-account'
const LASTS = 3599
/** "The refresh token has not been used for six months." */
const REFRESH_LASTS = 180 * 86_400
/** "a refresh token expiring in 7 days" while the app is only being tested. */
const TESTING_LASTS = 7 * 86_400 - 1
/** "There is currently a limit of 100 refresh tokens per Google Account per OAuth 2.0 client ID." */
const MOST_REFRESH = 100

class SignInError extends Error {
  constructor(readonly error: string, text: string, readonly status = 400) {
    super(text)
  }
}

/** Whose rights a token has. */
export interface Asker { account: Account; scopes: readonly string[]; service: boolean }
export interface Identity {
  handle(call: AppCall): Promise<Answer>
  /** Who asks with this token, or why it is refused. */
  look(token: string | null): Asker | 'missing' | 'unknown' | 'expired'
  /** The token ends now. */
  end(token: string | null): void
  /** Whether the person is still in the company. */
  isThere(account: Account): boolean
  /** The access of a person, for a test that runs for them, as if they had agreed to everything that the administrator allows. */
  account(person: Person): Record<string, unknown>
  refuse(error: string, text: string, status?: number): Answer
  readonly commands: Record<string, Command>
  state(): unknown
  signIns(): unknown
  reset(): void
}

export function createIdentity(around: Around, whenGone: (account: Account) => void): Identity {
  let grants = new Grants(around.now)
  let lasts = LASTS
  /** What a person agreed to, by key, and whether a refresh token was given for it already. */
  let agreed = new Map<string, { scopes: Set<string>; refresh: boolean }>()
  let serviceKeys = new Map<string, KeyObject>()
  /** What an administrator entered for the service account under "Domain-wide delegation". */
  let delegated = new Set<string>()
  let disabled = false
  let testing = false
  /** "Internal": only accounts of the company can use the app. */
  let internal = true
  /** What an administrator forbids to this app. */
  let forbidden = new Set<string>()
  let gone = new Set<string>()
  const seconds = () => Math.floor(around.now().getTime() / 1000)
  const issuer = () => around.at(ACCOUNTS_HOST)
  const tokenUri = () => `${around.at(TOKEN_HOST)}/token`

  const refuse = (error: string, text: string, status = 400): Answer => ({ status, headers: { 'cache-control': 'no-store', pragma: 'no-cache' }, body: { error, error_description: text } })
  const asked = (text: string): string[] => {
    const names = [...new Set(text.split(' ').filter(s => s !== ''))]
    const known = names.map(name => scopeNamed(name))
    const invalid = names.filter((_, i) => known[i] === null)
    if (invalid.length > 0) throw new SignInError('invalid_scope', `Some requested scopes were invalid. {valid=[${names.filter(n => !invalid.includes(n)).join(', ')}], invalid=[${invalid.join(', ').slice(0, 300)}]}`)
    return [...new Set(known as string[])]
  }

  // ── Tokens ────────────────────────────────────────────────────────────────────────────────────────────────────────

  const newAccess = () => `made-up-google-access-${randomBytes(24).toString('base64url')}`
  const accountOfGrant = (grant: Grant): Account => accountOf(grant.audience)!
  const idToken = (person: Person) => {
    const account = accountOf(person.email)!
    const [given, ...rest] = person.name.split(' ')
    const domain = person.outside ? {} : { hd: person.email.split('@')[1] }
    return jwtOf(keys().right, { iss: issuer(), azp: DEV_GOOGLE.client.clientId, aud: DEV_GOOGLE.client.clientId, sub: account.id, ...domain, email: person.email, email_verified: true, name: person.name, given_name: given, family_name: rest.join(' '), iat: seconds(), exp: seconds() + 3600 })
  }
  function given(grant: Grant, refresh: boolean): Answer {
    const more = refresh ? { refresh_token: refreshToken(grant), ...(testing ? { refresh_token_expires_in: TESTING_LASTS } : {}) } : {}
    return {
      status: 200,
      headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
      body: { access_token: grants.issue(newAccess(), grant, lasts), expires_in: lasts, scope: grant.scopes.join(' '), token_type: 'Bearer', ...(grant.scopes.includes('openid') && grant.person ? { id_token: idToken(grant.person) } : {}), ...more },
    }
  }
  function refreshToken(grant: Grant): string {
    const token = grants.issueRefresh('made-up-google-refresh-', grant, testing ? TESTING_LASTS : REFRESH_LASTS)
    // "If the limit is reached, creating a new refresh token automatically invalidates the oldest refresh token without warning."
    const live = [...grants.refresh.values()].filter(t => !t.ended && !t.grant.ended && t.grant.person?.key === grant.person?.key)
    for (const old of live.slice(0, Math.max(0, live.length - MOST_REFRESH))) old.ended = true
    return token
  }
  /** Everything that the person gave to the app ends. */
  function takeBack(person: Person): number {
    agreed.delete(person.key)
    const live = [...grants.access.values(), ...grants.refresh.values()].filter(t => !t.ended && !t.grant.ended && t.grant.person?.key === person.key && t.grant.proof !== 'certificate')
    for (const token of live) token.grant.ended = true
    return live.length
  }

  // ── A person agrees ───────────────────────────────────────────────────────────────────────────────────────────────

  /** What the app could not be sent back to stands on a page of Google. */
  const page = (error: SignInError) => html(error.status, `Error ${error.status}: ${error.error}`, `<h1>Access blocked: Nexgile Agents’ request is invalid</h1><p>${escapeHtml(error.message)}</p><p>Error ${error.status}: ${error.error}</p>`)
  /** One box for each scope, all of them ticked: "granular permissions". */
  function agree(call: AppCall, scopes: readonly string[]): Answer {
    const hidden = [...call.query].filter(([name]) => !['as', 'give', 'choose'].includes(name)).map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    const boxes = scopes.map(s => `<li><label><input type="checkbox" name="give" value="${escapeHtml(s)}" checked> <code>${escapeHtml(s)}</code></label></li>`)
    const people = PEOPLE.map(p => `<li><button name="as" value="${p.key}">${escapeHtml(p.name)}</button> (${escapeHtml(p.email)})</li>`)
    return html(200, 'Sign in with Google', `<h1>Sign in with Google</h1><p><strong>Nexgile Agents</strong> wants access to your Google Account. This is a made-up sign-in: nobody here is real, and there is no password.</p><form method="get">${hidden.join('')}<input type="hidden" name="choose" value="1"><p>Take out what the app shall not do:</p><ul>${boxes.join('')}</ul><h2>Continue as</h2><ul>${people.join('')}</ul><p><button name="as" value="">Cancel</button></p></form>`)
  }
  function authorize(call: AppCall): Answer {
    const q = call.query
    const redirectUri = q.get('redirect_uri') ?? ''
    let scopes: string[]
    try {
      if (!q.get('client_id')) throw new SignInError('invalid_request', 'Missing required parameter: client_id')
      if (q.get('client_id') !== DEV_GOOGLE.client.clientId) throw new SignInError('invalid_client', 'The OAuth client was not found.', 401)
      if (redirectUri === '') throw new SignInError('invalid_request', 'Missing required parameter: redirect_uri')
      if (!isLoopback(redirectUri)) throw new SignInError('redirect_uri_mismatch', `You can't sign in to this app because it doesn't comply with Google's OAuth 2.0 policy. If you're the app developer, register the redirect URI in the Google Cloud Console. Request details: redirect_uri=${redirectUri.slice(0, 200)}`)
      if (!q.get('response_type')) throw new SignInError('invalid_request', 'Missing required parameter: response_type')
      if (q.get('response_type') !== 'code') throw new SignInError('unsupported_response_type', `Invalid response_type: ${q.get('response_type')!.slice(0, 40)}`)
      if (!q.get('scope')) throw new SignInError('invalid_request', 'Missing required parameter: scope')
      scopes = asked(q.get('scope')!)
      if (!['online', 'offline', null].includes(q.get('access_type'))) throw new SignInError('invalid_request', `Invalid parameter value for access_type: ${q.get('access_type')!.slice(0, 40)}`)
      const prompts = (q.get('prompt') ?? '').split(' ').filter(p => p !== '')
      if (prompts.some(p => !['none', 'consent', 'select_account'].includes(p)) || (prompts.includes('none') && prompts.length > 1)) throw new SignInError('invalid_request', `Invalid parameter value for prompt: ${q.get('prompt')!.slice(0, 40)}`)
      const challenge = q.get('code_challenge')
      if (challenge !== null && (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(challenge))) throw new SignInError('invalid_request', 'code_challenge_method is S256, and code_challenge the SHA-256 in base64url.')
      if (scopes.some(s => forbidden.has(s))) throw new SignInError('admin_policy_enforced', "The Google Account is unable to authorize one or more scopes requested due to the policies of its Google Workspace administrator.")
    } catch (error) {
      if (error instanceof SignInError) return page(error)
      throw error
    }
    const back = (fields: Record<string, string | null>) => backTo(redirectUri, { state: q.get('state'), ...fields })
    const as = agreedAs(call)
    if (q.get('prompt') === 'none') {
      const hint = accountOf(q.get('login_hint') ?? '')?.person
      const held = hint ? agreed.get(hint.key) : undefined
      if (!hint) return back({ error: 'login_required' })
      if (!held || scopes.some(s => !held.scopes.has(s))) return back({ error: 'consent_required' })
      return code(hint, scopes)
    }
    if (as === null) return agree(call, scopes)
    if (as === 'denied') return back({ error: 'access_denied' })
    // "users can grant or deny each scope separately": the app reads in the answer which ones it got
    const kept = q.get('choose') === '1' || q.has('give') ? scopes.filter(s => q.getAll('give').some(g => scopeNamed(g) === s)) : scopes
    if (kept.length === 0) return back({ error: 'access_denied' })
    return code(as, kept)

    function code(person: Person, scopes: readonly string[]): Answer {
      if (gone.has(person.email)) return page(new SignInError('deleted_account', 'Your account has been deleted.', 403))
      if (person.outside && internal) return page(new SignInError('org_internal', 'Nexgile Agents is restricted to users within its organization.', 403))
      const before = agreed.get(person.key)
      const all = q.get('include_granted_scopes') === 'true' ? [...new Set([...(before?.scopes ?? []), ...scopes])] : [...scopes]
      // "The refresh_token is only returned on the first authorization", or when the person is asked again
      const wantsRefresh = q.get('access_type') === 'offline' && (before?.refresh !== true || (q.get('prompt') ?? '').split(' ').includes('consent'))
      agreed.set(person.key, { scopes: new Set([...(before?.scopes ?? []), ...scopes]), refresh: before?.refresh === true || wantsRefresh })
      const grant = grants.grant({ clientId: DEV_GOOGLE.client.clientId, person, scopes: all, audience: person.email, proof: wantsRefresh ? 'secret' : 'none' })
      const text = grants.code('made-up-google-code-', grant, { redirectUri, challenge: q.get('code_challenge'), seconds: 600 })
      return back({ code: text, scope: all.join(' '), authuser: '0', hd: person.outside ? null : person.email.split('@')[1]!, prompt: q.get('prompt') ?? 'consent' })
    }
  }

  // ── The app asks for a token ──────────────────────────────────────────────────────────────────────────────────────

  async function token(call: AppCall): Promise<Answer> {
    if (call.method !== 'POST') return { status: 404, headers: { 'content-type': 'text/html; charset=UTF-8' }, body: '<!DOCTYPE html><title>Error 404 (Not Found)!!1</title>' }
    const form = await formOf(call)
    const field = (name: string) => (typeof form?.get(name) === 'string' && form.get(name) !== '' ? (form.get(name) as string) : undefined)
    const type = field('grant_type')
    if (!form || type === undefined) throw new SignInError('invalid_request', 'Missing required parameter: grant_type')
    if (type === 'urn:ietf:params:oauth:grant-type:jwt-bearer') return ofService(field('assertion'))
    if (type !== 'authorization_code' && type !== 'refresh_token') throw new SignInError('unsupported_grant_type', `Invalid grant_type: ${type.slice(0, 100)}`)

    const client = clientOf(call, form)
    if (client.id === '') throw new SignInError('invalid_request', 'Could not determine client ID from request.')
    if (client.id !== DEV_GOOGLE.client.clientId) throw new SignInError('invalid_client', 'The OAuth client was not found.', 401)
    if (!client.secret) throw new SignInError('invalid_request', 'client_secret is missing.')
    if (client.secret !== DEV_GOOGLE.client.clientSecret) throw new SignInError('invalid_client', 'The provided client secret is invalid.', 401)

    if (type === 'authorization_code') {
      if (field('code') === undefined) throw new SignInError('invalid_request', 'Missing required parameter: code')
      if (field('redirect_uri') === undefined) throw new SignInError('invalid_request', 'Missing required parameter: redirect_uri')
      const found = grants.redeem(field('code')!, { clientId: client.id, redirectUri: field('redirect_uri')!, verifier: field('code_verifier') })
      if (typeof found === 'string') {
        throw {
          unknown: new SignInError('invalid_grant', 'Malformed auth code.'),
          used: new SignInError('invalid_grant', 'Bad Request'),
          expired: new SignInError('invalid_grant', 'Bad Request'),
          other_client: new SignInError('unauthorized_client', 'Unauthorized', 401),
          other_redirect: new SignInError('redirect_uri_mismatch', 'Bad Request'),
          bad_verifier: new SignInError('invalid_grant', field('code_verifier') === undefined ? 'Missing code verifier.' : 'Invalid code verifier.'),
        }[found]
      }
      return given(found, found.proof === 'secret')
    }
    if (field('refresh_token') === undefined) throw new SignInError('invalid_request', 'Missing required parameter: refresh_token')
    const old = grants.refresh.get(field('refresh_token')!)
    if (!old) throw new SignInError('invalid_grant', 'Bad Request')
    if (gone.has(old.grant.audience)) throw new SignInError('invalid_grant', 'Account has been deleted')
    if (old.ended || old.grant.ended || old.until <= around.now().getTime()) throw new SignInError('invalid_grant', 'Token has been expired or revoked.')
    if (old.grant.scopes.some(s => forbidden.has(s))) throw new SignInError('admin_policy_enforced', 'The access is blocked by the administrator of the Google Workspace.')
    // Six months without use end it, so each use begins them anew
    if (!testing) old.until = around.now().getTime() + REFRESH_LASTS * 1000
    const scopes = field('scope') === undefined ? old.grant.scopes : asked(field('scope')!)
    if (scopes.some(s => !old.grant.scopes.includes(s))) throw new SignInError('invalid_scope', 'Some requested scopes were not granted before.')
    // With fewer scopes it is still the same grant: what ends that one ends this token too, so it reads `ended` from it
    return given(scopes === old.grant.scopes ? old.grant : Object.assign(Object.create(old.grant) as Grant, { scopes }), false)
  }

  /** "Domain-wide delegation of authority": the service account speaks for the person in `sub`. */
  function ofService(assertion: string | undefined): Answer {
    if (assertion === undefined) throw new SignInError('invalid_request', 'Missing required parameter: assertion')
    const jwt = readJwt(assertion)
    if (!jwt) throw new SignInError('invalid_grant', 'Bad Request')
    const { iss, scope, aud, exp, iat, sub } = jwt.claims
    if (iss !== DEV_GOOGLE.serviceAccount) throw new SignInError('invalid_grant', 'Invalid grant: account not found')
    if (disabled) throw new SignInError('disabled_client', 'The OAuth client was disabled.', 401)
    const key = typeof jwt.header.kid === 'string' ? serviceKeys.get(jwt.header.kid) : undefined
    if (jwt.header.alg !== 'RS256' || !key || !signedBy(jwt, key)) throw new SignInError('invalid_grant', 'Invalid JWT Signature.')
    if (aud !== `https://${TOKEN_HOST}/token` && aud !== tokenUri()) throw new SignInError('invalid_grant', 'Invalid JWT: Failed audience check.')
    const now = seconds()
    if (typeof exp !== 'number' || typeof iat !== 'number' || exp <= now || iat > now + 300 || exp - iat > 3600 || iat < now - 3600) throw new SignInError('invalid_grant', "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your 'iat' and 'exp' values and use a clock with skew to account for clock differences between systems.")
    if (typeof scope !== 'string' || scope.trim() === '') throw new SignInError('invalid_scope', 'Invalid OAuth scope or ID token audience provided.')
    let scopes: string[]
    try {
      scopes = asked(scope)
    } catch {
      throw new SignInError('invalid_scope', 'Invalid OAuth scope or ID token audience provided.')
    }
    let account: Account = SERVICE
    if (sub !== undefined && sub !== DEV_GOOGLE.serviceAccount) {
      const found = accountOf(sub)
      if (!found || found.mail !== String(sub).toLowerCase() || !inCompany(found) || !['person', 'mailbox'].includes(found.kind) || gone.has(found.mail)) throw new SignInError('invalid_grant', 'Invalid email or User ID')
      if (scopes.some(s => !delegated.has(s))) throw new SignInError('unauthorized_client', 'Client is unauthorized to retrieve access tokens using this method, or client not authorized for any of the scopes requested.', 401)
      account = found
    }
    const grant = grants.grant({ clientId: DEV_GOOGLE.serviceAccount, person: account.person, scopes, audience: account.mail, proof: 'certificate' })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { access_token: grants.issue(newAccess(), grant, lasts), expires_in: lasts, token_type: 'Bearer' } }
  }

  async function revoke(call: AppCall): Promise<Answer> {
    const form = await formOf(call)
    const text = call.query.get('token') ?? (typeof form?.get('token') === 'string' ? (form.get('token') as string) : '')
    const found = grants.access.get(text) ?? grants.refresh.get(text)
    if (!found || found.ended || found.grant.ended) return refuse('invalid_token', 'Token expired or revoked')
    // "access to all of that authorization's scopes on behalf of the associated user are revoked simultaneously"
    if (found.grant.person && found.grant.proof !== 'certificate') takeBack(found.grant.person)
    else found.ended = true
    return { status: 200, body: {} }
  }

  function look(text: string | null): Asker | 'missing' | 'unknown' | 'expired' {
    const found = grants.look(text)
    if (typeof found === 'string') return found
    const account = accountOfGrant(found.grant)
    return gone.has(account.mail) ? 'unknown' : { account, scopes: found.grant.scopes, service: found.grant.proof === 'certificate' }
  }
  const tokenInfo = (text: string): Answer => {
    const found = grants.look(text)
    if (typeof found === 'string') return refuse('invalid_token', 'Invalid Value')
    const account = accountOfGrant(found.grant)
    const end = Math.floor(found.until / 1000)
    return { status: 200, body: { azp: found.grant.clientId, aud: found.grant.clientId, sub: account.id, scope: found.grant.scopes.join(' '), exp: String(end), expires_in: String(end - seconds()), ...(found.grant.scopes.some(s => s.endsWith('userinfo.email')) ? { email: account.mail, email_verified: 'true' } : {}), access_type: found.grant.proof === 'secret' ? 'offline' : 'online' } }
  }

  const list = (value: unknown, field: string): Set<string> => {
    if (!Array.isArray(value)) throw new BadCommand(`${field} is a list of scopes`)
    return new Set(value.map((name: unknown) => {
      const found = typeof name === 'string' ? (scopeNamed(name) ?? scopeNamed(`https://www.googleapis.com/auth/${name}`)) : null
      if (found === null) throw new BadCommand(`${JSON.stringify(name)} is no scope of Google that these services know`)
      return found
    }))
  }
  const start = () => {
    delegated = list(['https://mail.google.com/', 'gmail.modify', 'gmail.send', 'gmail.readonly', 'gmail.labels', 'calendar', 'calendar.events', 'calendar.freebusy', 'drive', 'documents', 'spreadsheets', 'presentations', 'directory.readonly', 'contacts.readonly'], 'delegated_scopes')
  }
  start()

  return {
    refuse,
    look,
    end: text => grants.end(text),
    isThere: account => !gone.has(account.mail),
    account: person => given(grants.grant({ clientId: DEV_GOOGLE.client.clientId, person, scopes: ALL_SCOPES.filter(name => !forbidden.has(name)), audience: person.email, proof: 'secret' }), true).body as Record<string, unknown>,
    async handle(call) {
      try {
        if (call.host === ACCOUNTS_HOST) {
          if (call.path === '/o/oauth2/v2/auth' && call.method === 'GET') return authorize(call)
          if (call.path === '/.well-known/openid-configuration') {
            return {
              status: 200,
              body: {
                issuer: issuer(), authorization_endpoint: `${issuer()}/o/oauth2/v2/auth`, token_endpoint: tokenUri(), userinfo_endpoint: `${around.at(USER_HOST)}/v1/userinfo`, revocation_endpoint: `${around.at(TOKEN_HOST)}/revoke`, jwks_uri: `${around.at('www.googleapis.com')}/oauth2/v3/certs`,
                response_types_supported: ['code'], response_modes_supported: ['query'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], scopes_supported: ['openid', 'email', 'profile'], token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'], code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
              },
            }
          }
          return { status: 404 }
        }
        if (call.host === USER_HOST) {
          if (call.path !== '/v1/userinfo') return { status: 404 }
          const asker = look(/^Bearer (.+)$/i.exec(call.headers.authorization ?? '')?.[1] ?? null)
          if (typeof asker === 'string' || !asker.scopes.some(s => s === 'openid' || s.includes('userinfo'))) return { ...refuse('invalid_request', 'Invalid Credentials', 401), headers: { 'www-authenticate': 'Bearer realm="https://accounts.google.com/", error="invalid_token"' } }
          const a = asker.account
          return { status: 200, body: { sub: a.id, ...(asker.scopes.some(s => s.endsWith('userinfo.profile')) ? { name: a.name, given_name: a.name.split(' ')[0], family_name: a.name.split(' ').slice(1).join(' ') } : {}), ...(asker.scopes.some(s => s.endsWith('userinfo.email')) ? { email: a.mail, email_verified: true, ...(inCompany(a) ? { hd: a.mail.split('@')[1] } : {}) } : {}) } }
        }
        if (call.path === '/token') return await token(call)
        if (call.path === '/revoke' && call.method === 'POST') return await revoke(call)
        if (call.path === '/tokeninfo') return tokenInfo(call.query.get('access_token') ?? '')
        if (call.path === '/oauth2/v3/certs') return { status: 200, body: { keys: [{ ...jwkOf(keys().right), alg: 'RS256' }] } }
      } catch (error) {
        if (error instanceof SignInError) return refuse(error.error, error.message, error.status)
        throw error
      }
      return { status: 404 }
    },
    commands: {
      service_account: {
        takes: '{ "new_key"?: true, "delegated_scopes"?: ["gmail.modify"], "disabled"?: true, "without_keys"?: true }: `new_key` answers with the JSON file that Google gives an administrator. The key is made now and stands nowhere; `delegated_scopes` is what the administrator entered for the whole company',
        run(input) {
          onlyFields(input, 'new_key', 'delegated_scopes', 'disabled', 'without_keys')
          if (input.delegated_scopes !== undefined) delegated = list(input.delegated_scopes, 'delegated_scopes')
          if (input.disabled !== undefined && typeof input.disabled !== 'boolean') throw new BadCommand('disabled is true or false')
          disabled = (input.disabled as boolean | undefined) ?? disabled
          if (input.without_keys === true) serviceKeys = new Map()
          const about = { client_email: DEV_GOOGLE.serviceAccount, delegated_scopes: [...delegated], disabled, keys: serviceKeys.size }
          if (input.new_key !== true) return about
          const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
          const id = createHash('sha256').update(randomUUID()).digest('hex').slice(0, 40)
          serviceKeys.set(id, publicKey)
          return {
            ...about,
            keys: serviceKeys.size,
            file: {
              type: 'service_account', project_id: DEV_GOOGLE.project, private_key_id: id, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), client_email: DEV_GOOGLE.serviceAccount, client_id: SERVICE.id,
              auth_uri: `${issuer()}/o/oauth2/auth`, token_uri: tokenUri(), auth_provider_x509_cert_url: `${around.at('www.googleapis.com')}/oauth2/v1/certs`, client_x509_cert_url: `${around.at('www.googleapis.com')}/robot/v1/metadata/x509/${encodeURIComponent(DEV_GOOGLE.serviceAccount)}`, universe_domain: 'googleapis.com',
            },
          }
        },
      },
      take_back: {
        takes: '{ "person": "mia" }: the person takes the access of the app away in their Google Account. Access tokens and refresh tokens end at once',
        run(input) {
          onlyFields(input, 'person')
          return { ended: takeBack(personOf(input.person)) }
        },
      },
      new_password: {
        takes: '{ "person": "mia" }: the person has a new password. Refresh tokens with a scope of Gmail end, the others stay',
        run(input) {
          onlyFields(input, 'person')
          const person = personOf(input.person)
          const live = [...grants.refresh.values()].filter(t => !t.ended && t.grant.person?.key === person.key && t.grant.scopes.some(s => /auth\/gmail\.|mail\.google\.com/.test(s)))
          for (const t of live) t.ended = true
          if (live.length > 0) agreed.set(person.key, { scopes: agreed.get(person.key)?.scopes ?? new Set(), refresh: false })
          return { ended: live.length }
        },
      },
      policy: {
        takes: '{ "forbidden_scopes"?: ["drive"], "internal"?: false, "testing"?: true }: what the administrator of the company forbids to this app, whether only accounts of the company may use it (so at the start), and whether it is only being tested (its refresh tokens then end after 7 days)',
        run(input) {
          onlyFields(input, 'forbidden_scopes', 'internal', 'testing')
          for (const field of ['internal', 'testing']) if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new BadCommand(`${field} is true or false`)
          if (input.forbidden_scopes !== undefined) forbidden = list(input.forbidden_scopes, 'forbidden_scopes')
          internal = (input.internal as boolean | undefined) ?? internal
          testing = (input.testing as boolean | undefined) ?? testing
          return { forbidden_scopes: [...forbidden], internal, testing }
        },
      },
      leave: {
        takes: '{ "person": "eddie" }: the person leaves the company and the account is deleted. Nobody can sign in as this person or act for them any more',
        run(input) {
          onlyFields(input, 'person')
          const account = accountIn(input.person)
          if (!inCompany(account) || !['person', 'mailbox'].includes(account.kind)) throw new BadCommand('only a person or a mailbox of the company can leave')
          gone.add(account.mail)
          whenGone(account)
          return { left: [...gone] }
        },
      },
      lifetime: {
        takes: '{ "seconds": 5 } gives the access tokens from now on that lifetime (3599 at the start)',
        run(input: Input) {
          onlyFields(input, 'seconds')
          if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 1 || input.seconds > 86_400) throw new BadCommand('seconds is a whole number from 1 to 86400')
          lasts = input.seconds
        },
      },
      expire_tokens: { takes: 'nothing: every access token ends now, refresh tokens stay', run: () => ({ ended: grants.endAll() }) },
    },
    state: () => ({
      agreed: Object.fromEntries([...agreed].map(([person, a]) => [person, [...a.scopes]])),
      service_account: { delegated_scopes: [...delegated], disabled, keys: serviceKeys.size },
      forbidden_scopes: [...forbidden],
      internal,
      testing,
      left: [...gone],
      sign_ins: [...grants.access.values()].slice(-50).map(t => ({ as: t.grant.audience, by: t.grant.proof === 'certificate' ? 'service account' : 'person', scopes: t.grant.scopes, ends: new Date(t.until).toISOString(), ended: t.ended || t.grant.ended })),
    }),
    signIns: () => ({
      authorize: `${issuer()}/o/oauth2/v2/auth`, token: tokenUri(), client_id: DEV_GOOGLE.client.clientId, client_secret: DEV_GOOGLE.client.clientSecret, redirect_uri: 'any address of this machine',
      service_account: DEV_GOOGLE.serviceAccount, key_of_the_service_account: 'POST /_dev/google/service_account {"new_key":true}',
    }),
    reset() {
      grants = new Grants(around.now)
      lasts = LASTS
      agreed = new Map()
      serviceKeys = new Map()
      disabled = false
      testing = false
      internal = true
      forbidden = new Set()
      gone = new Set()
      start()
    },
  }
}

export const IDENTITY_FOLLOWS = [WEB, SERVER, 'https://developers.google.com/identity/protocols/oauth2', 'https://developers.google.com/identity/openid-connect/openid-connect']
export const IDENTITY_REFUSALS: readonly Refusal[] = [
  { what: 'An address to come back to that is not entered, a client that is not there, a scope that Google does not know', answer: 'a page with redirect_uri_mismatch, invalid_client or invalid_scope', document: `${WEB}#authorization-errors` },
  { what: 'A person who says no; one who leaves out single scopes', answer: 'back with access_denied; `scope` holds what was given', document: `${WEB}#handlingresponse` },
  { what: 'A scope that the administrator forbids', answer: 'a page with admin_policy_enforced', document: `${WEB}#authorization-errors-admin-policy-enforced` },
  { what: 'Somebody from outside, while the app is only for the company', answer: 'a page with org_internal', document: `${WEB}#authorization-errors-org-internal` },
  { what: 'A code that was used, is unknown or comes with a wrong code_verifier; another redirect_uri', answer: '400 invalid_grant; 400 redirect_uri_mismatch', document: `${WEB}#exchange-errors` },
  { what: 'A second sign-in without prompt=consent', answer: 'no refresh_token in the answer', document: `${WEB}#offline` },
  { what: 'A refresh token that was taken back, that the 101st replaced, after a new password (with Gmail), after 7 days of an app in testing', answer: '400 invalid_grant', document: 'https://developers.google.com/identity/protocols/oauth2#expiration' },
  { what: 'A statement of the service account with a wrong signature, more than an hour long, or for another address', answer: '400 invalid_grant', document: `${SERVER}#jwt-auth` },
  { what: 'The service account for somebody who is not in the company', answer: '400 invalid_grant, "Invalid email or User ID"', document: `${SERVER}#error-codes` },
  { what: 'The service account with a scope that the administrator did not enter', answer: '401 unauthorized_client', document: `${SERVER}#error-codes` },
]
