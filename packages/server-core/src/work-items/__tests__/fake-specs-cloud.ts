/**
 * A fake Nexgile Cloud for HND-03's tests: HND-01's Specs MCP server (every tool, built with the SDK's `McpServer`
 * and `WebStandardStreamableHTTPServerTransport`, one server per request as platform-api runs it: stateless, JSON
 * answers) and HND-06's OAuth 2.1 endpoints (metadata, an authorize that approves at once, token with rotation,
 * revoke). It is a Web-standard `handle(Request): Promise<Response>`, so `Bun.serve` (unit tests,
 * `serve-fake-specs-cloud.ts`) and Node's http server (`apps/electron/e2e/support/fake-specs-cloud.ts`) can both serve it.
 *
 * Fixture: organisation `acme-dev`, projects NEX ("Specs demo") and WEB ("Web app"), 30 items (NEX-1 to NEX-15, WEB-1 to
 * WEB-15), 12 of them assigned to the signed-in person (`ME`) and none of those done or canceled; NEX-2 "Add a health
 * check" names the repository `acme/web`; NEX-3 is Dana's. The NEX items are of the spec "Health checks" (`STORIES`: two of
 * its stories have tasks) and the WEB items of "The web app", WEB-11 of none.
 *
 * What a test can change: `validTokens` (bearer tokens the MCP endpoint takes), `queueHttp` (the next POSTs' HTTP
 * answers: 503 `mcp_disabled`, 403 `legal_not_accepted`, 429 with `Retry-After`, 401), `answerAll` (every POST's HTTP
 * answer until it is null again), `extraKey` (each answer
 * carries a key HND-01's schema does not have), `activeRuns` (items with another person's cloud run), `cloudOff` (no item
 * can be handed to the cloud), `coworkOff` (its projects say that they are not in Cowork). What it reads:
 * `initializes`, `calls` (tool name and arguments), `comments`, `pullRequests`, `httpAnswers` (statuses answered).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  SPECS_MCP_TOOLS,
  type SpecsMcpToolInput,
  type SpecsMcpToolName,
  type SpecsMcpToolOutput,
} from '@nexgile/platform-client/mcp-tools'

type Status = SpecsMcpToolOutput<'get_work_item'>['status']
type Person = { id: string; name: string | null }
/** WI-4: a status's name in the tools' answers; the fake's projects keep the categories' own names. */
const STATUS_NAMES: Readonly<Record<Status, string>> = {
  backlog: 'Backlog',
  ready: 'Ready',
  blocked: 'Blocked',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  canceled: 'Canceled',
}

export const FAKE_ORG = { id: '0b0f6d1e-6c1a-4f7a-9d55-3c2b1a0e9f01', slug: 'acme-dev', name: 'Acme Dev' }
export const ME: Person = { id: '5f1c8a52-3d4e-4b6f-8a7c-1e2d3c4b5a61', name: 'Edith' }
export const DANA: Person = { id: '7a2b9c63-4e5f-4c7a-9b8d-2f3e4d5c6b72', name: 'Dana' }
export const ME_EMAIL = 'editor@acme.test'

const PROJECTS = [
  { id: '1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e51', key: 'NEX', name: 'Specs demo', repository: 'acme/specs-demo' },
  { id: '2e3f4051-6b7c-4d8e-9fa0-1b2c3d4e5f62', key: 'WEB', name: 'Web app', repository: 'acme/web' },
] as const

/** The keys assigned to `ME` in the fixture (12). */
export const MY_KEYS = ['NEX-1', 'NEX-2', 'NEX-4', 'NEX-6', 'NEX-8', 'NEX-10', 'WEB-1', 'WEB-3', 'WEB-5', 'WEB-7', 'WEB-9', 'WEB-11'] as const

/** The stories of the spec "Health checks" that have tasks: one is all of `ME`'s with a task done, in the other Dana has one. */
export const STORIES = [
  { id: '1', title: 'A monitor asks whether the service is up', keys: ['NEX-6', 'NEX-7', 'NEX-8'] },
  { id: '2', title: 'The team hears of an outage', keys: ['NEX-10', 'NEX-12'] },
] as const

const OPEN_STATUSES: Status[] = ['backlog', 'ready', 'in_progress', 'blocked', 'in_review']
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'] as const
const TYPES = ['feature', 'bug', 'chore', 'test', 'docs'] as const

export interface FakeWorkItem {
  id: string
  projectKey: string
  key: string
  title: string
  status: Status
  priority: (typeof PRIORITIES)[number]
  type: (typeof TYPES)[number]
  assignee: Person | null
  blockedReason: string | null
  brief: string
  acceptance: string[]
  repositories: string[]
  updatedAt: string
  version: number
}

function uuidOf(n: number): string {
  const hex = n.toString(16).padStart(12, '0')
  return `9c0d1e2f-3a4b-4c5d-8e6f-${hex}`
}

function fixtureItems(): FakeWorkItem[] {
  const items: FakeWorkItem[] = []
  let n = 0
  for (const project of PROJECTS) {
    for (let i = 1; i <= 15; i += 1) {
      n += 1
      const key = `${project.key}-${i}`
      const mine = (MY_KEYS as readonly string[]).includes(key)
      const assignee = mine ? ME : key === 'NEX-3' || i % 3 === 0 ? DANA : null
      // Mine are open; a few of the others are done or canceled (left out of the default list)
      const status: Status = mine ? OPEN_STATUSES[i % OPEN_STATUSES.length]! : i % 7 === 0 ? 'done' : i % 11 === 0 ? 'canceled' : OPEN_STATUSES[(i + 2) % OPEN_STATUSES.length]!
      const title = key === 'NEX-2' ? 'Add a health check' : `${project.name} item ${i}`
      items.push({
        id: uuidOf(n),
        projectKey: project.key,
        key,
        title,
        status: key === 'NEX-2' ? 'ready' : status,
        priority: PRIORITIES[i % PRIORITIES.length]!,
        type: TYPES[i % TYPES.length]!,
        assignee,
        blockedReason: status === 'blocked' && key !== 'NEX-2' ? 'Waiting for the design review.' : null,
        brief: `## ${title}\n\nWhat to do for ${key}. **Text written by people.**`,
        acceptance: [`${key} works`, 'The tests pass'],
        repositories: key === 'NEX-2' ? ['acme/web'] : [project.repository],
        updatedAt: new Date(Date.UTC(2026, 10, 1, 8, 0, 0) + n * 60_000).toISOString(),
        version: 1,
      })
    }
  }
  return items
}

const storyOf = (key: string): (typeof STORIES)[number] | undefined => STORIES.find(story => (story.keys as readonly string[]).includes(key))

export interface FakeHttpAnswer {
  status: number
  code?: string
  retryAfter?: string
}

interface ToolAnswer {
  isError?: boolean
  structuredContent: Record<string, unknown>
  content: Array<{ type: 'text'; text: string }>
}

const ok = (result: object, text = 'ok'): ToolAnswer => ({ structuredContent: result as Record<string, unknown>, content: [{ type: 'text', text }] })
const refuse = (code: string, message: string, details?: Record<string, unknown>): ToolAnswer => ({
  isError: true,
  structuredContent: { code, message, ...(details ? { details } : {}) },
  content: [{ type: 'text', text: message }],
})

export class FakeSpecsCloud {
  /** The address the fake is served at (set by whoever serves it). */
  address = 'http://127.0.0.1:0'
  items: FakeWorkItem[] = fixtureItems()
  /** What the sign-in offers and gives. */
  scopes: readonly string[] = ['specs:read', 'specs:write']
  readonly validTokens = new Set<string>()
  /** Every token that still counts, also those for `/api`, with what it was given for. */
  readonly scopesOf = new Map<string, readonly string[]>()
  /** The next POSTs to /mcp answer these, in order. */
  readonly httpQueue: FakeHttpAnswer[] = []
  /** Every POST to /mcp answers this (after the queue), until it is null again. */
  answerAll: FakeHttpAnswer | null = null
  /** CWK-1: the organisation switched the specs in Cowork off. */
  coworkOff = false
  /** Every answer carries a key HND-01's schema does not have, as the answers of a newer cloud do. */
  extraKey = false
  /** Every answer lacks this key. */
  missingKey: string | null = null
  /** Items with another person's active cloud run (`run_active`). */
  readonly activeRuns = new Set<string>()
  /** `get_work_item` offers no start in the cloud. */
  cloudOff = false
  /** Answers every MCP POST with a delay (ms). */
  delayMs = 0

  initializes = 0
  readonly calls: Array<{ name: string; args: Record<string, unknown> }> = []
  readonly comments: Array<{ key: string; body: string }> = []
  readonly pullRequests: Array<{ key: string; url: string }> = []
  readonly httpAnswers: number[] = []
  private readonly requestIds = new Map<string, ToolAnswer>()

  // OAuth (e2e)
  readonly authorizes: URL[] = []
  readonly exchanges: URLSearchParams[] = []
  readonly revoked: URLSearchParams[] = []
  /** The next authorize answers with this state / iss instead of the asked one (the mismatch checks). */
  authorizeOverride: { state?: string; iss?: string } | null = null
  private tokenCount = 0
  private readonly refreshTokens = new Map<string, { family: number; resource: string }>()
  private readonly codes = new Map<string, { resources: string[]; redirectUri: string }>()
  private readonly familyTokens = new Map<number, Set<string>>()

  queueHttp(...answers: FakeHttpAnswer[]): void {
    this.httpQueue.push(...answers)
  }

  callsOf(name: SpecsMcpToolName): Array<Record<string, unknown>> {
    return this.calls.filter(call => call.name === name).map(call => call.args)
  }

  item(key: string): FakeWorkItem {
    const found = this.items.find(item => item.key === key)
    if (!found) throw new Error(`No fixture item ${key}`)
    return found
  }

  /** A person changes an item on the web (bumps the version). */
  change(key: string, change: Partial<Pick<FakeWorkItem, 'status' | 'assignee' | 'title'>>): void {
    const item = this.item(key)
    Object.assign(item, change)
    item.version += 1
    item.updatedAt = new Date().toISOString()
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    if (path === '/mcp') return this.mcp(request)
    if (path === '/.well-known/oauth-authorization-server') return Response.json(this.metadata())
    if (path.startsWith('/.well-known/oauth-protected-resource')) {
      return Response.json({ resource: `${this.address}/mcp`, authorization_servers: [this.address], scopes_supported: this.scopes, bearer_methods_supported: ['header'] })
    }
    if (path === '/api/v1/oauth/authorize') return this.authorize(url)
    if (path === '/api/v1/oauth/token' && request.method === 'POST') return this.token(new URLSearchParams(await request.text()))
    if (path === '/api/v1/oauth/revoke' && request.method === 'POST') return this.revoke(new URLSearchParams(await request.text()))
    if (path === '/' || path.startsWith('/o/')) return new Response('<!doctype html><title>Nexgile Cloud</title><p>Fake web app</p>', { headers: { 'content-type': 'text/html' } })
    return new Response('not found', { status: 404 })
  }

  // ---------------------------------------------------------------------------------------------------------- OAuth

  metadata(): Record<string, unknown> {
    return {
      issuer: this.address,
      authorization_endpoint: `${this.address}/api/v1/oauth/authorize`,
      token_endpoint: `${this.address}/api/v1/oauth/token`,
      revocation_endpoint: `${this.address}/api/v1/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: this.scopes,
      authorization_response_iss_parameter_supported: true,
    }
  }

  /** Approves at once: redirects to `redirect_uri` with a code, the state and the issuer. */
  private authorize(url: URL): Response {
    this.authorizes.push(url)
    const redirectUri = url.searchParams.get('redirect_uri')
    if (!redirectUri) return new Response('redirect_uri missing', { status: 400 })
    const code = `ngac_${this.authorizes.length}`
    const resources = url.searchParams.getAll('resource')
    this.codes.set(code, { resources: resources.length > 0 ? resources : [`${this.address}/mcp`], redirectUri })
    const back = new URL(redirectUri)
    back.searchParams.set('code', code)
    back.searchParams.set('state', this.authorizeOverride?.state ?? url.searchParams.get('state') ?? '')
    back.searchParams.set('iss', this.authorizeOverride?.iss ?? this.address)
    this.authorizeOverride = null
    return new Response(null, { status: 302, headers: { location: back.href } })
  }

  private issue(family: number, resource: string): Record<string, unknown> {
    this.tokenCount += 1
    const kind = resource.endsWith('/api') ? 'api' : 'mcp'
    const access = `ngat_${kind}_${this.tokenCount}`
    const refresh = `ngrt_${this.tokenCount}`
    if (kind === 'mcp') this.validTokens.add(access)
    this.scopesOf.set(access, this.scopes)
    const tokens = this.familyTokens.get(family) ?? new Set<string>()
    tokens.add(access)
    this.familyTokens.set(family, tokens)
    this.refreshTokens.set(refresh, { family, resource })
    return { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: refresh, scope: this.scopes.join(' ') }
  }

  private token(form: URLSearchParams): Response {
    const invalid = (description: string) => Response.json({ error: 'invalid_grant', error_description: description }, { status: 400 })
    if (form.get('grant_type') === 'authorization_code') {
      this.exchanges.push(form)
      const code = this.codes.get(form.get('code') ?? '')
      if (!code) return invalid('The code is not valid.')
      this.codes.delete(form.get('code') ?? '')
      const resource = form.get('resource') ?? code.resources[0]!
      return Response.json(this.issue(this.tokenCount + 1, resource))
    }
    if (form.get('grant_type') === 'refresh_token') {
      const known = this.refreshTokens.get(form.get('refresh_token') ?? '')
      if (!known) return invalid('The refresh token is not valid.')
      this.refreshTokens.delete(form.get('refresh_token') ?? '')
      return Response.json(this.issue(known.family, form.get('resource') ?? known.resource))
    }
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400 })
  }

  /** Somebody signs this computer out in the web app: no token counts any more, and none can be renewed. */
  endSignIns(): void {
    this.validTokens.clear()
    this.scopesOf.clear()
    this.refreshTokens.clear()
  }

  /** RFC 7009: revoking a refresh token ends its family (its access tokens stop working). */
  private revoke(form: URLSearchParams): Response {
    this.revoked.push(form)
    const known = this.refreshTokens.get(form.get('token') ?? '')
    if (known) {
      for (const token of this.familyTokens.get(known.family) ?? []) {
        this.validTokens.delete(token)
        this.scopesOf.delete(token)
      }
      for (const [refresh, value] of this.refreshTokens) if (value.family === known.family) this.refreshTokens.delete(refresh)
    }
    this.validTokens.delete(form.get('token') ?? '')
    return new Response(null, { status: 200 })
  }

  // ------------------------------------------------------------------------------------------------------------ MCP

  private httpError(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
    this.httpAnswers.push(status)
    return Response.json({ error: { code, message, requestId: `req_${this.httpAnswers.length}` } }, { status, headers })
  }

  private async mcp(request: Request): Promise<Response> {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } })
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs))
    const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
    if (!token || !this.validTokens.has(token)) {
      return this.httpError(401, 'unauthenticated', 'Sign in again.', {
        'WWW-Authenticate': `Bearer resource_metadata="${this.address}/.well-known/oauth-protected-resource/mcp"`,
      })
    }
    const queued = this.httpQueue.shift() ?? this.answerAll
    if (queued) {
      const headers: Record<string, string> = queued.retryAfter ? { 'Retry-After': queued.retryAfter } : {}
      return this.httpError(queued.status, queued.code ?? 'error', `Fake answer ${queued.status}`, headers)
    }
    const body = await request.json() as unknown
    const messages = Array.isArray(body) ? body : [body]
    for (const message of messages) {
      const m = message as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }
      if (m.method === 'initialize') this.initializes += 1
      if (m.method === 'tools/call' && m.params?.name) this.calls.push({ name: m.params.name, args: m.params.arguments ?? {} })
    }
    const server = this.server()
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      const headers = new Headers(request.headers)
      headers.delete('content-length')
      const res = await transport.handleRequest(new Request(request.url, { method: 'POST', headers }), { parsedBody: body })
      this.httpAnswers.push(res.status)
      return new Response(await res.arrayBuffer(), { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' } })
    } finally {
      await server.close()
    }
  }

  /** One server per request; tools take HND-01's input schemas and declare no output schema (so `extraKey` reaches the client). */
  private server(): McpServer {
    const server = new McpServer({ name: 'nexgile-specs', version: '0.0.0-fake' })
    for (const name of Object.keys(SPECS_MCP_TOOLS) as SpecsMcpToolName[]) {
      const def = SPECS_MCP_TOOLS[name]
      server.registerTool(name, { title: def.title, description: def.description, inputSchema: def.input as never }, (async (args: unknown) => {
        const answer = this.run(name, (args ?? {}) as Record<string, unknown>)
        if (this.extraKey) answer.structuredContent = { ...answer.structuredContent, unexpected: true }
        if (this.missingKey) {
          answer.structuredContent = { ...answer.structuredContent }
          delete answer.structuredContent[this.missingKey]
        }
        return answer
      }) as never)
    }
    return server
  }

  private find(ref: string, organisation?: unknown): FakeWorkItem | undefined {
    if (organisation !== undefined && organisation !== FAKE_ORG.slug) return undefined
    return this.items.find(item => item.key === ref || item.id === ref)
  }

  private specOf(item: FakeWorkItem): { slug: string; title: string } | null {
    if (item.key === 'WEB-11') return null
    return item.projectKey === 'NEX' ? { slug: 'health', title: 'Health checks' } : { slug: 'web-app', title: 'The web app' }
  }

  private urlOf(item: FakeWorkItem): string {
    return `${this.address}/o/${FAKE_ORG.slug}/specs/items/${item.key}`
  }

  private summary(item: FakeWorkItem): SpecsMcpToolOutput<'list_work_items'>['items'][number] {
    const story = storyOf(item.key)
    return {
      organisation: FAKE_ORG.slug,
      key: item.key,
      title: item.title,
      status: item.status,
      statusName: STATUS_NAMES[item.status],
      priority: item.priority,
      type: item.type,
      assignee: item.assignee,
      spec: this.specOf(item),
      ...(story ? { story: { id: story.id, title: story.title } } : {}),
      url: this.urlOf(item),
      updatedAt: item.updatedAt,
    }
  }

  private detail(item: FakeWorkItem, wholeStory = false): SpecsMcpToolOutput<'get_work_item'> {
    const project = PROJECTS.find(p => p.key === item.projectKey)!
    const story = storyOf(item.key)
    const tasks = (story?.keys ?? []).map(key => this.item(key))
    const left = tasks.filter(task => task.status !== 'done' && task.status !== 'canceled')
    const whole = wholeStory && story && left.length > 0
    const spec = this.specOf(item)
    return {
      organisation: FAKE_ORG.slug,
      project: { id: project.id, key: project.key, name: project.name },
      id: item.id,
      key: item.key,
      title: item.title,
      status: item.status,
      statusName: STATUS_NAMES[item.status],
      priority: item.priority,
      type: item.type,
      assignee: item.assignee,
      blockedReason: item.blockedReason,
      labels: ['desktop'],
      startDate: null,
      dueDate: null,
      brief: whole ? `# ${left[0]!.key}: ${story.title}\n\nThe tasks: ${left.map(task => task.key).join(', ')}.` : item.brief,
      acceptance: whole ? left.flatMap(task => task.acceptance.map(line => `${task.key}: ${line}`)) : item.acceptance,
      dependencies: [],
      links: this.pullRequests.filter(pr => pr.key === item.key).map(pr => ({ kind: 'pull_request' as const, url: pr.url, state: 'open' as const, title: null })),
      context: [],
      spec: spec ? { ...spec, repository: item.repositories[0] ?? null, documents: [] } : null,
      ...(story ? { story: { id: story.id, title: story.title, tasks: tasks.map(task => ({ key: task.key, title: task.title, status: task.status, statusName: STATUS_NAMES[task.status], assignee: task.assignee })) } } : {}),
      ...(this.activeRuns.has(item.key)
        ? { cloudRun: { status: 'running' as const, requestedBy: DANA.name, createdAt: item.updatedAt, waitsFor: [] } }
        : this.cloudOff ? {} : { startInCloud: { item: `${this.urlOf(item)}?runInCloud=1`, story: story ? `${this.address}/o/${FAKE_ORG.slug}/specs/NEX/s/health/plan?build=${story.id}` : null } }),
      repositories: item.repositories.map(fullName => ({ fullName, defaultBranch: 'main' })),
      url: this.urlOf(item),
      version: item.version,
    }
  }

  private written(args: Record<string, unknown>, write: () => ToolAnswer): ToolAnswer {
    const requestId = typeof args.requestId === 'string' ? args.requestId : null
    if (requestId && this.requestIds.has(requestId)) return this.requestIds.get(requestId)!
    const answer = write()
    if (requestId && !answer.isError) this.requestIds.set(requestId, answer)
    return answer
  }

  private run(name: SpecsMcpToolName, args: Record<string, unknown>): ToolAnswer {
    switch (name) {
      case 'whoami':
        return ok({ user: { id: ME.id, email: ME_EMAIL, name: ME.name }, organisations: [FAKE_ORG], client: { name: 'Nexgile Code desktop app' } })
      case 'list_projects': {
        if (args.organisation !== undefined && args.organisation !== FAKE_ORG.slug) return ok({ projects: [] })
        return ok({ projects: PROJECTS.map(p => ({ organisation: FAKE_ORG.slug, id: p.id, key: p.key, name: p.name, myRole: 'editor', ...(args.repositories === true ? { repositories: [p.repository], ...(this.coworkOff ? { inCowork: false } : {}) } : {}) })) })
      }
      case 'list_work_items': {
        const input = args as SpecsMcpToolInput<'list_work_items'>
        if (input.organisation !== undefined && input.organisation !== FAKE_ORG.slug) return ok({ items: [], nextCursor: null })
        const assignee = input.assignee ?? 'me'
        const statuses: Status[] = input.status ?? OPEN_STATUSES
        const project = input.project ? PROJECTS.find(p => p.key === input.project || p.id === input.project) : undefined
        if (input.project && !project) return refuse('not_found', `No project ${input.project}.`)
        const all = this.items
          .filter(item => (assignee === 'anyone' ? true : assignee === 'me' ? item.assignee?.id === ME.id : item.assignee === null))
          .filter(item => statuses.includes(item.status))
          .filter(item => !project || item.projectKey === project.key)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        const start = input.cursor ? Number(input.cursor.replace(/^c/, '')) : 0
        const limit = input.limit ?? 50
        const page = all.slice(start, start + limit)
        return ok({ items: page.map(item => this.summary(item)), nextCursor: start + limit < all.length ? `c${start + limit}` : null })
      }
      case 'get_work_item': {
        const item = this.find(String(args.item), args.organisation)
        return item ? ok(this.detail(item, args.wholeStory === true), item.brief) : refuse('not_found', `No work item ${String(args.item)}.`)
      }
      case 'update_work_item_status':
        return this.written(args, () => {
          const input = args as SpecsMcpToolInput<'update_work_item_status'>
          const item = this.find(input.item, input.organisation)
          if (!item) return refuse('not_found', `No work item ${input.item}.`)
          if (input.expectedVersion !== undefined && input.expectedVersion !== item.version) return refuse('version_conflict', 'The item changed.', { version: item.version })
          if (input.status === 'in_progress') {
            if (this.activeRuns.has(item.key) && !input.takeOver) return refuse('run_active', `${DANA.name} has a cloud run on ${item.key}.`, { assignee: DANA })
            if (item.assignee && item.assignee.id !== ME.id && !input.takeOver) {
              return refuse('assigned_to_other', `${item.assignee.name ?? 'Someone'} is working on ${item.key}.`, { assignee: item.assignee })
            }
            item.assignee = ME
            if (input.takeOver) this.activeRuns.delete(item.key)
          }
          if (input.status === 'blocked' && !input.note) return refuse('blocked_reason_required', 'Say why it is blocked.')
          item.status = input.status
          item.blockedReason = input.status === 'blocked' ? input.note ?? null : null
          item.version += 1
          item.updatedAt = new Date().toISOString()
          return ok({ key: item.key, status: item.status, statusName: STATUS_NAMES[item.status], assignee: item.assignee, version: item.version })
        })
      case 'link_pull_request':
        return this.written(args, () => {
          const item = this.find(String(args.item), args.organisation)
          if (!item) return refuse('not_found', `No work item ${String(args.item)}.`)
          this.pullRequests.push({ key: item.key, url: String(args.url) })
          return ok({ link: { id: uuidOf(1000 + this.pullRequests.length), url: String(args.url), state: 'open' }, version: item.version })
        })
      case 'add_comment':
        return this.written(args, () => {
          const item = this.find(String(args.item), args.organisation)
          if (!item) return refuse('not_found', `No work item ${String(args.item)}.`)
          this.comments.push({ key: item.key, body: String(args.body) })
          return ok({ comment: { id: uuidOf(2000 + this.comments.length), url: `${this.address}/o/${FAKE_ORG.slug}/specs/items/${item.key}#comment-${this.comments.length}` } })
        })
      case 'list_spec_documents':
        return ok({ specs: [] })
      case 'read_spec_document':
        return refuse('not_found', 'No such document.')
      case 'suggest_spec_change':
        return refuse('not_found', 'No such document.')
      // Tools the desktop's Work items never call: SAG-02's knowledge, SAG-05's feedback, and any added to HND-01 later
      default:
        return refuse('not_found', `This fake cloud does not answer ${name}.`)
    }
  }
}
