/**
 * HND-03 steps 5 and 14: `SpecsMcpClient` against a fake Specs MCP server (the SDK's server and web-standard transport,
 * served by `Bun.serve` on 127.0.0.1; `fake-specs-cloud.ts`, `serve-fake-specs-cloud.ts`). No services, no mocked fetch.
 *
 * - One connection per workspace, kept for 5 minutes after its last call (a fake clock), and a new one for a new token.
 * - Every answer is parsed with HND-01's output schema: a missing key is `invalid_answer`; a key that only a newer cloud
 *   knows is left out, never passed on.
 * - 401 marks the source Needs sign-in; 503 `mcp_disabled`, 403 `legal_not_accepted` and 429 with `Retry-After` map to
 *   the problems the view words; a tool error keeps HND-01's code; input is checked before anything is sent.
 * - Through `WorkItemsService`: the list (12 of 30 items assigned to the person), an item's page, Set status with the
 *   claim rule, and the problems as `{ ok: false }` answers.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NEXGILE_SPECS_SOURCE_SLUG } from '@nexgile/shared/cloud/config'
import { getSourceCredentialManager, loadSource, loadSourceConfig, saveSourceConfig, type LoadedSource } from '@nexgile/shared/sources'
import { isRetryableProblem, retryAfterSeconds, SPECS_CONNECTION_IDLE_MS, SpecsMcpClient, SpecsMcpError, type SpecsWorkspace } from '../specs-mcp-client'
import { defaultWhoami } from '../../cloud/cloud-account'
import { WorkItemsService } from '../service'
import { DANA, FakeSpecsCloud, ME, ME_EMAIL, MY_KEYS } from './fake-specs-cloud'
import { serveFakeSpecsCloud } from './serve-fake-specs-cloud'

let cloud: FakeSpecsCloud
let address = ''
let stop: () => void
let root: string
let workspace: SpecsWorkspace
let clock: number
let token: string | null
let logs: string[]

function writeSource(enabled = true): void {
  saveSourceConfig(root, {
    id: 'nexgile-specs_test',
    name: 'Nexgile Specs',
    slug: NEXGILE_SPECS_SOURCE_SLUG,
    enabled,
    provider: 'nexgile',
    type: 'mcp',
    mcp: { transport: 'http', url: `${address}/mcp`, authType: 'oauth', scopes: ['specs:read', 'specs:write'], oauthClientId: 'nexgile-desktop-cloud' },
    isAuthenticated: true,
    connectionStatus: 'connected',
    createdAt: 1,
    updatedAt: 1,
  })
}

function makeClient(extra: Partial<ConstructorParameters<typeof SpecsMcpClient>[0]> = {}): SpecsMcpClient {
  return new SpecsMcpClient({
    token: async () => token,
    notAllowed: () => null,
    now: () => clock,
    log: { info: message => logs.push(message), warn: message => logs.push(message) },
    ...extra,
  })
}

async function problemOf(promise: Promise<unknown>): Promise<SpecsMcpError['problem']> {
  const error = await promise.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(SpecsMcpError)
  return (error as SpecsMcpError).problem
}

beforeAll(() => {
  const served = serveFakeSpecsCloud()
  cloud = served.cloud
  address = served.address
  stop = served.stop
})

afterAll(() => stop())

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hnd03-specs-'))
  workspace = { id: 'ws-specs', rootPath: root }
  writeSource()
  // A fresh fixture for each test
  const fresh = new FakeSpecsCloud()
  cloud.items = fresh.items
  cloud.validTokens.clear()
  cloud.validTokens.add('ngat_mcp_1')
  cloud.validTokens.add('ngat_mcp_2')
  cloud.httpQueue.length = 0
  cloud.calls.length = 0
  cloud.comments.length = 0
  cloud.httpAnswers.length = 0
  cloud.activeRuns.clear()
  cloud.extraKey = false
  cloud.initializes = 0
  clock = Date.UTC(2026, 11, 3, 9, 0, 0)
  token = 'ngat_mcp_1'
  logs = []
  return () => rmSync(root, { recursive: true, force: true })
})

describe('SpecsMcpClient', () => {
  it('keeps one connection per workspace for 5 minutes after its last call, and opens a new one for a new token', async () => {
    const client = makeClient()
    try {
      const who = await client.call(workspace, 'whoami', {})
      expect(who.user.email).toBe('editor@acme.test')
      expect(cloud.initializes).toBe(1)

      clock += SPECS_CONNECTION_IDLE_MS - 1000
      await client.call(workspace, 'list_projects', {})
      clock += SPECS_CONNECTION_IDLE_MS - 1000
      await client.call(workspace, 'whoami', {})
      expect(cloud.initializes).toBe(1)
      expect(client.openConnections()).toBe(1)

      clock += SPECS_CONNECTION_IDLE_MS + 1
      await client.call(workspace, 'whoami', {})
      expect(cloud.initializes).toBe(2)

      token = 'ngat_mcp_2'
      await client.call(workspace, 'whoami', {})
      expect(cloud.initializes).toBe(3)
      expect(client.openConnections()).toBe(1)

      await client.drop(workspace.id)
      expect(client.openConnections()).toBe(0)
    } finally {
      await client.close()
    }
  })

  it('leaves out a key that only a newer cloud knows, in an answer and in a refusal', async () => {
    const client = makeClient()
    try {
      cloud.extraKey = true
      const item = await client.call(workspace, 'get_work_item', { item: 'NEX-2' })
      expect(item.title).toBe('Add a health check')
      expect(item).not.toHaveProperty('unexpected')
      expect(await problemOf(client.call(workspace, 'get_work_item', { item: 'NEX-999' }))).toMatchObject({ code: 'tool', toolCode: 'not_found' })
      expect(await defaultWhoami(address, token!)).toMatchObject({ email: ME_EMAIL, organisations: [{ slug: 'acme-dev' }] })
    } finally {
      cloud.extraKey = false
      await client.close()
    }
  })

  it('refuses an answer without a key HND-01 promises', async () => {
    const client = makeClient()
    try {
      cloud.missingKey = 'title'
      const problem = await problemOf(client.call(workspace, 'get_work_item', { item: 'NEX-2' }))
      expect(problem.code).toBe('invalid_answer')
      expect(logs.some(line => line.includes("does not match HND-01's schema"))).toBe(true)
      cloud.missingKey = null
      expect((await client.call(workspace, 'get_work_item', { item: 'NEX-2' })).title).toBe('Add a health check')
    } finally {
      await client.close()
    }
  })

  it('marks the source Needs sign-in when the cloud answers 401', async () => {
    const client = makeClient()
    try {
      token = 'ngat_mcp_revoked'
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'needs_sign_in' })
      const config = loadSourceConfig(root, NEXGILE_SPECS_SOURCE_SLUG)
      expect(config?.connectionStatus).toBe('needs_auth')
      expect(config?.isAuthenticated).toBe(false)
      expect(client.openConnections()).toBe(0)
      // No token at all (never signed in, or the refresh failed): Needs sign-in without a request
      token = null
      const before = cloud.httpAnswers.length
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'needs_sign_in' })
      expect(cloud.httpAnswers.length).toBe(before)
    } finally {
      await client.close()
    }
  })

  it("uses the source's sign-in as soon as it finished: no credential before it is not a failed renewal", async () => {
    // The stored credentials, as the app reads them (no token stub)
    const client = makeClient({ token: undefined })
    const credentials = getSourceCredentialManager()
    try {
      // Settings made the source; its sign-in in the browser has not finished: Needs sign-in, nothing marked
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'needs_sign_in' })
      expect(loadSourceConfig(root, NEXGILE_SPECS_SOURCE_SLUG)).toMatchObject({ isAuthenticated: true, connectionStatus: 'connected' })
      expect(logs.some(line => line.includes('[TokenRefresh]'))).toBe(false)

      // The sign-in finished a moment later: the next call uses it (it used to wait 5 minutes)
      await credentials.save(loadSource(root, NEXGILE_SPECS_SOURCE_SLUG)!, { value: 'ngat_mcp_1', refreshToken: 'ngrt_src', clientId: 'nexgile-desktop-cloud', tokenType: 'Bearer', expiresAt: Date.now() + 3600_000 })
      expect((await client.call(workspace, 'whoami', {})).user.email).toBe(ME_EMAIL)
    } finally {
      await client.close()
      await credentials.delete(loadSource(root, NEXGILE_SPECS_SOURCE_SLUG)!).catch(() => {})
    }
  })

  it('maps 503 mcp_disabled, 403 legal_not_accepted and 429 Retry-After to their problems, on connect and mid-connection', async () => {
    const client = makeClient()
    try {
      cloud.queueHttp({ status: 503, code: 'mcp_disabled', retryAfter: '60' })
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'disabled' })
      cloud.queueHttp({ status: 403, code: 'legal_not_accepted' })
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'legal_not_accepted', url: `${address}/` })
      cloud.queueHttp({ status: 429, code: 'rate_limited', retryAfter: '30' })
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'rate_limited', retryAfterSeconds: 30 })

      // Connected first: the answer to the tool call itself
      await client.call(workspace, 'whoami', {})
      cloud.queueHttp({ status: 429, code: 'rate_limited', retryAfter: new Date(clock + 45_000).toUTCString() })
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'rate_limited', retryAfterSeconds: 45 })
      cloud.queueHttp({ status: 502 })
      expect((await problemOf(client.call(workspace, 'whoami', {}))).code).toBe('unreachable')
      expect(await client.call(workspace, 'whoami', {})).toMatchObject({ user: { id: ME.id } })
      // Logs name the status and code, never the token
      expect(logs.some(line => line.includes('HTTP 503 mcp_disabled'))).toBe(true)
      expect(logs.join('\n')).not.toContain('ngat_')
    } finally {
      await client.close()
    }
  })

  it('gives a tool error its HND-01 code, and checks the input before sending it', async () => {
    const client = makeClient()
    try {
      const missing = await problemOf(client.call(workspace, 'get_work_item', { item: 'NEX-99' }))
      expect(missing).toMatchObject({ code: 'tool', toolCode: 'not_found' })
      const calls = cloud.calls.length
      const bad = await problemOf(client.call(workspace, 'get_work_item', { item: 'not a key' }))
      expect(bad).toMatchObject({ code: 'tool', toolCode: 'invalid_input' })
      expect(cloud.calls.length).toBe(calls)
    } finally {
      await client.close()
    }
  })

  it('answers not_signed_in without an enabled source, and blocked when the allow-list refuses it', async () => {
    const client = makeClient({ notAllowed: (source: LoadedSource) => (source.config.mcp?.url?.includes('127.0.0.1') ? 'Blocked by your organisation' : null) })
    try {
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'blocked', message: 'Blocked by your organisation' })
      writeSource(false)
      expect(await problemOf(client.call(workspace, 'whoami', {}))).toEqual({ code: 'not_signed_in' })
      expect(cloud.initializes).toBe(0)
    } finally {
      await client.close()
    }
  })

  it('reads Retry-After as seconds or a date, and says which problems the outbox may retry', () => {
    expect(retryAfterSeconds('30', 0)).toBe(30)
    expect(retryAfterSeconds(new Date(90_000).toUTCString(), 0)).toBe(90)
    expect(retryAfterSeconds('soon', 0)).toBeUndefined()
    expect(retryAfterSeconds(null, 0)).toBeUndefined()
    expect(isRetryableProblem({ code: 'unreachable', message: 'x' })).toBe(true)
    expect(isRetryableProblem({ code: 'disabled' })).toBe(true)
    expect(isRetryableProblem({ code: 'rate_limited', retryAfterSeconds: 30 })).toBe(true)
    expect(isRetryableProblem({ code: 'legal_not_accepted', url: 'x' })).toBe(true)
    expect(isRetryableProblem({ code: 'needs_sign_in' })).toBe(false)
    expect(isRetryableProblem({ code: 'tool', toolCode: 'assigned_to_other', message: 'x' })).toBe(false)
  })
})

describe('WorkItemsService over the client', () => {
  function makeService(changed: Array<string | null> = []): WorkItemsService {
    return new WorkItemsService({
      client: makeClient(),
      workspace: id => (id === workspace.id ? workspace : null),
      projects: () => [],
      changed: (_workspaceId, key) => changed.push(key),
    })
  }

  it('lists the 12 items assigned to the person (of 30) and the projects for the filter', async () => {
    const service = makeService()
    try {
      const result = await service.list(workspace.id)
      if (!result.ok) throw new Error(`not ok: ${JSON.stringify(result.problem)}`)
      expect(result.items.map(item => item.key).sort()).toEqual([...MY_KEYS].sort())
      expect(result.items.every(item => item.assignee?.id === ME.id)).toBe(true)
      expect(result.projects.map(project => project.key)).toEqual(['NEX', 'WEB'])
      expect(result.nextCursor).toBeNull()
      expect(cloud.callsOf('list_work_items')[0]).toEqual({ assignee: 'me', limit: 100 })
      // list_work_items and list_projects go at once over one connection
      expect(cloud.initializes).toBe(1)

      const web = await service.list(workspace.id, { project: 'WEB', status: ['in_progress', 'in_review', 'done'] })
      if (!web.ok) throw new Error('not ok')
      expect(web.items.every(item => item.key.startsWith('WEB-') && ['in_progress', 'in_review', 'done'].includes(item.status))).toBe(true)
      expect(cloud.callsOf('list_work_items')[1]).toEqual({ assignee: 'me', project: 'WEB', status: ['in_progress', 'in_review', 'done'], limit: 100 })
    } finally {
      await service.close()
    }
  })

  it("gives an item's page and its problems as answers, never throws for the cloud", async () => {
    const service = makeService()
    try {
      const page = await service.get(workspace.id, 'NEX-2')
      if (!page.ok) throw new Error('not ok')
      expect(page.item).toMatchObject({ key: 'NEX-2', title: 'Add a health check', repositories: [{ fullName: 'acme/web', defaultBranch: 'main' }] })
      expect(page.targets).toEqual([])

      cloud.queueHttp({ status: 503, code: 'mcp_disabled', retryAfter: '60' })
      expect(await service.list(workspace.id)).toEqual({ ok: false, problem: { code: 'disabled' } })
      writeSource(false)
      expect(await service.get(workspace.id, 'NEX-2')).toEqual({ ok: false, problem: { code: 'not_signed_in' } })
    } finally {
      await service.close()
    }
  })

  it('sets a status with a request id, and refuses an item someone else has unless taken over', async () => {
    const changed: Array<string | null> = []
    const service = makeService(changed)
    try {
      expect(await service.setStatus(workspace.id, 'NEX-1', 'in_review')).toEqual({ ok: true, status: 'in_review' })
      expect(cloud.item('NEX-1').status).toBe('in_review')
      const sent = cloud.callsOf('update_work_item_status')[0]!
      expect(sent).toMatchObject({ item: 'NEX-1', status: 'in_review' })
      expect(String(sent.requestId)).toMatch(/^desktop-[0-9a-f]{32}$/)
      expect(changed).toEqual(['NEX-1'])

      const refused = await service.setStatus(workspace.id, 'NEX-3', 'in_progress')
      expect(refused).toMatchObject({ ok: false, problem: { code: 'tool', toolCode: 'assigned_to_other', details: { assignee: DANA } } })
      expect(cloud.item('NEX-3').assignee).toEqual(DANA)
      expect(changed).toEqual(['NEX-1'])

      expect(await service.setStatus(workspace.id, 'NEX-3', 'in_progress', { takeOver: true })).toEqual({ ok: true, status: 'in_progress' })
      expect(cloud.item('NEX-3').assignee).toEqual(ME)

      await service.signedOut(workspace.id)
      expect(changed.at(-1)).toBeNull()
      expect(service.client.openConnections()).toBe(0)
    } finally {
      await service.close()
    }
  })
})
