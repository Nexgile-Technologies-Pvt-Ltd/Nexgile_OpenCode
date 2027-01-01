/**
 * HND-04 step 3: four reference clients against the Specs MCP endpoint, on SPC-01's `createSpecsFixture` and SPC-10's
 * `createWorkItemsFixture`, as a person who signs in (Ana, an Editor of the fixture project, NEX-2 hers):
 *
 * 1. the MCP SDK's client signing in by dynamic registration (its browser step is `approveConsentForTest`);
 * 2. the SDK's client signing in with a client ID metadata document, served from memory through
 *    `setClientDocumentFetcherForTests` (`safeFetch` refuses a loopback server by design);
 * 3. the SDK's client with a personal API token Ana makes on PLT-14's route, set up from the VS Code token snippet of
 *    `connectSnippets` (its URL, its `Authorization` header with `${NEXGILE_TOKEN}` read from the environment);
 * 4. the desktop's `CraftMcpClient` with a bearer from `issueTestGrant`.
 *
 * Each runs `initialize`, `tools/list` (every tool `registerSpecsMcpTools` registers: HND-01's ten, and SAG-02's and
 * SAG-05's once their modules are added), `list_work_items` (Ana's items only) and `update_work_item_status` (NEX-2 to
 * In progress, reset to Ready by the owner after each). The snippets for this cloud's URL parse (JSON and TOML), and
 * the client name each client sends is in its audit rows and never in `/metrics`, where no label is UUID-shaped. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { FIRST_PARTY_CLIENT_ID } from '@nexgile/platform-client'
import { MAP_MCP_TOOL_NAMES, MAP_MCP_TOOLS } from '@nexgile/platform-client/company-map-mcp-tools'
import { CONNECT_TOKEN_ENV, connectSnippets } from '@nexgile/platform-client/connect-snippets'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { SPECS_MCP_TOOL_MODULES } from '../src/mcp/tools/index.ts'
import { setClientDocumentFetcherForTests } from '../src/modules/oauth/metadata-document.ts'
import { startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { putMember } from '../src/specs/store.ts'
import { updateWorkItem } from '../src/specs/work-items/service.ts'
import { createWorkItemsFixture, type WorkItemsFixture } from '../src/specs/work-items/__tests__/fixtures.ts'
import { approveConsentForTest, issueTestGrant } from './helpers/oauth.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { addMember, BASE, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const MCP_URL = `${BASE}/mcp`
const DOCUMENT_URL = 'https://client.example.test/nexgile-ref.json'
/**
 * Every registered tool a client lists: all but the chat's own tools (AGT-2.2's proposal tools and GRN-2's card,
 * `chatOnly`), listed for a token bound to a chat turn only, and AGT-4.2's `read_chat_attachment`, listed for the chat's
 * own client only.
 */
const NOT_LISTED: readonly string[] = [...SPECS_MCP_CHAT_ONLY_TOOLS, ...SPECS_MCP_AGENT_ONLY_TOOLS]
// the wikis of repositories (WIS-3) and what follows in other systems (NXT-1) are behind their switches
const SWITCHED_OFF: readonly string[] = ['read_repository_wiki', 'look_what_follows']
const TOOL_NAMES = SPECS_MCP_TOOL_MODULES.map((m) => m.name).filter((name) => !SWITCHED_OFF.includes(name) && name !== 'look_what_follows')
  .filter((name) => !NOT_LISTED.includes(name))
  .sort()
const previousEnv = process.env.NEXGILE_ENV

let w: OrgsWorld
let f: SpecsFixture
let items: WorkItemsFixture
let collab: CollabService
let ana: Person
/** NEX-2 of this run's fixture: Ana's, Ready. */
let mine: string
const documents = new Map<string, unknown>()

beforeAll(async () => {
  // setClientDocumentFetcherForTests refuses outside NEXGILE_ENV=test; the runner does not set it.
  process.env.NEXGILE_ENV = 'test'
  w = await orgsWorld()
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  f = await createSpecsFixture(w.t.db)
  items = await createWorkItemsFixture(w.t.db, f)
  mine = items.keys[1]!
  ana = await w.signIn(uniqueEmail('ana'))
  await addMember(w, f.orgA.id, ana, 'editor')
  await f.inA((tx) => putMember(tx, f.ctx, f.people.owner, f.project.id, ana.userId, 'editor'), f.people.owner.userId)
  await f.inA((tx) => updateWorkItem(tx, { audit: f.ctx.audit, now: Date.now }, f.people.owner, items.items[mine]!.id, { assigneeId: ana.userId }), f.people.owner.userId)
  setClientDocumentFetcherForTests(async (url) => {
    const doc = documents.get(url)
    if (!doc) throw new Error(`no document served at ${url}`)
    return { status: 200, headers: new Headers({ 'cache-control': 'max-age=600', 'content-type': 'application/json' }), body: JSON.stringify(doc) }
  })
}, 120_000)

afterAll(async () => {
  setClientDocumentFetcherForTests(null)
  if (previousEnv === undefined) delete process.env.NEXGILE_ENV
  else process.env.NEXGILE_ENV = previousEnv
  await collab?.close()
  await w?.close()
})

// every client starts NEX-2; the owner puts it back to Ready for the next
afterEach(async () => {
  await f.inA((tx) => updateWorkItem(tx, { audit: f.ctx.audit, now: Date.now }, f.people.owner, items.items[mine]!.id, { status: 'ready', assigneeId: ana.userId }), f.people.owner.userId)
})

const worldFetch = (url: string | URL, init?: RequestInit) => w.fetch(String(url), init)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each check reads the fields of its own tool
  structuredContent?: any
}

/** The company map for a client that asks for every scope the server names (USE-8). No source of this organisation can be asked, so nothing is there for that. */
const MAP_TOOLS = MAP_MCP_TOOL_NAMES.filter((name) => MAP_MCP_TOOLS[name].scope !== 'data:read')

/** What every reference client must do: the tools, Ana's items, and NEX-2 to In progress. `more`: the tools beside those of Specs. */
async function referenceSteps(c: { listTools(): Promise<string[]>; callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> }, more: readonly string[] = []): Promise<void> {
  expect((await c.listTools()).sort()).toEqual([...TOOL_NAMES, ...more].sort())
  const listed = await c.callTool('list_work_items', {})
  expect(listed.isError).toBeFalsy()
  expect(listed.structuredContent.items.map((i: { key: string }) => i.key)).toEqual([mine])
  expect(listed.structuredContent.items[0].assignee.id).toBe(ana.userId)
  const started = await c.callTool('update_work_item_status', { item: mine, status: 'in_progress' })
  expect(started.isError).toBeFalsy()
  expect(started.structuredContent).toMatchObject({ key: mine, status: 'in_progress' })
  // the newest row by id: the owner's reset is timed by the real clock and the call by the world's
  const [event] = (await w.t.admin`
    select source, actor_user_id from work_item_events where item_id = ${items.items[mine]!.id} and field = 'status' order by id desc limit 1`) as Array<{ source: string; actor_user_id: string }>
  expect(event).toEqual({ source: 'mcp', actor_user_id: ana.userId })
}

/** The SDK client over Streamable HTTP, with an OAuth provider or fixed headers. */
async function sdkClient(name: string, transport: { authProvider?: OAuthClientProvider; headers?: Record<string, string>; url?: string }) {
  const client = new Client({ name, version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(transport.url ?? MCP_URL), {
      fetch: worldFetch,
      ...(transport.authProvider ? { authProvider: transport.authProvider } : {}),
      ...(transport.headers ? { requestInit: { headers: transport.headers } } : {}),
    }),
  )
  return {
    client,
    listTools: async () => (await client.listTools()).tools.map((t) => t.name),
    callTool: async (tool: string, args: Record<string, unknown>) => (await client.callTool({ name: tool, arguments: args })) as ToolResult,
  }
}

/** An in-memory OAuthClientProvider of the SDK; `redirectToAuthorization` keeps the URL for the browser step. */
function sdkProvider(clientName: string, redirectUrl: string, clientMetadataUrl?: string) {
  const kept: { info?: OAuthClientInformationMixed; tokens?: OAuthTokens; verifier: string; authorizeUrl?: URL } = { verifier: '' }
  const provider: OAuthClientProvider = {
    get redirectUrl() {
      return redirectUrl
    },
    ...(clientMetadataUrl ? { clientMetadataUrl } : {}),
    get clientMetadata() {
      return { client_name: clientName, redirect_uris: [redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
    },
    state: () => guardedValue(),
    clientInformation: () => kept.info,
    saveClientInformation: (info) => void (kept.info = info),
    tokens: () => kept.tokens,
    saveTokens: (t) => void (kept.tokens = t),
    redirectToAuthorization: (url) => void (kept.authorizeUrl = url),
    saveCodeVerifier: (v) => void (kept.verifier = v),
    codeVerifier: () => kept.verifier,
  }
  return { provider, kept }
}

/** The SDK's sign-in: discovery, the browser step as Ana (Allow), the code exchange. */
async function signInWithSdk(provider: OAuthClientProvider, kept: { authorizeUrl?: URL }): Promise<void> {
  expect(await auth(provider, { serverUrl: MCP_URL, fetchFn: worldFetch })).toBe('REDIRECT')
  const asked = kept.authorizeUrl!
  expect([asked.pathname, asked.searchParams.get('resource')]).toEqual(['/api/v1/oauth/authorize', MCP_URL])
  const { redirectTo } = await approveConsentForTest({ baseUrl: BASE, authorizeUrl: asked.href, email: ana.email, person: ana, fetch: w.fetch })
  const code = new URL(redirectTo).searchParams.get('code')
  expect(code).toBeString()
  expect(await auth(provider, { serverUrl: MCP_URL, authorizationCode: code!, fetchFn: worldFetch })).toBe('AUTHORIZED')
}

const auditOf = async (clientName: string) =>
  (await w.t.admin`
    select actor_type, actor_id, details from audit_events
    where action = 'mcp.tool_called' and details->>'clientName' = ${clientName} order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; details: Record<string, unknown> }>

describe('reference clients (HND-04)', () => {
  test("1. the SDK client signs in by dynamic registration, lists the tools and Ana's items, and starts NEX-2", async () => {
    const name = "Ana's laptop"
    const { provider, kept } = sdkProvider(name, 'http://localhost:7777/callback')
    await signInWithSdk(provider, kept)
    expect(kept.info?.client_id).toMatch(/^ngc_/)
    const c = await sdkClient(name, { authProvider: provider })
    try {
      expect(c.client.getServerCapabilities()?.tools).toBeDefined()
      await referenceSteps(c, MAP_TOOLS)
    } finally {
      await c.client.close()
    }
    const rows = await auditOf(name)
    expect(rows.map((r) => r.details.tool)).toEqual(['list_work_items', 'update_work_item_status'])
    expect(rows[0]).toMatchObject({ actor_type: 'user', actor_id: ana.userId, details: { clientId: kept.info!.client_id } })
  })

  test('2. the SDK client signs in with a client ID metadata document, without registering, and does the same', async () => {
    const name = 'Nexgile reference client'
    documents.set(DOCUMENT_URL, { client_id: DOCUMENT_URL, client_name: name, redirect_uris: ['http://127.0.0.1:7778/callback'], token_endpoint_auth_method: 'none' })
    const { provider, kept } = sdkProvider(name, 'http://127.0.0.1:7778/callback', DOCUMENT_URL)
    await signInWithSdk(provider, kept)
    expect(kept.info?.client_id).toBe(DOCUMENT_URL)
    const c = await sdkClient(name, { authProvider: provider })
    try {
      await referenceSteps(c, MAP_TOOLS)
    } finally {
      await c.client.close()
    }
    expect((await auditOf(name)).map((r) => r.details.clientId)).toEqual([DOCUMENT_URL, DOCUMENT_URL])
  })

  test("3. the SDK client set up from the VS Code token snippet with Ana's personal API token does the same", async () => {
    const made = await w.call(ana, 'POST', `/api/v1/orgs/${f.orgA.id}/me/api-tokens`, { name: 'Reference token', scopes: ['specs:read', 'specs:write'] })
    expect(made.status).toBe(201)
    const env: Record<string, string> = { [CONNECT_TOKEN_ENV]: made.body.token as string }
    const snippet = connectSnippets({ mcpUrl: MCP_URL, auth: 'token' }).find((s) => s.client === 'vscode-copilot')!
    const server = (JSON.parse(snippet.text) as { mcpServers: Record<string, { type: string; url: string; headers: Record<string, string> }> }).mcpServers['nexgile-specs']!
    expect(server.headers.Authorization).not.toContain(env[CONNECT_TOKEN_ENV]!)
    // what the client does with `${NAME}`: the value of the environment variable
    const headers = Object.fromEntries(Object.entries(server.headers).map(([k, v]) => [k, v.replace(/\$\{([A-Z_]+)\}/g, (_, n: string) => env[n] ?? '')]))
    const name = 'Token reference client'
    const c = await sdkClient(name, { url: server.url, headers })
    try {
      await referenceSteps(c)
    } finally {
      await c.client.close()
    }
    const rows = await auditOf(name)
    expect(rows.map((r) => [r.actor_type, r.actor_id, r.details.clientId, r.details.grantId])).toEqual([
      ['api_token', made.body.apiToken.id, 'api_token', null],
      ['api_token', made.body.apiToken.id, 'api_token', null],
    ])
  })

  test("4. the desktop's CraftMcpClient with an issueTestGrant bearer does the same", async () => {
    const { CraftMcpClient } = (await import(SHARED_MCP_CLIENT)) as SharedMcpClient
    // CraftMcpClient fetches over the network: a local server hands each request to the in-process app
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (req) => {
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : new Uint8Array(await req.arrayBuffer())
        return w.fetch(req.url.replace(/^http:\/\/[^/]+/, BASE), { method: req.method, headers: req.headers, ...(body ? { body } : {}) })
      },
    })
    const grant = await issueTestGrant({ db: w.t.db, userId: ana.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new CraftMcpClient({ transport: 'http', url: `http://127.0.0.1:${server.port}/mcp`, headers: { Authorization: `Bearer ${grant.accessToken}` } })
    try {
      await client.connect()
      await referenceSteps({
        listTools: async () => (await client.listTools()).map((t) => t.name),
        callTool: async (name, args) => (await client.callTool(name, args)) as ToolResult,
      })
    } finally {
      await client.close()
      server.stop(true)
    }
    const [row] = (await w.t.admin`
      select details from audit_events where action = 'mcp.tool_called' and details->>'grantId' = ${grant.grantId} and details->>'tool' = 'update_work_item_status'`) as Array<{ details: Record<string, unknown> }>
    expect(row?.details).toMatchObject({ clientId: FIRST_PARTY_CLIENT_ID })
  })

  test("the snippets for this cloud's URL parse, and no client name or id reaches /metrics", async () => {
    for (const auth of ['oauth', 'token'] as const) {
      for (const s of connectSnippets({ mcpUrl: MCP_URL, auth })) {
        if (s.format === 'json') expect(() => JSON.parse(s.text)).not.toThrow()
        if (s.format === 'toml') expect((Bun.TOML.parse(s.text) as { mcp_servers: Record<string, { url: string }> }).mcp_servers['nexgile-specs']?.url).toBe(MCP_URL)
        expect(s.text).toContain(MCP_URL)
      }
    }
    const metrics = await (await w.request('/metrics', { listener: 'internal' })).text()
    expect(metrics).toMatch(/^mcp_tool_calls_total\{tool="update_work_item_status",outcome="success",client_kind="registered"\} [1-9]/m)
    expect(metrics).toMatch(/^mcp_tool_calls_total\{tool="update_work_item_status",outcome="success",client_kind="metadata_document"\} [1-9]/m)
    expect(metrics).toMatch(/^mcp_tool_calls_total\{tool="update_work_item_status",outcome="success",client_kind="api_token"\} [1-9]/m)
    expect(metrics).toMatch(/^mcp_tool_calls_total\{tool="update_work_item_status",outcome="success",client_kind="first_party"\} [1-9]/m)
    for (const name of ["Ana's laptop", 'Ana&#39;s laptop', 'Nexgile reference client', 'Token reference client', 'Reference token']) expect(metrics).not.toContain(name)
    // No label value anywhere is UUID-shaped (a client, grant, token or person id)
    const labelValues = [...metrics.matchAll(/="([^"]*)"/g)].map(m => m[1]!)
    expect(labelValues.length).toBeGreaterThan(0)
    expect(labelValues.filter(v => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(v))).toEqual([])
    expect((await auditOf("Ana's laptop")).length).toBeGreaterThan(0)
  })
})

/** `packages/shared/src/mcp/client.ts`, imported at run time so this package's type check does not follow it. */
const SHARED_MCP_CLIENT = '../../../packages/shared/src/mcp/client.ts'
interface SharedMcpClient {
  CraftMcpClient: new (config: { transport: 'http'; url: string; headers?: Record<string, string> }) => {
    connect(): Promise<void>
    listTools(): Promise<Array<{ name: string }>>
    callTool(name: string, args: Record<string, unknown>): Promise<unknown>
    close(): Promise<void>
  }
}
