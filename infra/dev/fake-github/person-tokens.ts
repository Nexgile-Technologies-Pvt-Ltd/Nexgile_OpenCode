/**
 * PRQ-6: a person's own access at the fake GitHub, as a GitHub App gets one ("Generating a user access token for a GitHub
 * App", "Refreshing user access tokens", and the REST pages "Apps" and "OAuth applications", read on 2026-12-30).
 *
 * It is as strict as GitHub, so that what works here works there:
 * - an access token (`ghu_`) ends after 8 hours and its refresh token (`ghr_`) after 6 months; a refresh ends both of
 *   the old ones at once, and an old one is refused with `bad_refresh_token`;
 * - a code works once, for 10 minutes, and with PKCE only for who has the verifier;
 * - a token reaches what the App AND the person reach, and one from `/token/scoped` only the repositories it was made for;
 * - an organisation that enforces SAML SSO refuses a token whose person did not sign in there since then;
 * - `DELETE /applications/{client_id}/token` and `/grant` end a token, or everything the person allowed the App.
 *
 * What a person changes on GitHub's own pages is under `/_dev/people/:login`.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { FixtureUser } from './fixtures.ts'

export const USER_TOKEN_SECONDS = 28_800
export const REFRESH_TOKEN_SECONDS = 15_897_600
const CODE_MS = 10 * 60_000

export interface UserToken {
  token: string
  login: string
  /** Null: it does not end (an App that opted out of ending tokens, and the tokens that a test makes by hand). */
  expiresAt: number | null
  /** When the person allowed it: a refreshed token keeps the day of the first. */
  allowedAt: number
  refresh: { token: string; expiresAt: number } | null
  /** From `/token/scoped`: the repositories (`owner/name`, lower case) and permissions it is limited to. */
  scope?: { repositories: string[]; permissions: Record<string, string> }
}

interface Code { login: string; challenge: string | null; at: number }

export class PersonTokens {
  readonly all = new Map<string, UserToken>()
  /** Every access and renewal token that was ever given, also those that ended: a test looks for them where none may be. */
  readonly issued: string[] = []
  private readonly codes = new Map<string, Code>()
  /** Accounts (lower case) that enforce SAML SSO, and since when. */
  readonly saml = new Map<string, number>()
  /** People who keep their e-mail address private: `GET /user` answers null. */
  readonly hidesEmail = new Set<string>()

  constructor(private readonly now: () => number) {}

  code(login: string, challenge: string | null): string {
    const code = randomBytes(16).toString('hex')
    this.codes.set(code, { login, challenge, at: this.now() })
    return code
  }

  /** The person who allowed `code`, once; null when it is unknown, used, too old, or the verifier is not the one. */
  take(code: string, verifier: string | undefined): string | null {
    const found = this.codes.get(code)
    if (!found) return null
    this.codes.delete(code)
    if (this.now() - found.at > CODE_MS) return null
    if (found.challenge !== null && createHash('sha256').update(verifier ?? '').digest('base64url') !== found.challenge) return null
    return found.login
  }

  make(login: string, o: { ends: boolean; allowedAt?: number } = { ends: false }): UserToken {
    const at = this.now()
    const t: UserToken = {
      token: `ghu_fake_${randomBytes(18).toString('hex')}`, login, allowedAt: o.allowedAt ?? at,
      expiresAt: o.ends ? at + USER_TOKEN_SECONDS * 1000 : null,
      refresh: o.ends ? { token: `ghr_fake_${randomBytes(24).toString('hex')}`, expiresAt: at + REFRESH_TOKEN_SECONDS * 1000 } : null,
    }
    this.all.set(t.token, t)
    this.issued.push(t.token, ...(t.refresh ? [t.refresh.token] : []))
    return t
  }

  /** The new pair for a refresh token, whose old pair ends with it; null: `bad_refresh_token`. */
  renew(refresh: string): UserToken | null {
    const old = [...this.all.values()].find((t) => t.refresh?.token === refresh)
    if (!old || old.refresh!.expiresAt <= this.now()) return null
    this.all.delete(old.token)
    return this.make(old.login, { ends: true, allowedAt: old.allowedAt })
  }

  /** A token that works now. */
  find(token: string): UserToken | null {
    const t = this.all.get(token)
    return t && (t.expiresAt === null || t.expiresAt > this.now()) ? t : null
  }

  end(token: string): boolean {
    return this.all.delete(token)
  }

  /** Everything that the person allowed the App. */
  endAll(login: string): number {
    const mine = [...this.all.values()].filter((t) => t.login.toLowerCase() === login.toLowerCase())
    for (const t of mine) this.all.delete(t.token)
    return mine.length
  }

  scoped(from: UserToken, repositories: string[], permissions: Record<string, string>): UserToken {
    const t: UserToken = { ...from, token: `ghu_fake_${randomBytes(18).toString('hex')}`, refresh: null, scope: { repositories: repositories.map((r) => r.toLowerCase()), permissions } }
    this.all.set(t.token, t)
    this.issued.push(t.token)
    return t
  }

  /** Whether the account wants a sign-in at its identity provider that this token's person has not done since. */
  needsSaml(t: UserToken, account: string): boolean {
    const since = this.saml.get(account.toLowerCase())
    return since !== undefined && t.allowedAt < since
  }

  tokensOf(login: string): number {
    return [...this.all.values()].filter((t) => t.login.toLowerCase() === login.toLowerCase() && this.find(t.token)).length
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

export interface PersonTokenRoutes {
  tokens: PersonTokens
  clientId: string
  clientSecret: string
  user(login: string): FixtureUser | undefined
  /** `owner/name` of each repository that the person reaches through the App on `account`, with its number. */
  reach(login: string, account: string): Array<{ id: number; fullName: string }> | null
  /** What the App may do at `account`, at most. */
  permissions(account: string): Record<string, string>
  userJson(u: FixtureUser): unknown
}

/** `POST /login/oauth/access_token`. */
export async function accessTokenRoute(r: PersonTokenRoutes, req: Request, url: URL): Promise<Response> {
  const raw = await req.text()
  const params: Record<string, string> = (req.headers.get('content-type') ?? '').includes('json')
    ? Object.fromEntries(Object.entries(JSON.parse(raw || '{}') as object).map(([k, v]) => [k, String(v)]))
    : Object.fromEntries(new URLSearchParams(raw))
  for (const [k, v] of url.searchParams) params[k] ??= v
  const wantsJson = (req.headers.get('accept') ?? '').includes('json')
  // as GitHub: 200 for a refusal too
  const answer = (body: Record<string, string | number>) =>
    wantsJson ? json(body) : new Response(new URLSearchParams(Object.fromEntries(Object.entries(body).map(([k, v]) => [k, String(v)]))).toString(), { headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  const pair = (t: UserToken) =>
    answer({
      access_token: t.token, token_type: 'bearer', scope: '',
      ...(t.refresh ? { expires_in: USER_TOKEN_SECONDS, refresh_token: t.refresh.token, refresh_token_expires_in: REFRESH_TOKEN_SECONDS } : {}),
    })
  if (params.client_id !== r.clientId || params.client_secret !== r.clientSecret) return answer({ error: 'incorrect_client_credentials', error_description: 'The client_id and/or client_secret passed are incorrect.' })
  if (params.grant_type === 'refresh_token') {
    const t = params.refresh_token ? r.tokens.renew(params.refresh_token) : null
    return t ? pair(t) : answer({ error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' })
  }
  if (params.grant_type && params.grant_type !== 'authorization_code') return answer({ error: 'unsupported_grant_type', error_description: 'The grant type is not supported.' })
  const login = params.code ? r.tokens.take(params.code, params.code_verifier) : null
  if (!login) return answer({ error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' })
  return pair(r.tokens.make(login, { ends: true }))
}

/** `/applications/{client_id}/token`, `/token/scoped` and `/grant`: with the App's own name and secret. */
export async function applicationRoute(r: PersonTokenRoutes, req: Request, seg: string[]): Promise<Response | null> {
  if (seg[0] !== 'applications') return null
  const missing = () => json({ message: 'Not Found', documentation_url: 'https://docs.github.com/rest' }, 404)
  const basic = /^basic\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')
  const given = basic ? Buffer.from(basic[1]!, 'base64').toString('utf8') : ''
  if (given !== `${r.clientId}:${r.clientSecret}`) return json({ message: 'Requires authentication', documentation_url: 'https://docs.github.com/rest' }, 401)
  if (seg[1] !== r.clientId) return missing()
  const body = (await req.json().catch(() => ({}))) as { access_token?: unknown; target?: unknown; target_id?: unknown; repositories?: unknown; repository_ids?: unknown; permissions?: unknown }
  if (typeof body.access_token !== 'string' || !body.access_token) return json({ message: 'Validation Failed', errors: [{ resource: 'OauthAccess', code: 'missing_field', field: 'access_token' }] }, 422)
  const t = r.tokens.find(body.access_token)
  if (!t) return missing()
  const user = r.user(t.login)!
  const tokenJson = (x: UserToken, extra: object = {}) => ({
    id: 1, token: x.token, hashed_token: createHash('sha256').update(x.token).digest('hex'), token_last_eight: x.token.slice(-8), note: null, scopes: null, user: r.userJson(user),
    app: { client_id: r.clientId, name: 'Nexgile Dev', url: 'https://example.test' }, expires_at: x.expiresAt === null ? null : new Date(x.expiresAt).toISOString().replace(/\.\d{3}Z$/, 'Z'), ...extra,
  })
  const what = seg.slice(2).join('/')
  if (what === 'token' && req.method === 'POST') return json(tokenJson(t))
  if (what === 'token' && req.method === 'DELETE') return (r.tokens.end(t.token), new Response(null, { status: 204 }))
  if (what === 'grant' && req.method === 'DELETE') return (r.tokens.endAll(t.login), new Response(null, { status: 204 }))
  if (what === 'token/scoped' && req.method === 'POST') {
    // a token that is limited already cannot be limited again
    if (t.scope) return json({ message: 'Validation Failed', errors: ['access_token is already scoped'] }, 422)
    const account = typeof body.target === 'string' ? body.target : ''
    const reach = account ? r.reach(t.login, account) : null
    if (!reach) return missing()
    const names = Array.isArray(body.repositories) ? body.repositories.map(String) : []
    const ids = Array.isArray(body.repository_ids) ? body.repository_ids.map(Number) : []
    const found = [...names.map((n) => reach.find((x) => x.fullName.split('/')[1]!.toLowerCase() === n.toLowerCase())), ...ids.map((id) => reach.find((x) => x.id === id))]
    if (found.some((x) => !x)) return json({ message: 'There is at least one repository that does not exist or is not accessible to the parent installation.', documentation_url: 'https://docs.github.com/rest' }, 422)
    const rank = (level: unknown) => (level === 'admin' ? 3 : level === 'write' ? 2 : level === 'read' ? 1 : 0)
    const may = r.permissions(account)
    const wanted = Object.fromEntries(Object.entries((body.permissions ?? may) as object).map(([k, v]) => [k, String(v)]))
    if (Object.entries(wanted).some(([k, v]) => rank(v) === 0 || rank(v) > rank(may[k]))) return json({ message: 'The permissions requested are not granted to this installation.', documentation_url: 'https://docs.github.com/rest' }, 422)
    const scoped = r.tokens.scoped(t, (found.length ? found : reach).map((x) => x!.fullName), wanted)
    return json(tokenJson(scoped, { installation: { permissions: wanted, repository_selection: found.length ? 'selected' : 'all' } }))
  }
  return missing()
}

/** `/_dev/people/:login` (what a person does on GitHub) and `/_dev/accounts/:login/saml` (what an owner of an organisation does). */
export async function devPeopleRoute(r: PersonTokenRoutes, req: Request, seg: string[]): Promise<Response | null> {
  if (seg[0] !== '_dev') return null
  if (seg[1] === 'accounts' && seg[3] === 'saml' && seg.length === 4) {
    if (req.method !== 'POST') return json({ message: 'Use POST.' }, 405)
    const { enforced } = (await req.json().catch(() => ({}))) as { enforced?: unknown }
    if (typeof enforced !== 'boolean') return json({ message: 'enforced must be true or false' }, 400)
    if (enforced) r.tokens.saml.set(seg[2]!.toLowerCase(), Date.now())
    else r.tokens.saml.delete(seg[2]!.toLowerCase())
    return json({ account: seg[2], saml: enforced })
  }
  if (seg[1] !== 'people' || seg.length !== 3) return null
  const user = r.user(seg[2]!)
  if (!user) return json({ message: `unknown person ${seg[2]}` }, 404)
  if (req.method === 'GET') return json({ login: user.login, id: user.id, name: user.name, emailIsPrivate: r.tokens.hidesEmail.has(user.login.toLowerCase()), tokens: r.tokens.tokensOf(user.login) })
  if (req.method !== 'POST') return json({ message: 'Use GET or POST.' }, 405)
  const body = (await req.json().catch(() => ({}))) as { emailIsPrivate?: unknown; login?: unknown; name?: unknown; revoked?: unknown }
  if (body.revoked === true) r.tokens.endAll(user.login)
  if (typeof body.name === 'string') user.name = body.name
  if (typeof body.login === 'string') {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(body.login) || r.user(body.login)) return json({ message: 'That login cannot be had.' }, 422)
    if (r.tokens.hidesEmail.delete(user.login.toLowerCase())) r.tokens.hidesEmail.add(body.login.toLowerCase())
    for (const t of r.tokens.all.values()) if (t.login === user.login) t.login = body.login
    user.login = body.login
  }
  if (typeof body.emailIsPrivate === 'boolean') {
    if (body.emailIsPrivate) r.tokens.hidesEmail.add(user.login.toLowerCase())
    else r.tokens.hidesEmail.delete(user.login.toLowerCase())
  }
  return json({ login: user.login, id: user.id, name: user.name, emailIsPrivate: r.tokens.hidesEmail.has(user.login.toLowerCase()), tokens: r.tokens.tokensOf(user.login) })
}
