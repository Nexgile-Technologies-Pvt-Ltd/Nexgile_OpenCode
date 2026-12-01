/**
 * WEB-16 step 12: the local stack's fake OAuth MCP server (`infra/dev/fake-oauth-mcp.ts`): discovery, registration,
 * the authorize page's Approve and Deny, the token exchange (one use per code, PKCE, the same redirect), and the MCP
 * endpoint's 401 without the token, and the tool calls it records.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { FAKE_ACCESS_TOKEN, FAKE_CLIENT_ID, FAKE_OAUTH_MCP_PORT, FAKE_REFRESH_TOKEN, parseArgs, startFakeOAuthMcp, type FakeOAuthMcp } from '../fake-oauth-mcp.ts'

const CALLBACK = 'http://localhost:5180/api/v1/oauth/source-callback'

let server: FakeOAuthMcp
beforeAll(async () => { server = await startFakeOAuthMcp({ port: 0 }) })
afterAll(() => server.close())

const verifier = () => randomBytes(32).toString('base64url')
const challengeOf = (v: string) => createHash('sha256').update(v).digest('base64url')

/** Follows the authorize page's button: the redirect back to the callback. */
async function decide(decision: 'approve' | 'deny', state: string, challenge?: string): Promise<URL> {
  const discovery = await (await fetch(`${server.url}/.well-known/oauth-authorization-server`)).json() as { authorization_endpoint: string }
  const page = new URL(discovery.authorization_endpoint)
  const query = new URLSearchParams({ response_type: 'code', client_id: FAKE_CLIENT_ID, redirect_uri: CALLBACK, state, ...(challenge ? { code_challenge: challenge, code_challenge_method: 'S256' } : {}) })
  const html = await (await fetch(`${server.url}${page.pathname}?${query}`)).text()
  expect(html).toContain('>Approve</button>')
  expect(html).toContain('>Deny</button>')
  const res = await fetch(`${server.url}/authorize/decide?${query}&decision=${decision}`, { redirect: 'manual' })
  expect(res.status).toBe(302)
  return new URL(res.headers.get('location')!)
}

const exchange = (body: Record<string, string>) => fetch(`${server.url}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })

describe('fake OAuth MCP server (WEB-16)', () => {
  it('serves discovery with the token and registration endpoints at the address asked, and S256', async () => {
    const res = await fetch(`${server.url}/.well-known/oauth-authorization-server`)
    const body = await res.json() as Record<string, unknown>
    const port = new URL(server.url).port
    expect(body).toMatchObject({
      issuer: server.url,
      authorization_endpoint: `http://localhost:${port}/authorize`,
      token_endpoint: `${server.url}/token`,
      registration_endpoint: `${server.url}/register`,
      code_challenge_methods_supported: ['S256'],
    })
    // A container asks through host.docker.internal: its endpoints follow the Host header, the page stays the browser's
    const asContainer = await fetch(`${server.url}/.well-known/oauth-authorization-server`, { headers: { host: `host.docker.internal:${port}` } })
    expect(await asContainer.json()).toMatchObject({ token_endpoint: `http://host.docker.internal:${port}/token`, authorization_endpoint: `http://localhost:${port}/authorize` })
  })

  it('registers any client as fake-client (201)', async () => {
    const res = await fetch(`${server.url}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CALLBACK], client_name: 'Nexgile' }) })
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ client_id: FAKE_CLIENT_ID, redirect_uris: [CALLBACK] })
  })

  it('Approve redirects with a code and the state; the code is exchanged once, with its PKCE verifier and redirect', async () => {
    const v = verifier()
    const back = await decide('approve', 'state-1', challengeOf(v))
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK)
    expect(back.searchParams.get('state')).toBe('state-1')
    const code = back.searchParams.get('code')!
    expect(code).toStartWith('fake-auth-code-')

    // Wrong verifier: refused, and the code is spent
    expect((await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier(), redirect_uri: CALLBACK })).status).toBe(400)
    const again = await decide('approve', 'state-2', challengeOf(v))
    const good = await exchange({ grant_type: 'authorization_code', code: again.searchParams.get('code')!, code_verifier: v, redirect_uri: CALLBACK, client_id: FAKE_CLIENT_ID })
    expect(good.status).toBe(200)
    expect(await good.json()).toEqual({ access_token: FAKE_ACCESS_TOKEN, refresh_token: FAKE_REFRESH_TOKEN, token_type: 'Bearer', expires_in: 3600 })
    expect(server.exchangedCodes).toEqual([again.searchParams.get('code')])
    // A second use of the same code
    const reuse = await exchange({ grant_type: 'authorization_code', code: again.searchParams.get('code')!, code_verifier: v, redirect_uri: CALLBACK })
    expect(reuse.status).toBe(400)
    expect(await reuse.json()).toMatchObject({ error: 'invalid_grant' })
    // Another redirect than the one the code was given for
    const third = await decide('approve', 'state-3')
    expect(await (await exchange({ grant_type: 'authorization_code', code: third.searchParams.get('code')!, redirect_uri: 'http://elsewhere.example/cb' })).json()).toMatchObject({ error: 'invalid_grant' })
    // The refresh grant
    expect(await (await exchange({ grant_type: 'refresh_token', refresh_token: FAKE_REFRESH_TOKEN })).json()).toMatchObject({ access_token: FAKE_ACCESS_TOKEN })
  })

  it('Deny redirects with error=access_denied and the state, and no code', async () => {
    const back = await decide('deny', 'state-deny')
    expect(back.searchParams.get('error')).toBe('access_denied')
    expect(back.searchParams.get('state')).toBe('state-deny')
    expect(back.searchParams.get('code')).toBeNull()
    expect(server.decisions).toContain('deny')
  })

  it('refuses an authorize request without an http(s) redirect_uri', async () => {
    expect((await fetch(`${server.url}/authorize?state=s`)).status).toBe(400)
    expect((await fetch(`${server.url}/authorize?redirect_uri=${encodeURIComponent('javascript:alert(1)')}&state=s`)).status).toBe(400)
    expect((await fetch(`${server.url}/authorize/decide?redirect_uri=${encodeURIComponent(CALLBACK)}&state=s&decision=maybe`)).status).toBe(400)
  })

  it('the MCP endpoint answers 401 without the token, and initialize and tools/list with it', async () => {
    const call = (method: string, auth?: string) => fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { protocolVersion: '2025-06-18' } }),
    })
    expect((await call('initialize')).status).toBe(401)
    expect((await call('initialize', 'Bearer wrong')).status).toBe(401)
    const init = await call('initialize', `Bearer ${FAKE_ACCESS_TOKEN}`)
    expect(await init.json()).toMatchObject({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
    const tools = await (await call('tools/list', `Bearer ${FAKE_ACCESS_TOKEN}`)).json() as { result: { tools: Array<{ name: string }> } }
    expect(tools.result.tools.map(t => t.name)).toEqual(['search'])
    const called = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${FAKE_ACCESS_TOKEN}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'web16' } } }),
    })
    expect(await called.json()).toMatchObject({ result: { content: [{ type: 'text', text: 'No documents match in the fake MCP server.' }] } })
    expect(server.toolCalls).toEqual([{ name: 'search', arguments: { query: 'web16' } }])
    expect(server.authorizations.slice(-5)).toEqual(['', 'Bearer wrong', `Bearer ${FAKE_ACCESS_TOKEN}`, `Bearer ${FAKE_ACCESS_TOKEN}`, `Bearer ${FAKE_ACCESS_TOKEN}`])
  })

  it('takes --port, --host and --browser-url, 4130 and 127.0.0.1 by default', () => {
    expect(parseArgs([], {})).toEqual({ port: FAKE_OAUTH_MCP_PORT, host: '127.0.0.1' })
    expect(FAKE_OAUTH_MCP_PORT).toBe(4130)
    expect(parseArgs(['--port', '4999', '--host', '0.0.0.0', '--browser-url', 'http://localhost:4999'], {})).toEqual({ port: 4999, host: '0.0.0.0', browserUrl: 'http://localhost:4999' })
    expect(parseArgs([], { NEXGILE_DEV_OAUTH_MCP_PORT: '4131' }).port).toBe(4131)
    expect(() => parseArgs(['--port', 'x'], {})).toThrow('is not a port number')
    expect(() => parseArgs(['--what'], {})).toThrow('unknown option')
  })

  it('refuses to start outside development and test', async () => {
    const proc = Bun.spawn(['bun', `${import.meta.dir}/../fake-oauth-mcp.ts`, '--port', '0'], { env: { ...process.env, NEXGILE_ENV: 'production' }, stdout: 'pipe', stderr: 'pipe' })
    expect(await proc.exited).toBe(1)
    expect(await new Response(proc.stderr).text()).toContain('fake-oauth-mcp is for development and test only')
  })
})
