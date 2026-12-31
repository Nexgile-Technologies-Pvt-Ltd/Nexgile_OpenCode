/**
 * How people sign in at a made-up Git server (PRQ-6, #2320): OAuth 2.0 with a code (RFC 6749) and PKCE (RFC 7636), for an application
 * that somebody registered there. `fake-gitlab.ts`, `fake-azure-devops.ts` and the two Bitbucket fakes each put it at their addresses,
 * with their own way of sending the secret, their own errors, and what happens to an access when it is renewed.
 *
 * It takes nothing that its server would not take: an unknown application, another secret, an address to go back to that is not
 * registered letter for letter, a scope that the application has not, a code twice, late, of another application or with a verifier
 * that does not fit. The page where the person allows it is one request: `login=<theirs>` in its query is who is signed in at the
 * browser, `deny=1` says no.
 */
import { createHash, randomBytes } from 'node:crypto'

export interface FakePeopleApp {
  clientId: string
  secret: string
  /** Where people may be sent back to. */
  redirectUris: string[]
  /** What it may ask for, or (Bitbucket Cloud) what everybody allows with it. */
  scopes: string[]
  /** Entra: the tenant where it is registered. */
  tenant?: string
}

/** An access that a person allowed. */
export interface PersonGrant {
  login: string
  clientId: string
  scopes: string[]
  endsAt: number
  ended: boolean
}

type GrantError = 'app' | 'secret' | 'grant' | 'redirect' | 'type'

export interface FakePeopleOAuthOptions {
  now(): number
  lifetimeSeconds: number
  /** Before each access and renewal, as the server writes them. */
  prefix?: string
  /** Renewing ends the access and the renewal that were there (GitLab, Bitbucket); Entra leaves them. */
  renewingEnds: boolean
  /** The server checks PKCE when it is asked to. */
  hasPkce: boolean
  knows(login: string): boolean
}

export interface FakePeopleOAuth {
  readonly apps: Map<string, FakePeopleApp>
  register(app: FakePeopleApp): void
  /** The page: where it sends the browser, or why it shows an error instead. */
  authorize(query: URLSearchParams, scopeOf?: (asked: string) => string[]): { location: string } | { error: string }
  /** `scopes`: what the request names, already as the server's own names. */
  token(form: URLSearchParams, app: { id: string; secret: string }): { access: string; refresh: string; grant: PersonGrant } | { error: GrantError }
  grantOf(access: string | undefined): PersonGrant | null
  /** False: the application is not the one that it was given to. */
  revoke(access: string, app: { id: string; secret: string }): boolean
  /** Everything of a person ends, as when they take the application's right away. */
  endAll(login: string): void
  /** Their accesses end now, and can be renewed. */
  endAccesses(login: string): void
  /** Every access and renewal that was given, for a search. */
  readonly issued: string[]
  /** How often accesses were renewed. */
  renewals: number
}

const CODE_MS = 60_000 * 10

export function createFakePeopleOAuth(o: FakePeopleOAuthOptions): FakePeopleOAuth {
  const apps = new Map<string, FakePeopleApp>()
  const codes = new Map<string, { login: string; clientId: string; redirect: string; scopes: string[]; challenge: string | null; at: number }>()
  const grants = new Map<string, PersonGrant & { refresh: string }>()
  const renewals = new Map<string, { access: string; login: string; clientId: string; scopes: string[]; ended: boolean }>()
  const issued: string[] = []
  const made = () => {
    const text = `${o.prefix ?? ''}${randomBytes(24).toString('base64url')}`
    issued.push(text)
    return text
  }
  const known = ({ id, secret }: { id: string; secret: string }): FakePeopleApp | GrantError => {
    const app = apps.get(id)
    if (!app) return 'app'
    return app.secret === secret ? app : 'secret'
  }
  const give = (login: string, clientId: string, scopes: string[]) => {
    const [access, refresh] = [made(), made()]
    const grant = { login, clientId, scopes, endsAt: o.now() + o.lifetimeSeconds * 1000, ended: false, refresh }
    grants.set(access, grant)
    renewals.set(refresh, { access, login, clientId, scopes, ended: false })
    return { access, refresh, grant }
  }
  const end = (access: string) => {
    const grant = grants.get(access)
    if (!grant) return
    grant.ended = true
    renewals.get(grant.refresh)!.ended = true
  }

  const fake: FakePeopleOAuth = {
    apps,
    issued,
    renewals: 0,
    register: (app) => void apps.set(app.clientId, app),
    authorize(query, scopeOf = (asked) => asked.split(' ').filter(Boolean)) {
      const app = apps.get(query.get('client_id') ?? '')
      const redirect = query.get('redirect_uri') ?? ''
      // these two are never sent back: the address could be anybody's
      if (!app) return { error: 'unknown application' }
      if (!app.redirectUris.includes(redirect)) return { error: 'the redirect URI is not registered' }
      const back = (answer: Record<string, string>) => ({ location: `${redirect}?${new URLSearchParams({ ...answer, ...(query.has('state') ? { state: query.get('state')! } : {}) })}` })
      if (query.get('response_type') !== 'code') return back({ error: 'unsupported_response_type' })
      const scopes = query.has('scope') ? scopeOf(query.get('scope')!) : app.scopes
      if (scopes.length === 0 || scopes.some((scope) => !app.scopes.includes(scope))) return back({ error: 'invalid_scope' })
      const challenge = o.hasPkce ? query.get('code_challenge') : null
      if (challenge !== null && (query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge))) return back({ error: 'invalid_request' })
      const login = query.get('login') ?? ''
      if (query.get('deny') === '1') return back({ error: 'access_denied' })
      if (!o.knows(login)) return { error: `nobody is signed in as ${login}` }
      const code = randomBytes(32).toString('hex')
      codes.set(code, { login, clientId: app.clientId, redirect, scopes, challenge, at: o.now() })
      return back({ code })
    },
    token(form, asking) {
      const app = known(asking)
      if (typeof app === 'string') return { error: app }
      if (form.get('grant_type') === 'authorization_code') {
        const code = codes.get(form.get('code') ?? '')
        codes.delete(form.get('code') ?? '')
        if (!code || code.clientId !== app.clientId || o.now() - code.at > CODE_MS) return { error: 'grant' }
        if (code.redirect !== form.get('redirect_uri')) return { error: 'redirect' }
        if (code.challenge !== null && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) return { error: 'grant' }
        return give(code.login, app.clientId, code.scopes)
      }
      if (form.get('grant_type') === 'refresh_token') {
        const renewal = renewals.get(form.get('refresh_token') ?? '')
        if (!renewal || renewal.ended || renewal.clientId !== app.clientId || !o.knows(renewal.login)) return { error: 'grant' }
        if (o.renewingEnds) end(renewal.access)
        fake.renewals++
        return give(renewal.login, app.clientId, renewal.scopes)
      }
      return { error: 'type' }
    },
    grantOf(access) {
      const grant = access === undefined ? undefined : grants.get(access)
      return grant && !grant.ended && grant.endsAt > o.now() ? grant : null
    },
    revoke(access, asking) {
      const app = known(asking)
      if (typeof app === 'string') return false
      const grant = grants.get(access)
      if (grant && grant.clientId !== app.clientId) return false
      end(access)
      return true
    },
    endAll(login) {
      for (const [access, grant] of grants) if (grant.login === login) end(access)
    },
    endAccesses(login) {
      for (const grant of grants.values()) if (grant.login === login) grant.endsAt = o.now()
    },
  }
  return fake
}
