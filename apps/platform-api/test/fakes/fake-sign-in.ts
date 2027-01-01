/**
 * The place where the people of a made-up company sign in to a system with an MCP server (docs/specs/other-systems.md): an
 * authorization server as MCP asks for one. It tells what it can do (RFC 8414), lets a program register itself (RFC 7591), sends a
 * person back with a code that is good once and only with the secret behind it (PKCE), and gives tokens for the one server that they
 * were asked for (RFC 8707). A renewal token is good once: using it again ends the person's sign-in, as many real places do.
 *
 * `answer` is what a person does in the browser: they agree, or not. The local stack shows a page for it (`infra/dev/fake-documents.ts`).
 */
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

interface Client {
  id: string
  secret: string | null
  redirects: string[]
}
interface Grant {
  person: string
  clientId: string
  resource: string | null
  scope: string | null
  access: string
  refresh: string | null
  endsAt: number | null
}

export interface FakeSignIn extends SourceFake {
  readonly host: string
  readonly issuer: string
  /** Where a browser goes to sign in; the local stack puts its own page here. */
  page: string
  /** Takes programs that register themselves. */
  registers: boolean
  /** Protects a sign-in with PKCE and says so. */
  pkce: boolean
  /** How long an access is good, in seconds; null: it does not say. */
  accessSeconds: number | null
  /** Gives renewal tokens. */
  renews: boolean
  readonly clients: Map<string, Client>
  /** What came to the token address: how (`authorization_code`, `refresh_token`), and what was answered. */
  readonly asked: Array<{ grant: string; status: number }>
  /** A client that an administrator made by hand. */
  addClient(id: string, secret: string | null, redirect: string): void
  /** The person agrees (or null: they do not), at the address that the product opened: where the browser goes next. */
  answer(url: string, person: string | null): string
  /** Whose access this is, for `resource`; null when it is nobody's. */
  personOf(access: string | null, resource: string): string | null
  /** Their access ends before its time; it can be renewed. */
  endAccess(person: string): void
  /** They were signed out there: nothing of theirs is good any more. */
  signOut(person: string): void
  signedIn(): string[]
  /** Every token that was given, for tests that look for one where none may be. */
  readonly issued: string[]
}

const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url')
const challengeOf = (verifier: string) => new Bun.CryptoHasher('sha256').update(verifier).digest('base64url')

export function createFakeSignIn({ host, now = Date.now }: { host: string; now?: () => number }): FakeSignIn {
  const issuer = `https://${host}`
  const codes = new Map<string, { person: string; clientId: string; redirect: string; challenge: string; resource: string | null; scope: string | null }>()
  const used = new Map<string, Grant>()
  let grants: Grant[] = []
  const refuse = (status: number, error: string): SourceAnswer => ({ status, body: { error } })

  const fake: FakeSignIn = {
    host,
    issuer,
    page: `${issuer}/authorize`,
    registers: true,
    pkce: true,
    accessSeconds: 3600,
    renews: true,
    clients: new Map(),
    asked: [],
    issued: [],
    addClient: (id, secret, redirect) => void fake.clients.set(id, { id, secret, redirects: [redirect] }),
    answer(address, person) {
      const { searchParams: given } = new URL(address)
      const client = fake.clients.get(given.get('client_id') ?? '')
      const redirect = given.get('redirect_uri') ?? ''
      if (!client || !client.redirects.includes(redirect)) throw new Error('This program is not known here.')
      if (given.get('response_type') !== 'code' || given.get('code_challenge_method') !== 'S256' || !given.get('code_challenge')) throw new Error('This is no sign-in with PKCE.')
      const back = new URL(redirect)
      if (given.get('state')) back.searchParams.set('state', given.get('state')!)
      back.searchParams.set('iss', issuer)
      if (person === null) back.searchParams.set('error', 'access_denied')
      else {
        const code = random()
        codes.set(code, { person, clientId: client.id, redirect, challenge: given.get('code_challenge')!, resource: given.get('resource'), scope: given.get('scope') })
        back.searchParams.set('code', code)
      }
      return back.href
    },
    personOf: (access, resource) => grants.find((g) => g.access === access && g.resource === resource && (g.endsAt === null || g.endsAt > now()))?.person ?? null,
    endAccess: (person) => void grants.filter((g) => g.person === person).forEach((g) => (g.access = random())),
    signOut: (person) => void (grants = grants.filter((g) => g.person !== person)),
    signedIn: () => grants.map((g) => g.person),
    answersFor: (asked) => asked === host,
    failure: (status) => refuse(status, status >= 500 ? 'server_error' : 'invalid_request'),
    handle(request) {
      const { pathname } = request.url
      if (pathname === '/.well-known/oauth-authorization-server') return { status: 200, body: metadata() }
      if (pathname === '/register' && fake.registers) return register(request)
      const form = new URLSearchParams(Buffer.from(request.body).toString())
      if (pathname === '/token') {
        const answer = token(request, form)
        fake.asked.push({ grant: form.get('grant_type') ?? '', status: answer.status })
        return answer
      }
      if (pathname === '/revoke') {
        const client = clientOf(request, form)
        if (!client) return refuse(401, 'invalid_client')
        const given = form.get('token')
        // one of another program is none (RFC 7009, 2.1)
        grants = grants.filter((g) => g.clientId !== client.id || (g.refresh !== given && g.access !== given))
        return { status: 200 }
      }
      return refuse(404, 'not_found')
    },
  }

  const metadata = () => ({
    issuer,
    authorization_endpoint: fake.page,
    token_endpoint: `${issuer}/token`,
    revocation_endpoint: `${issuer}/revoke`,
    ...(fake.registers ? { registration_endpoint: `${issuer}/register` } : {}),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_basic'],
    ...(fake.pkce ? { code_challenge_methods_supported: ['S256'] } : {}),
    authorization_response_iss_parameter_supported: true,
  })

  function register(request: SourceRequest): SourceAnswer {
    const given = JSON.parse(Buffer.from(request.body).toString()) as { redirect_uris?: string[]; client_name?: string }
    if (!given.redirect_uris?.length) return refuse(400, 'invalid_redirect_uri')
    const id = `registered-${random().slice(0, 8)}`
    fake.clients.set(id, { id, secret: null, redirects: given.redirect_uris })
    return { status: 201, body: { ...given, client_id: id, token_endpoint_auth_method: 'none' } }
  }

  /** Who asks: by a password with the client's secret, or by its id alone where it has none. */
  function clientOf(request: SourceRequest, form: URLSearchParams): Client | null {
    const basic = /^Basic (.+)$/i.exec(request.headers.authorization ?? '')?.[1]
    const [id = '', secret = null] = basic ? Buffer.from(basic, 'base64').toString().split(':').map(decodeURIComponent) : [form.get('client_id') ?? '', form.get('client_secret')]
    const client = fake.clients.get(id)
    return client && client.secret === secret ? client : null
  }

  function token(request: SourceRequest, form: URLSearchParams): SourceAnswer {
    const client = clientOf(request, form)
    if (!client) return refuse(401, 'invalid_client')
    if (form.get('grant_type') === 'authorization_code') {
      const code = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      if (!code || code.clientId !== client.id || code.redirect !== form.get('redirect_uri') || code.challenge !== challengeOf(form.get('code_verifier') ?? '')) return refuse(400, 'invalid_grant')
      if (form.get('resource') !== code.resource) return refuse(400, 'invalid_target')
      return given({ person: code.person, clientId: client.id, resource: code.resource, scope: code.scope })
    }
    const refresh = form.get('refresh_token') ?? ''
    const stolen = used.get(refresh)
    if (stolen) grants = grants.filter((g) => g.person !== stolen.person)
    const grant = grants.find((g) => g.refresh === refresh && g.clientId === client.id)
    if (!grant) return refuse(400, 'invalid_grant')
    grants = grants.filter((g) => g !== grant)
    used.set(refresh, grant)
    return given(grant)
  }

  function given({ person, clientId, resource, scope }: Pick<Grant, 'person' | 'clientId' | 'resource' | 'scope'>): SourceAnswer {
    const grant: Grant = { person, clientId, resource, scope, access: random(), refresh: fake.renews ? random() : null, endsAt: fake.accessSeconds === null ? null : now() + fake.accessSeconds * 1000 }
    grants.push(grant)
    fake.issued.push(grant.access, ...(grant.refresh ? [grant.refresh] : []))
    return {
      status: 200,
      body: { access_token: grant.access, token_type: 'Bearer', ...(fake.accessSeconds === null ? {} : { expires_in: fake.accessSeconds }), ...(grant.refresh ? { refresh_token: grant.refresh } : {}), ...(scope ? { scope } : {}) },
    }
  }
  return fake
}
