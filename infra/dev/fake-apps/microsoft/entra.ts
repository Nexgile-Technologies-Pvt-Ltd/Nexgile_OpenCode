/**
 * The sign-in of the made-up Microsoft (BAS-3, #1982): the endpoints v2.0 of Entra ID, for a person and for an app in its own name.
 * Microsoft Graph, the bot of Teams and the file addresses of OneDrive take the tokens that it gives.
 *
 * Every refusal carries the number that Microsoft's list gives it: https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes
 */
import { createHash, randomUUID, X509Certificate, type KeyObject } from 'node:crypto'
import { BadCommand, bearerOf, formOf, onlyFields, PEOPLE, personOf, textIn, uuidOf, type Answer, type AppCall, type Around, type Command, type Input, type Person } from '../core.ts'
import { agreedAs, agreePage, backTo, clientOf, Grants, html, isLoopback, jwkOf, jwtOf, keys, readJwt, signedBy, type Grant } from '../oauth.ts'
import { forApp, forPerson, needsAdmin, OF_SHAREPOINT, permissionNamed } from './permissions.ts'

export const LOGIN_HOST = 'login.microsoftonline.com'
export const GRAPH = 'https://graph.microsoft.com'
export const BOT_API = 'https://api.botframework.com'
/** Where a large file of a mail is uploaded. */
export const MAIL_HOST = 'outlook.office.com'
/** The hosts of the files. A token for one of them is asked for with `https://<host>/.default`. */
export const FILE_HOSTS = ['fabrikam-my.sharepoint.com', 'fabrikam.sharepoint.com'] as const

/** The Dynamics 365 of the company. Its data belong to an address of their own, with one right for a person: everything that this person may do there. */
export const DYNAMICS_HOST = 'fabrikam.crm4.dynamics.com'
export const DYNAMICS_RIGHT = 'user_impersonation'

/** Made up: they open nothing but these services. */
export const DEV_ENTRA = {
  tenantId: uuidOf('entra/tenant/fabrikam'),
  domain: 'fabrikam.test',
  /** The company of Otto Outside. */
  otherTenantId: uuidOf('entra/tenant/northwind'),
  otherDomain: 'northwind.test',
  /** The app of the connections to Microsoft 365. */
  connections: { clientId: uuidOf('entra/app/connections'), clientSecret: 'made-up-entra-secret' },
  /** The app of the bot. "New bots belong to one tenant." */
  bot: { clientId: uuidOf('entra/app/bot'), clientSecret: 'made-up-bot-secret' },
} as const
export type EntraApp = 'connections' | 'bot'

const CODES = 'https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes#aadsts-error-codes'
const OIDC = ['openid', 'profile', 'email', 'offline_access']
/** 90 days without use end a refresh token: https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens#token-lifetime */
const REFRESH_LASTS = 90 * 86_400
const LASTS = 3599

/** The object id of a person in the made-up company. A guest has another one here than at home. */
export const entraId = (person: Person): string => uuidOf(`entra/user/fabrikam/${person.email}`)
/** The name with which a person signs in. A guest's is made of the address at home. */
export const principalOf = (person: Person): string => (person.outside ? `${person.email.replace('@', '_')}#EXT#@${DEV_ENTRA.domain}` : person.email)

interface Registered {
  key: EntraApp
  name: string
  clientId: string
  secret: string
  secretEnded: boolean
  /** By `x5t#S256` and by `x5t`. */
  certificates: Map<string, KeyObject>
  /** What an administrator gave the app in its own name. */
  application: Set<string>
  /** What the app may ask of a person. */
  delegated: Set<string>
  /** What an administrator agreed to for everybody. */
  agreedByAdmin: Set<string>
  /** What a person agreed to, by object id. */
  agreed: Map<string, Set<string>>
}

/** `resources`: the first one is the one of the token. What each has as `scopes` is written as `app.agreed` keeps it. */
interface Wanted { audience: string; scopes: string[]; oidc: string[]; all: boolean; resources: Array<{ audience: string; scopes: string[]; all: boolean }> }

export class SignInError extends Error {
  constructor(readonly status: number, readonly error: string, readonly code: number, text: string, readonly more: Record<string, unknown> = {}) {
    super(text)
  }
}

export interface Entra {
  readonly grants: Grants
  handle(call: AppCall): Promise<Answer>
  /** Who is signed in to Teams gives the app a token for itself: the sign-in without a second password. */
  tokenForBot(person: Person): string
  /** The access of a person who has agreed that the app of the connections works in their name. Null: the app in its own name. */
  tokenFor(person: Person | null, audience: string, scopes: readonly string[]): string
  /** What the sign-in gives for Microsoft Graph after this person, and an administrator for them, agreed to every right that the app of the connections has for people. */
  account(person: Person): Record<string, unknown>
  /** What the app `connections` or `bot` has. */
  app(clientId: string): Registered | undefined
  isGuest(person: Person): boolean
  readonly guests: ReadonlySet<string>
  /** An error in the shape of the sign-in. */
  refuse(error: SignInError): Answer
  readonly commands: Record<string, Command>
  state(): unknown
  signIns(): unknown
  reset(): void
}

export function createEntra(around: Around): Entra {
  let grants = new Grants(around.now)
  let lasts = LASTS
  let apps = new Map<string, Registered>()
  const guests = new Set<string>()
  const login = () => around.at(LOGIN_HOST)

  function start(): void {
    const registered = (key: EntraApp, name: string, application: string[], delegated: string[]): [string, Registered] => [
      DEV_ENTRA[key].clientId,
      { key, name, clientId: DEV_ENTRA[key].clientId, secret: DEV_ENTRA[key].clientSecret, secretEnded: false, certificates: new Map(), application: new Set(application), delegated: new Set(delegated), agreedByAdmin: new Set(), agreed: new Map() },
    ]
    apps = new Map([
      registered('connections', 'Nexgile Agents', ['Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'Files.ReadWrite.All', 'Sites.ReadWrite.All', 'Tasks.ReadWrite.All', 'Place.Read.All', 'User.Read.All', 'SharePoint:Sites.FullControl.All'], ['User.Read', 'Mail.ReadWrite', 'Mail.Send', 'Calendars.ReadWrite', 'Files.ReadWrite', 'Sites.ReadWrite.All', 'Tasks.ReadWrite', 'ChannelMessage.Send', 'ChatMessage.Send']),
      registered('bot', 'Nexgile Agents (Teams)', [], ['User.Read']),
    ])
    guests.clear()
  }
  start()

  // ── Answers ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `error_description` begins with the number and ends with the lines by which Microsoft's support finds the call. */
  const described = (error: SignInError) => {
    const at = around.now().toISOString().slice(0, 19).replace('T', ' ') + 'Z'
    const [trace, correlation] = [randomUUID(), randomUUID()]
    return { error: error.error, error_description: `AADSTS${error.code}: ${error.message}\r\nTrace ID: ${trace}\r\nCorrelation ID: ${correlation}\r\nTimestamp: ${at}`, error_codes: [error.code], timestamp: at, trace_id: trace, correlation_id: correlation, error_uri: `https://${LOGIN_HOST}/error?code=${error.code}`, ...error.more }
  }
  const refuse = (error: SignInError): Answer => ({ status: error.status, headers: { 'cache-control': 'no-store', pragma: 'no-cache' }, body: described(error) })
  const missing = (name: string) => new SignInError(400, 'invalid_request', 900144, `The request body must contain the following parameter: '${name}'.`)

  // ── What is asked for ─────────────────────────────────────────────────────────────────────────────────────────────

  const botUri = () => `api://botid-${DEV_ENTRA.bot.clientId}`
  const resources = () => [GRAPH, BOT_API, botUri(), `https://${DYNAMICS_HOST}`, ...FILE_HOSTS.map(host => `https://${host}`)]
  /** `Mail.Read`, `https://graph.microsoft.com/Mail.Read`, `https://graph.microsoft.com/.default`: one resource in a call. The page where somebody agrees takes `several`: "For the /authorize leg of the request, this parameter can cover multiple resources" (https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow). */
  function wanted(scope: string, takesSeveral = false): Wanted {
    const asked = [...new Set(scope.split(' ').filter(s => s !== ''))]
    const oidc = asked.filter(s => OIDC.includes(s.toLowerCase())).map(s => s.toLowerCase())
    const found: Wanted['resources'] = []
    for (const text of asked.filter(s => !OIDC.includes(s.toLowerCase()))) {
      const cut = /^([a-z]+:\/\/.+)\/([^/]+)$/i.exec(text)
      const [resource, name] = cut ? [cut[1]!, cut[2]!] : [GRAPH, text]
      const known = resources().find(r => r.toLowerCase() === resource.toLowerCase().replace(/\/$/, ''))
      const wrong = new SignInError(400, 'invalid_scope', 70011, `The provided value for the input parameter 'scope' is not valid. The scope ${text.slice(0, 200)} is not valid.`)
      if (!known) throw cut && name === '.default' ? new SignInError(400, 'invalid_resource', 500011, `The resource principal named ${resource.slice(0, 200)} was not found in the tenant named Fabrikam. This can happen if the application has not been installed by the administrator of the tenant or consented to by any user in the tenant.`) : wrong
      if (!takesSeveral && found.length > 0 && found[0]!.audience !== known) throw new SignInError(400, 'invalid_request', 28000, `Provided value for the input parameter scope is not valid because it contains more than one resource. Scope ${scope.slice(0, 300)} is not valid.`)
      let out = found.find(({ audience }) => audience === known)
      if (!out) found.push((out = { audience: known, scopes: [], all: false }))
      if (name === '.default') out.all = true
      else if (known === GRAPH) {
        const permission = permissionNamed(name)
        if (!permission) throw wrong
        out.scopes.push(permission)
      } else if (FILE_HOSTS.some(host => known === `https://${host}`)) {
        const permission = permissionNamed(`${OF_SHAREPOINT}${name}`)
        if (!permission) throw wrong
        out.scopes.push(permission)
      } else if ((known === botUri() && name === 'access_as_user') || (known === `https://${DYNAMICS_HOST}` && name === DYNAMICS_RIGHT)) out.scopes.push(name)
      else throw wrong
    }
    if (found.some(({ all, scopes }) => all && (scopes.length > 0 || found.length > 1))) throw new SignInError(400, 'invalid_scope', 70011, `The provided value for the input parameter 'scope' is not valid. .default scope can't be combined with resource-specific scopes.`)
    const asks = found.length > 0 ? found : [{ audience: GRAPH, scopes: [], all: false }]
    return { ...asks[0]!, oidc, resources: asks }
  }

  // ── Who asks ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `common`, `organizations`, a tenant id or its domain. */
  function tenantOf(name: string): void {
    const asked = name.toLowerCase()
    if ([DEV_ENTRA.tenantId, DEV_ENTRA.domain].includes(asked)) return
    if (['common', 'organizations', 'consumers', 'botframework.com'].includes(asked)) throw new SignInError(400, 'invalid_request', 50194, `Application '${DEV_ENTRA.connections.clientId}'(Nexgile Agents) is not configured as a multi-tenant application. Usage of the /common endpoint is not supported for such applications created after '10/15/2018'. Use a tenant-specific endpoint or configure the application to be multi-tenant.`)
    if ([DEV_ENTRA.otherTenantId, DEV_ENTRA.otherDomain].includes(asked)) throw new SignInError(400, 'unauthorized_client', 700016, `Application with identifier '${DEV_ENTRA.connections.clientId}' was not found in the directory 'Northwind'. This can happen if the application has not been installed by the administrator of the tenant or consented to by any user in the tenant. You may have sent your authentication request to the wrong tenant.`)
    throw new SignInError(400, 'invalid_request', 90002, `Tenant '${name.slice(0, 100)}' not found. Check to make sure you have the correct tenant ID and are signing into the correct cloud.`)
  }
  function appOf(clientId: string): Registered {
    const app = apps.get(clientId.toLowerCase())
    if (!app) throw new SignInError(400, 'unauthorized_client', 700016, `Application with identifier '${clientId.slice(0, 100)}' was not found in the directory 'Fabrikam'. This can happen if the application has not been installed by the administrator of the tenant or consented to by any user in the tenant. You may have sent your authentication request to the wrong tenant.`)
    return app
  }

  /** The app and how it proved itself: with its secret in the form or in the header, or with a statement that its certificate signed. */
  function proven(call: AppCall, form: Map<string, unknown>, tenant: string): { app: Registered; proof: 'secret' | 'certificate' } {
    const client = clientOf(call, form)
    const field = (name: string) => (typeof form.get(name) === 'string' ? (form.get(name) as string) : null)
    const assertion = field('client_assertion')
    const read = assertion === null ? null : readJwt(assertion)
    const id = client.id || (typeof read?.claims.iss === 'string' ? read.claims.iss : '')
    if (id === '') throw missing('client_id')
    const app = appOf(id)
    if (assertion === null) {
      if (client.secret === null || client.secret === '') throw new SignInError(401, 'invalid_client', 7000218, `The request body must contain the following parameter: 'client_assertion' or 'client_secret'.`)
      if (client.secret !== app.secret) throw new SignInError(401, 'invalid_client', 7000215, `Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID, for a secret added to app '${app.clientId}'.`)
      if (app.secretEnded) throw new SignInError(401, 'invalid_client', 7000222, `The provided client secret keys for app '${app.clientId}' are expired. Visit the Azure portal to create new keys for your app: https://aka.ms/NewClientSecret, or consider using certificate credentials for added security: https://aka.ms/certCreds.`)
      return { app, proof: 'secret' }
    }
    if (field('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') throw missing('client_assertion_type')
    const wrong = (why: string) => new SignInError(401, 'invalid_client', 700027, `Client assertion failed signature validation. ${why}`)
    if (!read) throw new SignInError(401, 'invalid_client', 50013, 'Assertion is invalid because of various reasons: it is malformed.')
    const thumbprint = read.header['x5t#S256'] ?? read.header.x5t ?? read.header.kid
    const key = typeof thumbprint === 'string' ? app.certificates.get(thumbprint) : undefined
    if (!key) throw wrong(`The certificate with identifier used to sign the client assertion is not registered on application. [Reason - The key was not found., Thumbprint of key used by client: '${String(thumbprint).slice(0, 100)}']`)
    if (!signedBy(read, key)) throw wrong('[Reason - The provided signature value did not match the expected signature value.]')
    const { aud, iss, sub, exp, nbf } = read.claims
    if (iss !== app.clientId || sub !== app.clientId) throw new SignInError(401, 'invalid_client', 50012, 'Authentication failed: the issuer and the subject of the client assertion are the id of the application.')
    const endpoints = [login(), `https://${LOGIN_HOST}`].flatMap(at => [`${at}/${tenant}/oauth2/v2.0/token`, `${at}/${DEV_ENTRA.tenantId}/oauth2/v2.0/token`, `${at}/${DEV_ENTRA.tenantId}/v2.0`])
    if (typeof aud !== 'string' || !endpoints.includes(aud)) throw new SignInError(401, 'invalid_client', 50012, `Authentication failed: the audience of the client assertion '${String(aud).slice(0, 200)}' is not the token endpoint.`)
    const seconds = around.now().getTime() / 1000
    if (typeof exp !== 'number' || exp <= seconds - 300 || (typeof nbf === 'number' && nbf > seconds + 300)) throw new SignInError(401, 'invalid_client', 50013, 'Assertion is not within its valid time range.')
    return { app, proof: 'certificate' }
  }

  // ── Tokens ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As the token and the answer write it. */
  const bare = (scope: string) => (scope.startsWith(OF_SHAREPOINT) ? scope.slice(OF_SHAREPOINT.length) : scope)
  /** The resource to which a right belongs, as `app.agreed` keeps it. */
  const isOf = (audience: string) => (scope: string) => (scope.startsWith(OF_SHAREPOINT) ? audience === `https://${FILE_HOSTS[0]}` || audience === `https://${FILE_HOSTS[1]}` : scope === 'access_as_user' ? audience === botUri() : scope === DYNAMICS_RIGHT ? audience === `https://${DYNAMICS_HOST}` : audience === GRAPH)

  function accessToken(grant: Grant): string {
    const seconds = Math.floor(around.now().getTime() / 1000)
    const own = grant.audience === botUri()
    const person = grant.person
    const about = person ? { oid: entraId(person), sub: createHash('sha256').update(`${grant.clientId}/${person.email}`).digest('base64url'), name: person.name, scp: grant.scopes.map(bare).join(' ') } : { oid: uuidOf(`entra/principal/${grant.clientId}`), sub: uuidOf(`entra/principal/${grant.clientId}`), idtyp: 'app', ...(grant.scopes.length > 0 ? { roles: grant.scopes } : {}) }
    const claims = own
      ? { aud: DEV_ENTRA.bot.clientId, iss: `${login()}/${DEV_ENTRA.tenantId}/v2.0`, azp: grant.clientId, ...(person ? { preferred_username: principalOf(person) } : {}), ver: '2.0' }
      : { aud: grant.audience, iss: `https://sts.windows.net/${DEV_ENTRA.tenantId}/`, appid: grant.clientId, appidacr: grant.proof === 'certificate' ? '2' : '1', ...(person ? { upn: principalOf(person) } : {}), ver: '1.0' }
    return grants.issue(jwtOf(keys().right, { ...claims, ...about, tid: DEV_ENTRA.tenantId, iat: seconds, nbf: seconds, exp: seconds + lasts, uti: randomUUID() }), grant, lasts)
  }
  function given(grant: Grant, oidc: readonly string[]): Answer {
    const seconds = Math.floor(around.now().getTime() / 1000)
    const person = grant.person
    const prefix = grant.audience === GRAPH ? `${GRAPH}/` : `${grant.audience}/`
    return {
      status: 200,
      headers: { 'cache-control': 'no-store', pragma: 'no-cache' },
      body: {
        token_type: 'Bearer',
        ...(person ? { scope: [...oidc.filter(s => s !== 'offline_access'), ...grant.scopes.map(s => prefix + bare(s))].join(' ') } : {}),
        expires_in: lasts,
        ext_expires_in: lasts,
        access_token: accessToken(grant),
        ...(person && oidc.includes('offline_access') ? { refresh_token: grants.issueRefresh('made-up-entra-refresh-', { ...grant, scopes: [...oidc, ...grant.scopes] }, REFRESH_LASTS) } : {}),
        ...(person && oidc.includes('openid') ? { id_token: jwtOf(keys().right, { aud: grant.clientId, iss: `${login()}/${DEV_ENTRA.tenantId}/v2.0`, iat: seconds, nbf: seconds, exp: seconds + 3600, tid: DEV_ENTRA.tenantId, oid: entraId(person), sub: createHash('sha256').update(`${grant.clientId}/${person.email}`).digest('base64url'), ver: '2.0', ...(oidc.includes('profile') ? { name: person.name, preferred_username: principalOf(person) } : {}), ...(oidc.includes('email') ? { email: person.email } : {}) }) } : {}),
      },
    }
  }

  const agreedTo = (app: Registered, person: Person) => new Set([...(app.agreed.get(entraId(person)) ?? []), ...app.agreedByAdmin])
  const notAgreed = (app: Registered) => new SignInError(400, 'invalid_grant', 65001, `The user or administrator has not consented to use the application with ID '${app.clientId}' named '${app.name}'. Send an interactive authorization request for this user and resource.`, { suberror: 'consent_required' })
  /** The refresh tokens of a person hold until an administrator or the person takes back what was agreed to. */
  function mayStill(app: Registered, person: Person, scopes: readonly string[]): boolean {
    const agreed = agreedTo(app, person)
    return scopes.every(s => agreed.has(s))
  }

  // ── The steps ─────────────────────────────────────────────────────────────────────────────────────────────────────

  function authorize(call: AppCall, tenant: string): Answer {
    const q = call.query
    const shown = (error: SignInError) => html(error.status, 'Sign in to your account', `<h1>Sorry, but we're having trouble signing you in.</h1><p>AADSTS${error.code}: ${error.message.replaceAll('<', '&lt;')}</p>`)
    let app: Registered
    const redirectUri = q.get('redirect_uri') ?? ''
    try {
      tenantOf(tenant)
      if (!q.get('client_id')) throw missing('client_id')
      app = appOf(q.get('client_id')!)
      if (!isLoopback(redirectUri)) throw new SignInError(400, 'invalid_request', 50011, `The redirect URI '${redirectUri.slice(0, 200)}' specified in the request does not match the redirect URIs configured for the application '${app.clientId}'. Make sure the redirect URI sent in the request matches one added to your application in the Azure portal.`)
    } catch (error) {
      if (error instanceof SignInError) return shown(error)
      throw error
    }
    const back = (fields: Record<string, string | null>) => backTo(redirectUri, { ...fields, state: q.get('state') })
    const no = (error: SignInError) => {
      const { error: name, error_description, error_uri } = described(error)
      return back({ error: name, error_description, error_uri })
    }
    try {
      if (q.get('response_type') !== 'code') throw new SignInError(400, 'unsupported_response_type', 700054, `response_type '${(q.get('response_type') ?? '').slice(0, 40)}' is not enabled for the application.`)
      if (!['query', null].includes(q.get('response_mode'))) throw new SignInError(400, 'invalid_request', 70007, `'${q.get('response_mode')!.slice(0, 40)}' is not a value that this made-up sign-in plays for response_mode: it plays query.`)
      const challenge = q.get('code_challenge')
      if (challenge !== null && (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(challenge))) throw new SignInError(400, 'invalid_request', 90023, 'code_challenge_method is S256, and code_challenge the SHA-256 in base64url.')
      if (!q.get('scope')) throw missing('scope')
      const want = wanted(q.get('scope')!, true)
      const namedIn = ({ audience, scopes, all }: Wanted['resources'][number]) => (!all ? scopes : audience === `https://${DYNAMICS_HOST}` ? [DYNAMICS_RIGHT] : audience === botUri() ? ['access_as_user'] : [...app.delegated].filter(isOf(audience)))
      const scopes = want.resources.flatMap(namedIn)
      const odd = scopes.find(s => ![DYNAMICS_RIGHT, 'access_as_user'].includes(s) && !forPerson(s))
      if (odd) throw new SignInError(400, 'invalid_scope', 70011, `The provided value for the input parameter 'scope' is not valid. The scope ${odd} is not valid.`)
      if (q.get('prompt') === 'none') throw new SignInError(400, 'login_required', 50058, 'A silent sign-in request was sent but no user is signed in.')
      const as = agreedAs(call)
      if (as === null) return agreePage(call, 'Sign in to Fabrikam', app.name, [...want.oidc, ...scopes])
      if (as === 'denied') throw new SignInError(400, 'access_denied', 65004, `User declined to consent to access the app.`)
      if (as.outside && !guests.has(as.key)) throw new SignInError(400, 'access_denied', 50020, `User account '${as.email}' from identity provider 'https://sts.windows.net/${DEV_ENTRA.otherTenantId}/' does not exist in tenant 'Fabrikam' and cannot access the application '${app.clientId}'(${app.name}) in that tenant. The account needs to be added as an external user in the tenant first.`)
      // Olivia and Adam are administrators of the company
      const admin = scopes.find(s => needsAdmin(s) && !agreedTo(app, as).has(s))
      if (admin && !['olivia', 'adam'].includes(as.key)) throw new SignInError(400, 'access_denied', 90094, `Administrator consent is required: ${admin} needs one.`)
      app.agreed.set(entraId(as), new Set([...agreedTo(app, as), ...scopes]))
      const grant = grants.grant({ clientId: app.clientId, person: as, scopes: [...want.oidc, ...namedIn(want)], audience: want.audience, tenant: DEV_ENTRA.tenantId })
      return back({ code: grants.code('made-up-entra-code-', grant, { redirectUri, challenge, seconds: 60 }), session_state: randomUUID() })
    } catch (error) {
      if (error instanceof SignInError) return no(error)
      throw error
    }
  }

  /**
   * For which resource a person's token is, and with what. "Refresh tokens are bound to a combination of user and client, but aren't tied to a resource
   * or tenant": any scope that was agreed to is given, also of another resource than before.
   * https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens
   */
  function tokenOfPerson(app: Registered, { person, audience }: Grant, before: string[], want: Wanted | null): Pick<Grant, 'audience' | 'scopes'> {
    const at = want?.audience ?? audience
    const scopes = want === null || (want.all && at === audience) ? before : want.all ? [...agreedTo(app, person!)].filter(isOf(at)) : want.scopes
    if (!mayStill(app, person!, scopes) || (scopes.length === 0 && at !== audience)) throw notAgreed(app)
    return { audience: at, scopes }
  }

  /** The scopes of a grant without those of the sign-in itself, and those. */
  const parts = (grant: Grant) => ({ oidc: grant.scopes.filter(s => OIDC.includes(s)), scopes: grant.scopes.filter(s => !OIDC.includes(s)) })

  async function token(call: AppCall, tenant: string): Promise<Answer> {
    if (call.method !== 'POST') throw new SignInError(405, 'invalid_request', 900561, `The endpoint only accepts POST requests. Received a ${call.method} request.`)
    const form = await formOf(call)
    if (!form || call.headers['content-type']?.startsWith('multipart/')) throw missing('grant_type')
    const field = (name: string) => (typeof form.get(name) === 'string' && form.get(name) !== '' ? (form.get(name) as string) : undefined)
    if (field('grant_type') === undefined) throw missing('grant_type')
    tenantOf(tenant)
    if (field('resource') !== undefined) throw new SignInError(400, 'invalid_request', 901002, `The 'resource' request parameter is not supported.`)
    const { app, proof } = proven(call, form, tenant)
    switch (field('grant_type')) {
      case 'client_credentials': {
        if (field('scope') === undefined) throw missing('scope')
        const want = wanted(field('scope')!)
        // "Specify a value in the form of <resource>/.default": single permissions are what an administrator agreed to before
        if (!want.all || want.oidc.length > 0) throw new SignInError(400, 'invalid_scope', 70011, `The provided value for the input parameter 'scope' is not valid. The scope ${field('scope')!.slice(0, 200)} is not valid: an app in its own name asks with /.default after the resource.`)
        return given(grants.grant({ clientId: app.clientId, person: null, scopes: [...app.application].filter(isOf(want.audience)), audience: want.audience, proof, tenant: DEV_ENTRA.tenantId }), [])
      }
      case 'authorization_code': {
        if (field('code') === undefined) throw missing('code')
        if (field('redirect_uri') === undefined) throw missing('redirect_uri')
        const found = grants.redeem(field('code')!, { clientId: app.clientId, redirectUri: field('redirect_uri')!, verifier: field('code_verifier'), stays: true })
        if (typeof found === 'string') {
          throw {
            unknown: new SignInError(400, 'invalid_grant', 9002313, 'Invalid request. Request is malformed or invalid.'),
            used: new SignInError(400, 'invalid_grant', 54005, 'OAuth2 Authorization code was already redeemed, please retry with a new valid code or use an existing refresh token.'),
            expired: new SignInError(400, 'invalid_grant', 70008, 'The provided authorization code or refresh token has expired due to inactivity. Send a new interactive authorization request for this user and resource.'),
            other_client: new SignInError(400, 'invalid_grant', 70000, 'The provided value for the code is not valid: it was issued to another application.'),
            other_redirect: new SignInError(400, 'invalid_grant', 50011, 'The redirect URI in the request does not match the one of the authorization request.'),
            bad_verifier: new SignInError(400, 'invalid_grant', 501481, 'The Code_Verifier does not match the code_challenge supplied in the authorization request.'),
          }[found]
        }
        const { oidc, scopes } = parts(found)
        const want = field('scope') === undefined ? null : wanted(field('scope')!)
        return given({ ...found, ...tokenOfPerson(app, found, scopes, want), proof }, oidc)
      }
      case 'refresh_token': {
        const old = grants.refresh.get(field('refresh_token') ?? '')
        if (field('refresh_token') === undefined) throw missing('refresh_token')
        if (!old || old.grant.clientId !== app.clientId) throw new SignInError(400, 'invalid_grant', 9002313, 'Invalid request. Request is malformed or invalid.')
        if (old.ended || old.grant.ended) throw new SignInError(400, 'invalid_grant', 50173, 'The provided grant has expired due to it being revoked, a fresh auth token is needed. The user might have changed or reset their password.', { suberror: 'bad_token' })
        if (old.until <= around.now().getTime()) throw new SignInError(400, 'invalid_grant', 700082, 'The refresh token has expired due to inactivity.')
        const { oidc, scopes } = parts(old.grant)
        const want = field('scope') === undefined ? null : wanted(field('scope')!)
        const now = tokenOfPerson(app, old.grant, scopes, want)
        // The old one stays: "Refresh tokens aren't revoked when used to acquire new access tokens. You're expected to discard the old refresh token."
        const oidcNow = want === null ? oidc : want.oidc
        return given({ ...old.grant, ...now, proof }, oidc.includes('offline_access') ? [...new Set([...oidcNow, 'offline_access'])] : oidcNow)
      }
      case 'urn:ietf:params:oauth:grant-type:jwt-bearer': {
        if (field('assertion') === undefined) throw missing('assertion')
        if (field('requested_token_use') !== 'on_behalf_of') throw missing('requested_token_use')
        if (field('scope') === undefined) throw missing('scope')
        const of = grants.look(field('assertion')!)
        if (typeof of === 'string') throw new SignInError(400, 'invalid_grant', of === 'expired' ? 500133 : 50013, of === 'expired' ? 'Assertion is not within its valid time range. Ensure that the access token is not expired before using it for user assertion, or request a new token.' : 'Assertion failed signature validation.')
        if (of.grant.audience !== botUri() || app.key !== 'bot' || !of.grant.person) throw new SignInError(400, 'invalid_grant', 50013, 'Assertion is invalid: its audience is not the application that sends it.')
        const want = wanted(field('scope')!)
        const scopes = want.all ? [...app.delegated] : want.scopes
        if (!mayStill(app, of.grant.person, scopes)) throw notAgreed(app)
        return given(grants.grant({ clientId: app.clientId, person: of.grant.person, scopes, audience: want.audience, proof, tenant: DEV_ENTRA.tenantId }), want.oidc)
      }
      default:
        throw new SignInError(400, 'unsupported_grant_type', 70003, `The app requested an unsupported grant type '${field('grant_type')!.slice(0, 100)}'.`)
    }
  }

  const metadata = (tenant: string) => {
    const at = `${login()}/${tenant}`
    return {
      token_endpoint: `${at}/oauth2/v2.0/token`, token_endpoint_auth_methods_supported: ['client_secret_post', 'private_key_jwt', 'client_secret_basic'], jwks_uri: `${at}/discovery/v2.0/keys`, response_modes_supported: ['query', 'fragment', 'form_post'], subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: ['RS256'],
      response_types_supported: ['code', 'id_token', 'code id_token', 'id_token token'], scopes_supported: OIDC, issuer: `${login()}/${DEV_ENTRA.tenantId}/v2.0`, request_uri_parameter_supported: false, authorization_endpoint: `${at}/oauth2/v2.0/authorize`,
      tenant_region_scope: 'EU', cloud_instance_name: 'microsoftonline.com', cloud_graph_host_name: 'graph.windows.net', msgraph_host: 'graph.microsoft.com', rbac_url: 'https://pas.windows.net',
    }
  }

  const appIn = (input: Input): Registered => {
    const key = textIn(input, 'app', 'connections')
    const app = [...apps.values()].find(a => a.key === key)
    if (!app) throw new BadCommand('app is connections or bot')
    return app
  }

  return {
    get grants() {
      return grants
    },
    guests,
    isGuest: person => guests.has(person.key),
    app: id => apps.get(id),
    refuse,
    async handle(call) {
      const [, tenant = '', ...rest] = call.path.split('/')
      const at = rest.join('/')
      try {
        if (at === 'oauth2/v2.0/authorize') return call.method === 'GET' ? authorize(call, tenant) : refuse(new SignInError(405, 'invalid_request', 900561, `The endpoint only accepts GET requests. Received a ${call.method} request.`))
        if (at === 'oauth2/v2.0/token') return await token(call, tenant)
        if (at === 'v2.0/.well-known/openid-configuration') {
          if (!['common', 'organizations'].includes(tenant)) tenantOf(tenant)
          return { status: 200, body: metadata(tenant) }
        }
        if (at === 'discovery/v2.0/keys') return { status: 200, body: { keys: [{ ...jwkOf(keys().right), issuer: `${login()}/${DEV_ENTRA.tenantId}/v2.0` }] } }
      } catch (error) {
        if (error instanceof SignInError) return refuse(error)
        throw error
      }
      return { status: 404 }
    },
    tokenFor: (person, audience, scopes) => accessToken(grants.grant({ clientId: DEV_ENTRA.connections.clientId, person, scopes: [...scopes], audience, tenant: DEV_ENTRA.tenantId })),
    account(person) {
      if (person.outside && !guests.has(person.key)) throw new BadCommand(`${person.name} is no guest of Fabrikam, so there is no account to sign in with. The command guest makes one`)
      const app = apps.get(DEV_ENTRA.connections.clientId)!
      app.agreed.set(entraId(person), new Set([...agreedTo(app, person), ...app.delegated]))
      const oidc = ['openid', 'profile', 'offline_access']
      return given(grants.grant({ clientId: app.clientId, person, scopes: [...app.delegated].filter(isOf(GRAPH)), audience: GRAPH, tenant: DEV_ENTRA.tenantId }), oidc).body as Record<string, unknown>
    },
    tokenForBot: person => accessToken(grants.grant({ clientId: DEV_ENTRA.bot.clientId, person, scopes: ['access_as_user'], audience: botUri(), tenant: DEV_ENTRA.tenantId })),
    commands: {
      app: {
        takes: '{ "app"?: "connections" | "bot", "application_permissions"?: ["Mail.Read"], "delegated_permissions"?: […], "agreed_for_everybody"?: ["Place.Read.All"], "secret_ended"?: true } says what an administrator gave the app',
        run(input) {
          onlyFields(input, 'app', 'application_permissions', 'delegated_permissions', 'agreed_for_everybody', 'secret_ended')
          const app = appIn(input)
          const list = (field: string, fits: (name: string) => boolean, whose: string): Set<string> | null => {
            const value = input[field]
            if (value === undefined) return null
            if (!Array.isArray(value)) throw new BadCommand(`${field} is a list of permissions of Microsoft Graph`)
            return new Set(value.map((name: unknown) => {
              const known = typeof name === 'string' ? permissionNamed(name) : undefined
              if (!known || !fits(known)) throw new BadCommand(`${JSON.stringify(name)} is no permission of Microsoft Graph for ${whose} that these services know`)
              return known
            }))
          }
          const [application, delegated, everybody] = [list('application_permissions', forApp, 'an app'), list('delegated_permissions', forPerson, 'a person'), list('agreed_for_everybody', forPerson, 'a person')]
          if (input.secret_ended !== undefined && typeof input.secret_ended !== 'boolean') throw new BadCommand('secret_ended is true or false')
          app.application = application ?? app.application
          app.delegated = delegated ?? app.delegated
          app.agreedByAdmin = everybody ?? app.agreedByAdmin
          app.secretEnded = (input.secret_ended as boolean | undefined) ?? app.secretEnded
          // A token holds the permissions of the moment in which it was given
          return { app: app.key, application_permissions: [...app.application], delegated_permissions: [...app.delegated], agreed_for_everybody: [...app.agreedByAdmin], secret_ended: app.secretEnded }
        },
      },
      certificate: {
        takes: '{ "app"?: "connections" | "bot", "pem": "-----BEGIN CERTIFICATE-----…" } enters a certificate for the app (never its private key)',
        run(input) {
          onlyFields(input, 'app', 'pem')
          const app = appIn(input)
          const pem = textIn(input, 'pem')
          if (pem.includes('PRIVATE KEY')) throw new BadCommand('pem is the certificate alone: the private key stays with the app')
          let certificate: X509Certificate
          try {
            certificate = new X509Certificate(pem)
          } catch {
            throw new BadCommand('pem is no certificate')
          }
          const thumbprint = createHash('sha256').update(certificate.raw).digest('base64url')
          app.certificates.set(thumbprint, certificate.publicKey)
          app.certificates.set(createHash('sha1').update(certificate.raw).digest('base64url'), certificate.publicKey)
          return { app: app.key, 'x5t#S256': thumbprint }
        },
      },
      take_back: {
        takes: '{ "person": "mia", "app"?: "connections" | "bot" }: the person agrees no longer to what the app may do. Access tokens still last to their end',
        run(input) {
          onlyFields(input, 'person', 'app')
          const app = appIn(input)
          const person = personOf(input.person)
          return { taken_back: app.agreed.delete(entraId(person)) }
        },
      },
      new_password: {
        takes: '{ "person": "mia" }: the person has a new password, and every refresh token of before ends',
        run(input) {
          onlyFields(input, 'person')
          const person = personOf(input.person)
          const live = [...grants.refresh.values()].filter(t => !t.ended && t.grant.person?.key === person.key)
          for (const token of live) token.ended = true
          return { ended: live.length }
        },
      },
      guest: {
        takes: '{ "person": "otto", "on"?: false }: the company invites somebody from outside as a guest, or does no longer',
        run(input) {
          onlyFields(input, 'person', 'on')
          const person = personOf(input.person)
          if (!person.outside) throw new BadCommand(`${person.name} belongs to the company: ${PEOPLE.filter(p => p.outside).map(p => p.key).join(', ')} can be a guest`)
          if (input.on === false) guests.delete(person.key)
          else guests.add(person.key)
          return { guests: [...guests] }
        },
      },
      lifetime: {
        takes: '{ "seconds": 5 } gives the access tokens from now on that lifetime (3599 at the start)',
        run(input) {
          onlyFields(input, 'seconds')
          if (typeof input.seconds !== 'number' || !Number.isInteger(input.seconds) || input.seconds < 1 || input.seconds > 86_400) throw new BadCommand('seconds is a whole number from 1 to 86400')
          lasts = input.seconds
        },
      },
      expire_tokens: { takes: 'nothing: every access token ends now, refresh tokens stay', run: () => ({ ended: grants.endAll() }) },
    },
    state: () => ({
      apps: [...apps.values()].map(a => ({ app: a.key, name: a.name, client_id: a.clientId, application_permissions: [...a.application], delegated_permissions: [...a.delegated], agreed_for_everybody: [...a.agreedByAdmin], agreed: Object.fromEntries(PEOPLE.filter(p => a.agreed.has(entraId(p))).map(p => [p.key, [...a.agreed.get(entraId(p))!]])), certificates: a.certificates.size / 2, secret_ended: a.secretEnded })),
      guests: [...guests],
      sign_ins: [...grants.access.values()].slice(-50).map(t => ({ app: apps.get(t.grant.clientId)?.key, person: t.grant.person?.key ?? null, for: t.grant.audience, permissions: t.grant.scopes, ends: new Date(t.until).toISOString(), ended: t.ended || t.grant.ended })),
    }),
    signIns: () => ({ tenant_id: DEV_ENTRA.tenantId, tenant_domain: DEV_ENTRA.domain, token: `${login()}/${DEV_ENTRA.tenantId}/oauth2/v2.0/token`, authorize: `${login()}/${DEV_ENTRA.tenantId}/oauth2/v2.0/authorize`, connections: DEV_ENTRA.connections, bot: DEV_ENTRA.bot, redirect_uri: 'any address of this machine', administrators: 'Olivia Owner and Adam Admin' }),
    reset() {
      grants = new Grants(around.now)
      lasts = LASTS
      start()
    },
  }
}

export const ENTRA_FOLLOWS = [
  'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow',
  'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow',
  'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-on-behalf-of-flow',
  'https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials',
  'https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens',
  'https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes',
]
export const ENTRA_REFUSALS = [
  { what: 'A wrong secret, and one that ran out', answer: '401 invalid_client with 7000215 or 7000222', document: CODES },
  { what: 'A sign-in at /common of an app that belongs to one tenant', answer: '400 with 50194', document: CODES },
  { what: 'A tenant or an app that is not there', answer: '400 with 90002 or 700016', document: CODES },
  { what: 'An app in its own name that asks for single permissions in place of /.default', answer: '400 invalid_scope with 70011', document: 'https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow#get-a-token' },
  { what: 'A code that is used twice, is older than a minute, or comes with a wrong code_verifier', answer: '400 invalid_grant with 54005, 70008 or 501481', document: CODES },
  { what: 'A right to which the person did not agree, or that only an administrator can give', answer: '400 with 65001, or back with access_denied and 90094', document: CODES },
  { what: 'A statement that another certificate signed, or that ran out', answer: '401 invalid_client with 700027 or 50013', document: 'https://learn.microsoft.com/en-us/entra/identity-platform/certificate-credentials' },
  { what: 'A refresh token after a new password', answer: '400 invalid_grant with 50173', document: 'https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens#token-revocation' },
] as const

/** The token that a call carries. */
export const tokenOf = (call: AppCall): string | null => bearerOf(call.headers.authorization)
