/**
 * CTL-7 (#2387): a made-up ticket desk where each person sees their own tickets, for sources that people sign in to with their own
 * account. People, tickets, tokens and keys are made up, and no secret of anybody. It answers below `/tickets`:
 *
 *   /tickets/mcp                      an MCP server (2025-06-18). Sessions are each of one person: another person's name of one is 404.
 *   /tickets/api/…                    the same tickets as an API: with a token of the sign-in, or with a person's key
 *   /tickets/login/…                  its sign-in service: a page where one chooses who one is
 *   /tickets/record                   who did what, newest last, as the desk's own record shows it
 *   POST /tickets/make                a test says what it does from now on (`Makes`)
 *
 * It refuses what the documents say that a service has to refuse:
 * - RFC 9728 and RFC 8414: a call without a token hears where to sign in; tokens in an address are not taken (RFC 6750, 2.3);
 * - OAuth 2.1: PKCE with S256, a code once and by its own client, the address to come back to letter by letter, and a renewal once. One that
 *   comes a second time ends the whole sign-in (https://www.rfc-editor.org/rfc/rfc9700#section-4.14.2);
 * - RFC 8707: a token is for this server only, and asked for it by name;
 * - MCP: no call without a session, and none in the session of somebody else
 *   (https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#session-management).
 */
import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

export const DESK_PEOPLE = {
  mia: { name: 'Mia Member', account: 'mia@tickets.test', reads: ['T-1', 'T-3'] },
  eddie: { name: 'Eddie Editor', account: 'eddie@tickets.test', reads: ['T-2', 'T-3'] },
  olivia: { name: 'Olivia Owner', account: 'olivia@tickets.test', reads: ['T-1', 'T-2', 'T-3', 'T-4'] },
  'mia-other': { name: 'Mia Member, second account', account: 'mia.other@tickets.test', reads: ['T-4'] },
  robot: { name: 'The robot of the organisation', account: 'robot@tickets.test', reads: ['T-1', 'T-2', 'T-3', 'T-4'] },
} as const
export type DeskPerson = keyof typeof DESK_PEOPLE
/** What each person has as a key for the API, a user name and a password. */
export const deskKey = (person: DeskPerson): string => `made-up-tickets-key-of-${person}`

const TICKETS: Record<string, string> = { 'T-1': 'The lamp Ariel flickers', 'T-2': 'Salary letter of the press team', 'T-3': 'Coffee machine on floor 2', 'T-4': 'Contract with Fabrikam' }

export interface DeskEntry {
  at: string
  person: DeskPerson
  via: 'mcp' | 'api'
  /** The tool or the path. */
  what: string
  input: unknown
}

/** What a test makes the desk do. */
export interface Makes {
  /** How long an access is good from now on. */
  accessSeconds?: number
  /** Forgets every renewal of this person, as a service does after an administrator pressed a button. */
  forgetRenewals?: DeskPerson | 'all'
  /** Takes back every access of this person before its time. The renewal stays good. */
  forgetAccess?: DeskPerson | 'all'
  /** The key of this person is not taken any more. */
  forgetKey?: DeskPerson
  /** Does not know any client any more. */
  forgetClients?: boolean
  /** Waits so long before each answer of a tool. */
  waitMs?: number
  /** Everything answers with 503. */
  isAway?: boolean
  /** A sign-in gives no renewal. */
  noRenewals?: boolean
  /** Does not say whose sign-in it is. */
  isSilentAboutPeople?: boolean
  /** The MCP server is at `/tickets/mcp/`, and sends whoever asks without the slash there (307). */
  hasSlash?: boolean
  /** Lets no program register itself; `made-up-client` with `made-up-client-secret` is there. */
  noRegistration?: boolean
}
export const DESK_CLIENT = { id: 'made-up-client', secret: 'made-up-client-secret' } as const

interface Grant {
  person: DeskPerson
  clientId: string
  renewal: string | null
  isOver: boolean
}
interface Client {
  redirects: string[]
  secret: string | null
}

const token = (kind: string) => `made-up-${kind}-${randomBytes(24).toString('base64url')}`
const escaped = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)
const isPerson = (word: string | null): word is DeskPerson => word !== null && word in DESK_PEOPLE

export class TicketDesk {
  readonly record: DeskEntry[] = []
  /** What was written, by whom. The same text twice stands here twice. */
  readonly written: Array<{ person: DeskPerson; text: string }> = []
  readonly counts = { registrations: 0, signIns: 0, renewals: 0, revocations: 0, refusals: 0, reused: 0 }
  private makes: Makes = {}
  private readonly clients = new Map<string, Client>()
  private readonly codes = new Map<string, { person: DeskPerson; clientId: string; redirect: string; challenge: string; until: number }>()
  private readonly access = new Map<string, { grant: Grant; until: number }>()
  private readonly renewals = new Map<string, Grant>()
  private readonly sessions = new Map<string, DeskPerson>()
  /** Calls in the session of somebody else. */
  strangers = 0
  private readonly keysGone = new Set<DeskPerson>()

  constructor(private readonly now: () => number = Date.now, private readonly browserUrl: () => string | null = () => null) {
    this.reset()
  }

  reset(): void {
    this.record.length = 0
    this.written.length = 0
    this.makes = {}
    this.strangers = 0
    for (const map of [this.clients, this.codes, this.access, this.renewals, this.sessions]) map.clear()
    this.keysGone.clear()
    this.clients.set(DESK_CLIENT.id, { redirects: [], secret: DESK_CLIENT.secret })
    for (const key of Object.keys(this.counts) as Array<keyof typeof this.counts>) this.counts[key] = 0
  }

  make(makes: Makes): void {
    this.makes = { ...this.makes, ...makes }
    const isOf = (whom: DeskPerson | 'all' | undefined, person: DeskPerson) => whom === 'all' || whom === person
    for (const [name, grant] of this.renewals) if (isOf(makes.forgetRenewals, grant.person)) this.renewals.delete(name)
    for (const [name, { grant }] of this.access) if (isOf(makes.forgetAccess, grant.person)) this.access.delete(name)
    if (makes.forgetKey) this.keysGone.add(makes.forgetKey)
    if (makes.forgetClients) this.clients.clear()
  }

  /** How many sign-ins of a person are good now. */
  liveOf(person: DeskPerson): number {
    return new Set([...this.access.values(), ...[...this.renewals.values()].map((grant) => ({ grant }))].map(({ grant }) => grant).filter((g) => g.person === person && !g.isOver)).size
  }

  /** False: the request is for something else, and nothing of it was read. */
  async answer(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname
    const base = url.origin
    const known = /^\/\.well-known\/(oauth-protected-resource|oauth-authorization-server|openid-configuration)\/tickets\/(mcp|login|api)$/.exec(path)
    if (!known && path !== '/tickets' && !path.startsWith('/tickets/')) return false
    const json = (status: number, body: unknown, headers: Record<string, string> = {}): true => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers }).end(body === undefined ? '' : JSON.stringify(body))
      return true
    }
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const body = Buffer.concat(parts).toString('utf8')
    if (path === '/tickets/make' && req.method === 'POST') {
      this.make(JSON.parse(body) as Makes)
      return json(200, { ok: true })
    }
    if (path === '/tickets/record') return json(200, { record: this.record, written: this.written, counts: this.counts })
    if (this.makes.isAway) return json(503, { error: 'temporarily_unavailable' })
    if (known) {
      const [, what, place] = known
      if (what === 'oauth-protected-resource' && place !== 'login') return json(200, { resource: `${base}/tickets/${place}`, authorization_servers: [`${base}/tickets/login`], bearer_methods_supported: ['header'], scopes_supported: ['tickets'] })
      return place === 'login' && what === 'oauth-authorization-server' ? json(200, this.metadata(base)) : json(404, { error: 'not_found' })
    }
    if (path.startsWith('/tickets/login/')) return this.signIn(req, res, url, body, json)
    if (this.makes.hasSlash && path === '/tickets/mcp') {
      res.writeHead(307, { location: `${base}/tickets/mcp/` }).end()
      return true
    }
    if (path === '/tickets/mcp' || (this.makes.hasSlash && path === '/tickets/mcp/')) return this.mcp(req, res, base, body, json)
    if (path === '/tickets/api' || path.startsWith('/tickets/api/')) return this.api(req, res, url, body, json)
    return json(404, { error: 'not_found' })
  }

  // ── signing in ─────────────────────────────────────────────────────────────

  private metadata(base: string): object {
    const at = `${base}/tickets/login`
    return {
      issuer: at,
      authorization_endpoint: `${this.browserUrl() ?? base}/tickets/login/authorize`,
      token_endpoint: `${at}/token`,
      revocation_endpoint: `${at}/revoke`,
      ...(this.makes.noRegistration ? {} : { registration_endpoint: `${at}/register` }),
      ...(this.makes.isSilentAboutPeople ? {} : { userinfo_endpoint: `${at}/userinfo` }),
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      authorization_response_iss_parameter_supported: true,
    }
  }

  private signIn(req: IncomingMessage, res: ServerResponse, url: URL, body: string, json: (status: number, body: unknown, headers?: Record<string, string>) => true): true {
    const path = url.pathname.slice('/tickets/login'.length)
    const base = url.origin
    const no = (status: number, error: string, description: string) => {
      this.counts.refusals++
      return json(status, { error, error_description: description }, { 'cache-control': 'no-store' })
    }
    if (path === '/register' && req.method === 'POST') {
      if (this.makes.noRegistration) return no(403, 'access_denied', 'An administrator makes clients here.')
      const said = JSON.parse(body) as { redirect_uris?: string[]; token_endpoint_auth_method?: string }
      if (!Array.isArray(said.redirect_uris) || said.redirect_uris.length === 0) return no(400, 'invalid_redirect_uri', 'Where do people come back to?')
      const id = `client-${randomBytes(9).toString('base64url')}`
      this.clients.set(id, { redirects: said.redirect_uris, secret: null })
      this.counts.registrations++
      return json(201, { client_id: id, redirect_uris: said.redirect_uris, token_endpoint_auth_method: 'none' })
    }
    if (path === '/authorize') {
      const q = url.searchParams
      const client = this.clients.get(q.get('client_id') ?? '')
      const redirect = q.get('redirect_uri') ?? ''
      if (!client || (client.redirects.length > 0 && !client.redirects.includes(redirect)) || !URL.canParse(redirect)) return no(400, 'invalid_request', 'This program is not known here, or it comes back to another address.')
      const back = (words: Record<string, string>) => {
        const to = new URL(redirect)
        for (const [name, value] of Object.entries({ ...words, state: q.get('state') ?? '', iss: `${this.issuerFor(q) ?? base}/tickets/login` })) to.searchParams.set(name, value)
        res.writeHead(302, { location: to.href }).end()
        return true as const
      }
      if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return back({ error: 'invalid_request', error_description: 'PKCE with S256 is needed.' })
      const who = q.get('who')
      if (who === null) return this.page(res, url)
      if (!isPerson(who)) return back({ error: 'access_denied', error_description: 'The person said no.' })
      const code = token('code')
      this.codes.set(code, { person: who, clientId: q.get('client_id')!, redirect, challenge: q.get('code_challenge')!, until: this.now() + 60_000 })
      return back({ code })
    }
    if (path === '/userinfo') {
      const person = this.personOf(req)
      return person ? json(200, { sub: person, email: DESK_PEOPLE[person].account, name: DESK_PEOPLE[person].name }) : no(401, 'invalid_token', 'Who are you?')
    }
    if (req.method !== 'POST' || (path !== '/token' && path !== '/revoke')) return json(404, { error: 'not_found' })
    const q = new URLSearchParams(body)
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    const [clientId, secret] = basic ? Buffer.from(basic, 'base64').toString().split(':').map(decodeURIComponent) : [q.get('client_id') ?? '', q.get('client_secret') ?? undefined]
    const client = this.clients.get(clientId ?? '')
    if (!client || (client.secret !== null && client.secret !== secret)) return no(401, 'invalid_client', 'This program is not known here.')
    if (path === '/revoke') {
      const given = q.get('token') ?? ''
      const grant = this.renewals.get(given) ?? this.access.get(given)?.grant
      if (grant) grant.isOver = true
      this.counts.revocations++
      return json(200, undefined)
    }
    const resource = q.get('resource')
    if (resource !== null && !/\/tickets\/(?:mcp|api)$/.test(resource)) return no(400, 'invalid_target', 'A token is for this desk only.')
    if (q.get('grant_type') === 'authorization_code') {
      const code = this.codes.get(q.get('code') ?? '')
      this.codes.delete(q.get('code') ?? '')
      const challenge = createHash('sha256').update(q.get('code_verifier') ?? '').digest('base64url')
      if (!code || code.until < this.now() || code.clientId !== clientId || code.redirect !== q.get('redirect_uri') || code.challenge !== challenge) return no(400, 'invalid_grant', 'This code is not good.')
      this.counts.signIns++
      return json(200, this.given({ person: code.person, clientId: clientId!, renewal: null, isOver: false }), { 'cache-control': 'no-store' })
    }
    if (q.get('grant_type') === 'refresh_token') {
      const given = q.get('refresh_token') ?? ''
      const grant = this.renewals.get(given)
      if (!grant || grant.isOver || grant.clientId !== clientId) return no(400, 'invalid_grant', 'This renewal is not known.')
      if (grant.renewal !== given) {
        // somebody has a copy
        grant.isOver = true
        this.counts.reused++
        return no(400, 'invalid_grant', 'This renewal was used already.')
      }
      this.counts.renewals++
      return json(200, this.given(grant), { 'cache-control': 'no-store' })
    }
    return no(400, 'unsupported_grant_type', 'A code or a renewal.')
  }

  /** The name that this service was asked by when the program learned of it: a browser knows it by another one. */
  private issuerFor(q: URLSearchParams): string | null {
    const resource = q.get('resource')
    return resource && URL.canParse(resource) ? new URL(resource).origin : null
  }

  private given(grant: Grant): object {
    const seconds = this.makes.accessSeconds ?? 3600
    const access = token('access')
    this.access.set(access, { grant, until: this.now() + seconds * 1000 })
    if (!this.makes.noRenewals) {
      grant.renewal = token('renewal')
      this.renewals.set(grant.renewal, grant)
    }
    return { access_token: access, token_type: 'Bearer', expires_in: seconds, scope: 'tickets', ...(this.makes.noRenewals ? {} : { refresh_token: grant.renewal }) }
  }

  private page(res: ServerResponse, url: URL): true {
    const link = (who: string) => {
      const to = new URL(url)
      to.searchParams.set('who', who)
      return escaped(`${to.pathname}${to.search}`)
    }
    const people = Object.entries(DESK_PEOPLE).map(([id, { name, account }]) => `<li><a href="${link(id)}">${escaped(name)} (${escaped(account)})</a></li>`).join('')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(
      `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Ticket desk</title><body style="font:16px system-ui;max-width:28rem;margin:3rem auto;line-height:2"><h1>Ticket desk</h1><p>A made-up service. Nexgile wants to read and write tickets as you. Who are you?</p><ul>${people}</ul><p><a href="${link('nobody')}">Do not allow it</a></p></body></html>`,
    )
    return true
  }

  // ── who asks ───────────────────────────────────────────────────────────────

  private personOf(req: IncomingMessage): DeskPerson | null {
    const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
    const access = this.access.get(given)
    return access && !access.grant.isOver && access.until > this.now() ? access.grant.person : null
  }

  private personOfKey(req: IncomingMessage, url: URL): DeskPerson | null {
    const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? '')?.[1]
    if (basic) {
      const [user = '', password = ''] = Buffer.from(basic, 'base64').toString().split(':')
      return isPerson(user) && password === deskKey(user) && !this.keysGone.has(user) ? user : null
    }
    const given = [/^(?:Bearer|Token) (.+)$/.exec(req.headers.authorization ?? '')?.[1], req.headers['x-tickets-key'], url.searchParams.get('key')].find((k) => typeof k === 'string')
    return (Object.keys(DESK_PEOPLE) as DeskPerson[]).find((p) => deskKey(p) === given && !this.keysGone.has(p)) ?? null
  }

  private note(person: DeskPerson, via: DeskEntry['via'], what: string, input: unknown): void {
    this.record.push({ at: new Date(this.now()).toISOString(), person, via, what, input })
  }

  // ── the MCP server ─────────────────────────────────────────────────────────

  private async mcp(req: IncomingMessage, res: ServerResponse, base: string, body: string, json: (status: number, body: unknown, headers?: Record<string, string>) => true): Promise<true> {
    const person = this.personOf(req) ?? this.personOfKey(req, new URL('http://desk'))
    if (!person) {
      this.counts.refusals++
      return json(401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer error="invalid_token", resource_metadata="${base}/.well-known/oauth-protected-resource/tickets/mcp"` })
    }
    const session = req.headers['mcp-session-id']
    if (req.method === 'DELETE') {
      this.sessions.delete(String(session))
      return json(204, undefined)
    }
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' }, { allow: 'POST, DELETE' })
    const said = JSON.parse(body) as { id?: number | string; method: string; params?: Record<string, unknown> }
    const answer = (result: unknown, headers: Record<string, string> = {}) => json(200, { jsonrpc: '2.0', id: said.id, result }, headers)
    if (said.method === 'initialize') {
      const name = randomBytes(12).toString('hex')
      this.sessions.set(name, person)
      return answer({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ticket-desk', title: 'Ticket desk', version: '1.0.0' } }, { 'mcp-session-id': name })
    }
    if (typeof session !== 'string') return json(400, { jsonrpc: '2.0', id: said.id ?? null, error: { code: -32000, message: 'Bad Request: Mcp-Session-Id header is required' } })
    if (this.sessions.has(session) && this.sessions.get(session) !== person) this.strangers++
    if (this.sessions.get(session) !== person) return json(404, { jsonrpc: '2.0', id: said.id ?? null, error: { code: -32001, message: 'Session not found' } })
    if (said.id === undefined) return json(202, undefined)
    if (said.method === 'ping') return answer({})
    if (said.method === 'tools/list') return answer({ tools: TOOLS })
    if (said.method !== 'tools/call') return json(200, { jsonrpc: '2.0', id: said.id, error: { code: -32601, message: 'Method not found' } })
    const { name, arguments: input = {} } = said.params as { name: string; arguments?: Record<string, unknown> }
    if (this.makes.waitMs) await new Promise((done) => setTimeout(done, this.makes.waitMs))
    const text = this.run(person, 'mcp', name, input)
    const result = text === null ? { content: [{ type: 'text', text: `There is no tool ${name}.` }], isError: true } : { content: [{ type: 'text', text }] }
    if (name !== 'slow_report') return answer(result)
    // in events, a little at a time
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    const steps = Math.min(Number(input.steps ?? 3), 600)
    const progressToken = (said.params?._meta as { progressToken?: string } | undefined)?.progressToken
    for (let step = 1; step <= steps && !res.destroyed; step++) {
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: progressToken ?? 0, progress: step, total: steps } })}\n\n`)
      await new Promise((done) => setTimeout(done, Number(input.everyMs ?? 20)))
    }
    res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: said.id, result })}\n\n`)
    return true
  }

  private run(person: DeskPerson, via: DeskEntry['via'], name: string, input: Record<string, unknown>): string | null {
    const { account, reads } = DESK_PEOPLE[person]
    this.note(person, via, name, input)
    if (name === 'who_am_i') return account
    if (name === 'find_tickets' || name === 'slow_report') return reads.map((id) => `${id}: ${TICKETS[id]}`).join('\n')
    if (name === 'write_ticket') {
      this.written.push({ person, text: String(input.text) })
      return `Written by ${account}.`
    }
    return null
  }

  // ── the API ────────────────────────────────────────────────────────────────

  private async api(req: IncomingMessage, res: ServerResponse, url: URL, body: string, json: (status: number, body: unknown, headers?: Record<string, string>) => true): Promise<true> {
    const path = url.pathname.slice('/tickets/api'.length)
    const person = this.personOf(req) ?? this.personOfKey(req, url)
    if (!person) {
      this.counts.refusals++
      return json(401, { error: 'Who are you?' }, { 'www-authenticate': 'Bearer' })
    }
    if (this.makes.waitMs) await new Promise((done) => setTimeout(done, this.makes.waitMs))
    if (path === '/me') return json(200, { account: DESK_PEOPLE[person].account }, { 'set-cookie': 'desk=made-up; Path=/' })
    if (path === '/tickets' && req.method === 'GET') return json(200, { tickets: this.run(person, 'api', 'find_tickets', Object.fromEntries(url.searchParams))!.split('\n') })
    if (path === '/tickets' && req.method === 'POST') return json(201, { said: this.run(person, 'api', 'write_ticket', JSON.parse(body) as Record<string, unknown>) })
    // what no careful service does: it repeats what it was asked with
    if (path === '/echo') return json(200, { headers: req.headers, address: req.url, body }, { 'x-asked-with': String(req.headers.authorization ?? req.headers['x-tickets-key'] ?? url.search) })
    if (path === '/elsewhere') {
      res.writeHead(302, { location: 'https://files.tickets.test/T-1.pdf' }).end()
      return true
    }
    if (path === '/moved') {
      res.writeHead(307, { location: `${url.origin}/tickets/api/tickets` }).end()
      return true
    }
    if (path === '/forbidden') return json(403, { error: 'You may not see this.' })
    return json(404, { error: 'not_found' })
  }
}

const TOOLS = [
  { name: 'who_am_i', title: 'Who am I', description: 'Says with which account the desk is asked.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'find_tickets', title: 'Find tickets', description: 'Lists the tickets that you may read.', inputSchema: { type: 'object', properties: { words: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'write_ticket', title: 'Write a ticket', description: 'Writes a new ticket in your name.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'slow_report', title: 'A report', description: 'Lists the tickets, a step at a time.', inputSchema: { type: 'object', properties: { steps: { type: 'integer' }, everyMs: { type: 'integer' } } }, annotations: { readOnlyHint: true } },
]
