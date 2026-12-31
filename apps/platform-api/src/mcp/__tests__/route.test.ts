/**
 * HND-01 step 2: each branch of `/mcp` before a tool runs, with a stub token verifier and a stub store: the preflight,
 * 405, the Origin check, the per-address limit (before any token lookup), the kill switches, the 401 challenges, the
 * legal check, the body limits, and a stateless `initialize`, `tools/list` and `tools/call whoami`.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ERROR_CODES } from '@nexgile/platform-client'
import { SPECS_MCP_AGENT_ONLY_TOOLS, SPECS_MCP_CHAT_ONLY_TOOLS, SPECS_MCP_SERVER_NAME, SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools'
import type { LegalGate } from '../../legal/acceptance.ts'
import { ALLOW_ALL_LEGAL_GATE } from '../../legal/acceptance.ts'
import { newCredential } from '../../modules/oauth/tokens.ts'
import { MCP_CORS_ALLOWED_HEADERS, MCP_REQUESTS_PER_IP_PER_MINUTE } from '../gate.ts'
import { SPECS_MCP_INSTRUCTIONS } from '../instructions.ts'
import { GRANT, INSPECTOR, initialize, ORG, setup, USER, type Setup } from './helpers.ts'

/** What somebody else's tool may see here: no organisation of these people has wikis of its repositories (WIS-3). */
const OUTSIDE = SPECS_MCP_TOOL_NAMES.filter((n) => !SPECS_MCP_CHAT_ONLY_TOOLS.includes(n) && !SPECS_MCP_AGENT_ONLY_TOOLS.includes(n) && n !== 'read_repository_wiki' && n !== 'look_what_follows')

describe('POST /mcp before the tools', () => {
  let s: Setup
  beforeEach(async () => {
    s = await setup()
  })

  test('without a token: 401 naming the resource metadata; a refused token adds error="invalid_token"', async () => {
    const none = await s.request({ headers: { authorization: '' } })
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toBe('Bearer resource_metadata="http://localhost:8080/.well-known/oauth-protected-resource/mcp"')
    const expired = await s.request({ headers: { authorization: `Bearer ${newCredential('access')}` } })
    expect(expired.status).toBe(401)
    expect(expired.headers.get('www-authenticate')).toBe('Bearer error="invalid_token", resource_metadata="http://localhost:8080/.well-known/oauth-protected-resource/mcp"')
  })

  test('a session cookie is not a credential here', async () => {
    const res = await s.request({ headers: { authorization: '', cookie: 'nexgile_session=abc' } })
    expect(res.status).toBe(401)
  })

  test('GET and DELETE answer 405 with Allow: POST', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await s.request({ method })
      expect(res.status).toBe(405)
      expect(res.headers.get('allow')).toBe('POST')
    }
  })

  test('an Origin outside both lists answers 403; the same request without Origin works', async () => {
    const evil = await s.request({ headers: { origin: 'https://evil.example' } })
    expect(evil.status).toBe(403)
    expect(((await evil.json()) as { error: { details: unknown } }).error.details).toEqual({ reason: 'origin_not_allowed' })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()
    expect(s.verified).toEqual([])
    const none = await s.request()
    expect(none.status).toBe(200)
    expect(await none.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} })
  })

  test('the preflight answers an MCP_ALLOWED_ORIGINS origin, and nothing CORS to another', async () => {
    const ok = await s.request({ method: 'OPTIONS', headers: { origin: INSPECTOR, 'access-control-request-method': 'POST' } })
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
    expect(ok.headers.get('access-control-allow-methods')).toBe('POST')
    expect(ok.headers.get('access-control-allow-headers')).toBe(MCP_CORS_ALLOWED_HEADERS)
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull()
    const other = await s.request({ method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })
    expect(other.status).toBe(204)
    expect(other.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('an allowed browser origin can read every answer, the 401 challenge too', async () => {
    const unauthenticated = await s.request({ headers: { origin: INSPECTOR, authorization: '' } })
    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
    expect(unauthenticated.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate')
    const ok = await s.request({ headers: { origin: INSPECTOR } })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
    const gone = await s.request({ method: 'GET', headers: { origin: INSPECTOR } })
    expect(gone.status).toBe(405)
    expect(gone.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
  })

  test('the request past the limit of an address in a minute answers 429 before its token is looked at', async () => {
    // a GET counts for the address and stops before the token, so no other limit answers here
    for (let i = 1; i < MCP_REQUESTS_PER_IP_PER_MINUTE; i++) await s.request({ method: 'GET', socketIp: '10.0.0.7' })
    expect((await s.request({ socketIp: '10.0.0.7' })).status).toBe(200)
    expect(s.verified.length).toBe(1)
    const refused = await s.request({ socketIp: '10.0.0.7' })
    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(s.verified.length).toBe(1)
    // another address is not affected
    expect((await s.request({ socketIp: '10.0.0.8' })).status).toBe(200)
  })

  test('with bad tokens the lookups stop long before the per-address limit (HND-06 counts failures), and the one past it is refused here', async () => {
    const bad = `Bearer ${newCredential('access')}`
    let lastStatus = 0
    for (let i = 0; i <= MCP_REQUESTS_PER_IP_PER_MINUTE; i++) lastStatus = (await s.request({ socketIp: '10.0.0.9', headers: { authorization: bad } })).status
    expect(lastStatus).toBe(429)
    expect(s.verified.length).toBeLessThanOrEqual(30)
    expect(s.logs().some((l) => l.event === 'rate_limited' && l.route === 'mcp.post' && l.reason === 'ip')).toBe(true)
  })

  test('the kill switch specs.mcp answers 503 mcp_disabled with Retry-After: 60 before the token check, and calls work again once it is on', async () => {
    s.flags.source.rows.set('specs.mcp', { enabled: false })
    await s.flags.refresh()
    for (const headers of [{}, { authorization: '' }] as Array<Record<string, string>>) {
      const res = await s.request({ headers })
      expect(res.status).toBe(503)
      expect(ERROR_CODES.mcp_disabled.status).toBe(503)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('mcp_disabled')
      expect(res.headers.get('retry-after')).toBe('60')
    }
    expect((await s.request({ method: 'GET' })).status).toBe(503)
    expect(s.verified).toEqual([])
    s.flags.source.rows.delete('specs.mcp')
    await s.flags.refresh()
    expect((await s.request()).status).toBe(200)
  })

  test('the Specs product switch (specs.enabled) turns the endpoint off too', async () => {
    s.flags.source.rows.set('specs.enabled', { enabled: false })
    await s.flags.refresh()
    expect((await s.request()).status).toBe(503)
  })

  test('a body over 2 MB (UX-1: a wireframe of 1 MB fits) answers 413 before it is parsed; a body that is not JSON answers the JSON-RPC parse error', async () => {
    const big = await s.request({ raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(2_100_000) } }) })
    expect(big.status).toBe(413)
    // a body of 1.5 MB is parsed (the binder lets it through)
    const fits = await s.request({ raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(1_500_000) } }) })
    expect(fits.status).not.toBe(413)
    const notJson = await s.request({ raw: '{"jsonrpc":' })
    expect(notJson.status).toBe(400)
    expect(await notJson.json()).toEqual({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: the body is not JSON' }, id: null })
    const wrongType = await s.request({ headers: { 'content-type': 'text/plain' } })
    expect(wrongType.status).toBe(415)
  })
})

describe('POST /mcp: the legal check (OPS-14)', () => {
  test('a person who has not accepted the current terms gets 403 legal_not_accepted before any tool runs', async () => {
    const required = [{ document: 'terms', version: '2026-12-01' }]
    const legal: LegalGate = { versions: ALLOW_ALL_LEGAL_GATE.versions, required: async () => required as never, forget: () => {} }
    const s = await setup({ legal })
    const res = await s.request({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: {} } } })
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: { code: string; details: { required: unknown } } }
    expect(body.error.code).toBe('legal_not_accepted')
    expect(body.error.details.required).toEqual(required)
    expect(s.store.whoamiCalls).toBe(0)
  })
})

describe('POST /mcp: a stateless server per request', () => {
  test('initialize names the server and keeps the client on the grant; tools/list and tools/call whoami work on later requests', async () => {
    const s = await setup()
    const init = await s.request({ body: initialize() })
    expect(init.status).toBe(200)
    const initBody = (await init.json()) as { result: { serverInfo: { name: string; version: string }; capabilities: { tools?: unknown } } }
    expect(initBody.result.serverInfo).toEqual({ name: SPECS_MCP_SERVER_NAME, version: '1.2.3' })
    expect(initBody.result.capabilities.tools).toBeDefined()
    expect(s.store.recorded).toEqual([{ name: 'Claude Code', version: '2.1.0' }])

    const initialized = await s.request({ body: { jsonrpc: '2.0', method: 'notifications/initialized' } })
    expect(initialized.status).toBe(202)

    const list = await s.request({ body: { jsonrpc: '2.0', id: 2, method: 'tools/list' } })
    const tools = ((await list.json()) as { result: { tools: Array<{ name: string; annotations: Record<string, unknown>; inputSchema: unknown }> } }).result.tools
    expect(tools.map((t) => t.name)).toEqual(OUTSIDE)
    expect(tools[0]!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false })

    const call = await s.request({ body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } } })
    const result = ((await call.json()) as { result: { structuredContent: unknown; content: Array<{ text: string }>; isError?: boolean } }).result
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({
      user: { id: USER, email: 'dana@acme.test', name: 'Dana' },
      organisations: [{ id: ORG, slug: 'acme', name: 'Acme' }],
      client: { name: 'Test MCP client' },
    })
    expect(result.content[0]!.text).toContain('Signed in as **Dana**')
    // the tools/call read the client back from the grant
    expect(s.store.reads).toBe(1)
  })

  test('an unknown argument answers the tool error invalid_input; an unknown tool a JSON-RPC error', async () => {
    const s = await setup()
    const bad = await s.request({ body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'whoami', arguments: { extra: 1 } } } })
    const result = ((await bad.json()) as { result: { isError: boolean; structuredContent: { code: string } } }).result
    expect(result.isError).toBe(true)
    expect(result.structuredContent.code).toBe('invalid_input')
    const unknown = await s.request({ body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'drop_tables', arguments: {} } } })
    const error = ((await unknown.json()) as { error: { code: number; message: string } }).error
    expect(error.code).toBe(-32602)
    expect(error.message).toContain('drop_tables')
  })

  test('the bearer token never reaches the log', async () => {
    const s = await setup()
    await s.request({ body: initialize() })
    await s.request({ body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } } })
    expect(JSON.stringify(s.logs())).not.toContain(s.token)
  })

  test('each request whose body was read is logged as mcp.request with its method and status, the scope refusal included', async () => {
    const s = await setup({ scopes: ['specs:read'] })
    await s.request({ body: initialize() })
    const refused = await s.request({ body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'add_comment', arguments: { item: 'NEX-2', body: 'hidden words' } } } })
    expect(refused.status).toBe(403)
    await s.request({ raw: '{not json' })
    const lines = s.logs().filter((l) => l.event === 'mcp.request')
    expect(lines.map((l) => [l.method, l.status])).toEqual([
      ['initialize', 200],
      ['tools/call', 403],
      ['other', 400],
    ])
    for (const l of lines) {
      expect(l.grant_id).toBe(GRANT)
      expect(typeof l.duration_ms).toBe('number')
    }
    expect(JSON.stringify(s.logs())).not.toContain('hidden words')
  })
})

describe('POST /mcp: one caller\'s requests at once (step 2.5)', () => {
  test('a burst of tool calls from one grant runs MCP_CONCURRENT_REQUESTS_PER_GRANT at a time, and every call is answered', async () => {
    const s = await setup({ mcp: { concurrentRequestsPerGrant: 2 } })
    await s.request({ body: initialize() })
    let running = 0
    let most = 0
    const whoami = s.store.whoami.bind(s.store)
    s.store.whoami = async (...args: Parameters<typeof whoami>) => {
      running++
      most = Math.max(most, running)
      await new Promise((r) => setTimeout(r, 15))
      running--
      return whoami(...args)
    }
    const calls = Array.from({ length: 12 }, (_, i) => s.request({ body: { jsonrpc: '2.0', id: 10 + i, method: 'tools/call', params: { name: 'whoami', arguments: {} } } }))
    const answers = await Promise.all(calls)
    expect(answers.map((a) => a.status)).toEqual(Array.from({ length: 12 }, () => 200))
    for (const a of answers) expect(((await a.json()) as { result: { isError?: boolean } }).result.isError).toBeUndefined()
    expect(most).toBe(2)
    expect(s.store.whoamiCalls).toBe(12)
  })

  test('past 256 waiting requests of one grant, the next answers 429 rate_limited with Retry-After and is counted', async () => {
    const s = await setup({ mcp: { concurrentRequestsPerGrant: 1, callsPerHourPerGrant: 10_000, callsPerHourPerUser: 10_000 } })
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const whoami = s.store.whoami.bind(s.store)
    s.store.whoami = async (...args: Parameters<typeof whoami>) => {
      await gate
      return whoami(...args)
    }
    const call = (id: number) => s.request({ body: { jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'whoami', arguments: {} } }, socketIp: `10.0.${id >> 8}.${id & 255}` })
    // one runs, 256 wait
    const held = Array.from({ length: 257 }, (_, i) => call(i + 1))
    await new Promise((r) => setTimeout(r, 50))
    const refused = await call(999)
    expect(refused.status).toBe(429)
    expect(refused.headers.get('retry-after')).toBe('5')
    const body = (await refused.json()) as { error: { code: string; details: { limit: string } } }
    expect(body.error.code).toBe('rate_limited')
    expect(body.error.details.limit).toBe('concurrent_requests')
    expect(s.logs().some((l) => l.event === 'mcp_inflight_refused' && l.reason === 'queue_full')).toBe(true)
    open()
    const answers = await Promise.all(held)
    expect(answers.every((a) => a.status === 200)).toBe(true)
  })
})

describe('POST /mcp with the SDK client', () => {
  test('Client over StreamableHTTPClientTransport with a bearer token: initialize, tools/list and a call, on a real listener', async () => {
    const s = await setup({ serve: true })
    const client = new Client({ name: 'sdk-test', version: '0.1.0' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${s.url}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${s.token}` } } }))
      expect(client.getServerVersion()).toEqual({ name: SPECS_MCP_SERVER_NAME, version: '1.2.3' })
      expect(client.getInstructions()).toBe(SPECS_MCP_INSTRUCTIONS)
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name)).toEqual(OUTSIDE)
      const result = await client.callTool({ name: 'whoami', arguments: {} })
      expect(result.structuredContent).toMatchObject({ user: { email: 'dana@acme.test' } })
      expect(s.store.recorded).toEqual([{ name: 'sdk-test', version: '0.1.0' }])
    } finally {
      await client.close()
      s.stop()
    }
  })
})
