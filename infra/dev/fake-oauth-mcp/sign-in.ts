/**
 * The made-up service that signs in to a made-up MCP server. It refuses what the documents say a service has to refuse:
 *
 * - OAuth 2.1 (draft-ietf-oauth-v2-1): PKCE with S256 only, the redirect address letter by letter, a code once, a refresh token once;
 * - RFC 8707: a question without `resource`, or with the address of another server;
 * - RFC 7523: a signed statement for another service, from before, for too long, or a second time;
 * - Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document): a document whose `client_id` is not its own address, that
 *   comes from another address after a redirect, or that holds a secret;
 * - RFC 7591: a registration without an address to come back to; RFC 9207: `iss` in every answer to a page.
 *
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization
 */
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'

export type ProofWay = 'none' | 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt'
export type KnownBy = 'document' | 'registration' | 'by_hand'

export interface SignInKind {
  /** How it knows a client. By hand: `BY_HAND` is there. */
  knownBy: readonly KnownBy[]
  proofs: readonly ProofWay[]
  /** Who signs in: a person on a page, a program for itself, or both. */
  who: ReadonlyArray<'person' | 'program'>
  /** Every right that there is. */
  scopes: readonly string[]
  /** Writes its name into each answer to a page (RFC 9207). */
  tellsIssuer?: boolean
  tokenSeconds?: number
}

export interface Reply {
  status: number
  headers?: Record<string, string>
  body?: unknown
}
export interface Question {
  method: string
  /** Below the address of the service: `/token`. */
  path: string
  query: URLSearchParams
  headers: Record<string, string>
  body: string
}

/** The client that an administrator has made there. Made up, and no secret of anybody. */
export const BY_HAND = { clientId: 'nexgile-agents', clientSecret: 'made-up-client-secret' } as const
export const PEOPLE = ['mia', 'omar'] as const

interface KnownClient {
  redirectUris: string[]
  proof: ProofWay
  secret: string | null
  keys: Array<Record<string, string>>
}
interface Grant {
  clientId: string
  person: string | null
  scopes: string[]
  /** The one that may be used next. An older one ends the grant. */
  refresh: string | null
  isOver: boolean
}
interface Given {
  grant: Grant
  scopes: string[]
  until: number
}
interface Code {
  clientId: string
  redirectUri: string
  challenge: string
  scopes: string[]
  person: string
  until: number
}

export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, text: string, readonly headers: Record<string, string> = {}) {
    super(text)
  }
}

const one = (prefix: string): string => `${prefix}-${randomBytes(18).toString('base64url')}`
const wordsOf = (text: string | null): string[] => (text ?? '').split(' ').filter((word) => word !== '')
const escaped = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

export class MadeUpSignIn {
  /** Changed by a test: what it answers from now on. */
  kind: SignInKind
  readonly counts = { documents: 0, registrations: 0, pages: 0, tokens: 0, renewals: 0, refusals: 0 }
  private readonly registered = new Map<string, KnownClient>()
  private readonly codes = new Map<string, Code>()
  private readonly grants = new Set<Grant>()
  private readonly tokens = new Map<string, Given>()
  private readonly old = new Map<string, Grant>()
  private readonly usedStatements = new Set<string>()

  constructor(
    /** Its name, which is its address too. */
    readonly issuer: string,
    /** The server for which its tokens are. */
    readonly resource: string,
    kind: SignInKind,
    private readonly now: () => number,
  ) {
    this.kind = kind
  }

  /** RFC 8414. */
  metadata(): Record<string, unknown> {
    const { knownBy, proofs, who, scopes, tellsIssuer = true } = this.kind
    return {
      issuer: this.issuer,
      ...(who.includes('person') && { authorization_endpoint: `${this.issuer}/authorize`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'] }),
      token_endpoint: `${this.issuer}/token`,
      ...(knownBy.includes('registration') && { registration_endpoint: `${this.issuer}/register` }),
      client_id_metadata_document_supported: knownBy.includes('document'),
      token_endpoint_auth_methods_supported: proofs,
      ...(proofs.includes('private_key_jwt') && { token_endpoint_auth_signing_alg_values_supported: ['ES256'] }),
      grant_types_supported: [...(who.includes('person') ? ['authorization_code', 'refresh_token'] : []), ...(who.includes('program') ? ['client_credentials'] : [])],
      authorization_response_iss_parameter_supported: tellsIssuer,
      scopes_supported: scopes,
    }
  }

  async answer(question: Question): Promise<Reply> {
    try {
      const { method, path } = question
      if (path === '/authorize' && method === 'GET') return await this.page(question.query)
      if (path === '/token' && method === 'POST') return { status: 200, headers: { 'cache-control': 'no-store' }, body: await this.token(question) }
      if (path === '/register' && method === 'POST' && this.kind.knownBy.includes('registration')) return { status: 201, body: this.register(question.body) }
      return { status: 404, body: { error: 'not_found' } }
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      this.counts.refusals++
      return { status: error.status, headers: error.headers, body: { error: error.code, error_description: error.message } }
    }
  }

  /** What a token may do here, or null: it is none of this service, it has ended, or its person took it back. */
  rightsOf(token: string): { scopes: string[]; person: string | null } | null {
    const given = this.tokens.get(token)
    return given && !given.grant.isOver && given.until > this.now() ? { scopes: given.scopes, person: given.grant.person } : null
  }

  /** Every access ends now, as when somebody takes it back. */
  endAll(): void {
    for (const grant of this.grants) grant.isOver = true
  }

  /** Every access token ends now, and the way to a new one stays. */
  endTokens(): void {
    this.tokens.clear()
  }

  private async clientOf(id: string): Promise<KnownClient> {
    const { knownBy } = this.kind
    if (knownBy.includes('by_hand') && id === BY_HAND.clientId) return { redirectUris: [], proof: this.kind.proofs.includes('client_secret_basic') ? 'client_secret_basic' : 'client_secret_post', secret: BY_HAND.clientSecret, keys: [] }
    const registered = this.registered.get(id)
    if (registered) return registered
    if (knownBy.includes('document') && URL.canParse(id)) return await this.readDocument(id)
    throw new Refused(401, 'invalid_client', 'There is no such client')
  }

  /** The real services take "https:" alone. This one also takes an address of this machine, because nothing else is there. */
  private async readDocument(id: string): Promise<KnownClient> {
    const { protocol, hostname, pathname, hash } = new URL(id)
    if (protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(hostname)) throw new Refused(401, 'invalid_client', 'The address of a client begins with https:')
    if (pathname === '/' || hash !== '') throw new Refused(401, 'invalid_client', 'The address of a client has a path, and no "#"')
    this.counts.documents++
    const response = await fetch(id, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5_000) }).catch(() => null)
    if (response?.status !== 200) throw new Refused(401, 'invalid_client', 'The document of the client cannot be read')
    const said = (await response.json().catch(() => null)) as Record<string, any> | null
    if (said?.client_id !== id) throw new Refused(401, 'invalid_client', 'The document is that of another client')
    if ('client_secret' in said || ['client_secret_basic', 'client_secret_post'].includes(said.token_endpoint_auth_method)) throw new Refused(401, 'invalid_client', 'A client that is known by its document has no secret')
    if (!Array.isArray(said.redirect_uris) || said.redirect_uris.length === 0) throw new Refused(401, 'invalid_client', 'The document names no address to come back to')
    return { redirectUris: said.redirect_uris, proof: said.token_endpoint_auth_method ?? 'none', secret: null, keys: said.jwks?.keys ?? [] }
  }

  private register(body: string): Record<string, unknown> {
    const asked = JSON.parse(body) as Record<string, any>
    const { redirect_uris: redirectUris = [], token_endpoint_auth_method: proof = 'client_secret_basic', grant_types: grants = ['authorization_code'] } = asked
    if (!this.kind.proofs.includes(proof)) throw new Refused(400, 'invalid_client_metadata', `${proof} is not possible here`)
    if (grants.includes('authorization_code') && redirectUris.length === 0) throw new Refused(400, 'invalid_redirect_uri', 'Where do people come back to?')
    if (redirectUris.some((uri: string) => !URL.canParse(uri) || (new URL(uri).protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(uri).hostname)))) throw new Refused(400, 'invalid_redirect_uri', 'An address to come back to begins with https:, or is on this machine')
    this.counts.registrations++
    const client: KnownClient = { redirectUris, proof, secret: proof === 'none' ? null : one('made-up-secret'), keys: [] }
    const id = one('client')
    this.registered.set(id, client)
    return { ...asked, client_id: id, client_id_issued_at: Math.floor(this.now() / 1000), ...(client.secret !== null && { client_secret: client.secret, client_secret_expires_at: 0 }), token_endpoint_auth_method: proof }
  }

  /** A page with the made-up people. What is wrong with the client or its address is said here and sent nowhere. */
  private async page(query: URLSearchParams): Promise<Reply> {
    const client = await this.clientOf(query.get('client_id') ?? '')
    const redirectUri = query.get('redirect_uri') ?? ''
    // a client made by hand has the address that its administrator wrote down, which is this one
    if (client.redirectUris.length > 0 ? !client.redirectUris.includes(redirectUri) : !URL.canParse(redirectUri)) throw new Refused(400, 'invalid_request', 'This address to come back to is not the one of the client')
    const back = (values: Record<string, string>): string => {
      const url = new URL(redirectUri)
      for (const [name, value] of Object.entries({ ...values, ...(query.has('state') && { state: query.get('state')! }), ...((this.kind.tellsIssuer ?? true) && { iss: this.issuer }) })) url.searchParams.set(name, value)
      return url.href
    }
    const problem = this.problemOfPage(query)
    if (problem) return { status: 302, headers: { location: back({ error: problem }) } }
    const scopes = wordsOf(query.get('scope'))
    const answer = query.get('made_up_answer')
    if (answer === 'no') return { status: 302, headers: { location: back({ error: 'access_denied' }) } }
    if (answer !== null && (PEOPLE as readonly string[]).includes(answer)) {
      const code = one('code')
      this.codes.set(code, { clientId: query.get('client_id')!, redirectUri, challenge: query.get('code_challenge')!, scopes, person: answer, until: this.now() + 60_000 })
      return { status: 302, headers: { location: back({ code }) } }
    }
    this.counts.pages++
    const button = (value: string, text: string) => `<button name="made_up_answer" value="${value}">${text}</button>`
    const hidden = [...query].filter(([name]) => name !== 'made_up_answer').map(([name, value]) => `<input type="hidden" name="${escaped(name)}" value="${escaped(value)}">`).join('')
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Made-up sign-in</title><h1>Made-up sign-in</h1><p>A program wants to use ${escaped(this.resource)} for you.</p><p>Rights: ${escaped(scopes.join(', ') || 'none named')}</p><form method="get">${hidden}${PEOPLE.map((person) => button(person, `Agree as ${person[0]!.toUpperCase()}${person.slice(1)}`)).join(' ')} ${button('no', 'Say no')}</form></html>`,
    }
  }

  private problemOfPage(query: URLSearchParams): string | null {
    if (query.get('response_type') !== 'code') return 'unsupported_response_type'
    if (query.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(query.get('code_challenge') ?? '')) return 'invalid_request'
    if (query.get('resource') !== this.resource) return 'invalid_target'
    return this.unknownScope(wordsOf(query.get('scope'))) ? 'invalid_scope' : null
  }

  private unknownScope(scopes: readonly string[]): string | undefined {
    return scopes.find((scope) => !this.kind.scopes.includes(scope) && scope !== 'offline_access')
  }

  private async token({ headers, body }: Question): Promise<Record<string, unknown>> {
    if (headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw new Refused(400, 'invalid_request', 'Send a form')
    const form = new URLSearchParams(body)
    for (const name of new Set(form.keys())) if (form.getAll(name).length > 1) throw new Refused(400, 'invalid_request', `${name} stands there twice`)
    const { id, client } = await this.proven(form, headers)
    if (form.get('resource') !== this.resource) throw new Refused(400, 'invalid_target', 'A token is for one server, and this service signs in to another one')
    switch (form.get('grant_type')) {
      case 'client_credentials': {
        if (!this.kind.who.includes('program')) throw new Refused(400, 'unauthorized_client', 'A program cannot sign in for itself here')
        if (client.proof === 'none') throw new Refused(401, 'invalid_client', 'A program has to prove who it is')
        const scopes = wordsOf(form.get('scope'))
        const unknown = this.unknownScope(scopes)
        if (unknown !== undefined) throw new Refused(400, 'invalid_scope', `There is no right "${unknown}"`)
        const grant: Grant = { clientId: id, person: null, scopes, refresh: null, isOver: false }
        this.grants.add(grant)
        this.counts.tokens++
        return this.give(grant)
      }
      case 'authorization_code': {
        const code = this.codes.get(form.get('code') ?? '')
        this.codes.delete(form.get('code') ?? '')
        if (!code || code.until < this.now() || code.clientId !== id || code.redirectUri !== form.get('redirect_uri')) throw new Refused(400, 'invalid_grant', 'This code is not good')
        if (createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) throw new Refused(400, 'invalid_grant', 'The code was asked for by somebody else')
        const grant: Grant = { clientId: id, person: code.person, scopes: code.scopes, refresh: one('refresh'), isOver: false }
        this.grants.add(grant)
        this.counts.tokens++
        return this.give(grant)
      }
      case 'refresh_token': {
        const given = form.get('refresh_token') ?? ''
        const used = this.old.get(given)
        // OAuth 2.1, 4.3.1: somebody else has it too
        if (used) used.isOver = true
        const grant = [...this.grants].find((grant) => grant.refresh === given)
        if (!grant || grant.isOver || grant.clientId !== id) throw new Refused(400, 'invalid_grant', 'This access is over')
        this.old.set(given, grant)
        grant.refresh = one('refresh')
        this.counts.renewals++
        return this.give(grant)
      }
      default:
        throw new Refused(400, 'unsupported_grant_type', 'This way is not known here')
    }
  }

  private give(grant: Grant): Record<string, unknown> {
    const { tokenSeconds = 3600 } = this.kind
    const token = one('made-up-token')
    this.tokens.set(token, { grant, scopes: grant.scopes, until: this.now() + tokenSeconds * 1000 })
    return { access_token: token, token_type: 'Bearer', expires_in: tokenSeconds, ...(grant.scopes.length > 0 && { scope: grant.scopes.join(' ') }), ...(grant.refresh !== null && { refresh_token: grant.refresh }) }
  }

  /** Who asks, as it has shown it. */
  private async proven(form: URLSearchParams, headers: Record<string, string>): Promise<{ id: string; client: KnownClient }> {
    const no = (text: string): Refused => new Refused(401, 'invalid_client', text, { 'www-authenticate': 'Basic realm="made-up"' })
    const basic = /^Basic (.+)$/.exec(headers.authorization ?? '')?.[1]
    if (basic !== undefined) {
      const [id = '', secret = ''] = Buffer.from(basic, 'base64').toString('utf8').split(':').map(decodeURIComponent)
      const client = await this.clientOf(id)
      if (client.proof !== 'client_secret_basic' || client.secret !== secret || form.has('client_secret') || form.has('client_assertion')) throw no('This is not how the client proves who it is')
      return { id, client }
    }
    const id = form.get('client_id') ?? ''
    const client = await this.clientOf(id)
    const secret = form.get('client_secret')
    const statement = form.get('client_assertion')
    if (client.proof === 'client_secret_post' && secret !== null && secret === client.secret && statement === null) return { id, client }
    if (client.proof === 'private_key_jwt' && this.kind.proofs.includes('private_key_jwt') && statement !== null && form.get('client_assertion_type') === 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') {
      const problem = this.problemOf(statement, id, client)
      if (problem !== null) throw no(problem)
      return { id, client }
    }
    if ((client.proof === 'none' || client.proof === 'private_key_jwt') && this.kind.proofs.includes('none') && secret === null && statement === null) return { id, client: { ...client, proof: 'none' } }
    throw no('This is not how the client proves who it is')
  }

  private problemOf(statement: string, id: string, { keys }: KnownClient): string | null {
    const [head = '', claims = '', signature = ''] = statement.split('.')
    const { alg, kid } = JSON.parse(Buffer.from(head, 'base64url').toString()) as Record<string, string>
    const { iss, sub, aud, jti, exp, iat } = JSON.parse(Buffer.from(claims, 'base64url').toString()) as Record<string, any>
    const key = keys.find((key) => key.kid === kid)
    if (alg !== 'ES256' || !key) return 'It is signed with a key that the client does not name'
    if (!verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: { kty: key.kty!, crv: key.crv!, x: key.x!, y: key.y! }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))) return 'The signature is not right'
    if (iss !== id || sub !== id) return 'It speaks about another client'
    if (aud !== this.issuer) return 'It is for another service'
    const at = this.now() / 1000
    if (typeof exp !== 'number' || exp < at || exp > at + 600 || (typeof iat === 'number' && iat > at + 60)) return 'It holds no more, or for too long'
    if (typeof jti !== 'string' || this.usedStatements.has(jti)) return 'It was used before'
    this.usedStatements.add(jti)
    return null
  }
}
