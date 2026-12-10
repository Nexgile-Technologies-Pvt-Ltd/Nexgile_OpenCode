/**
 * WEB-16 step 12: the local stack's fake OAuth MCP server (`infra/dev/fake-oauth-mcp.ts`): discovery, registration,
 * the authorize page's Approve and Deny, the token exchange (one use per code, PKCE, the same redirect), the MCP
 * endpoint's 401 without a live token, and the tool calls it records. The replacement checks of WEB-16's closing (#442,
 * Aryan's update of 9 Dec): tokens per sign-in, refresh with rotation, expiry, RFC 7009 revocation of one grant only,
 * the API for API sources, and the development view of a sign-in, which never shows a token.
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
const revoke = (body: Record<string, string>) => fetch(`${server.url}/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
const devView = (state: string) => fetch(`${server.url}/_dev/sign-in?state=${encodeURIComponent(state)}`)
const setLifetime = (state: string, tokenLifetimeSeconds: unknown) => fetch(`${server.url}/_dev/sign-in?state=${encodeURIComponent(state)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokenLifetimeSeconds }) })
const searchApi = (auth?: string, path = '/api/search?query=web16') => fetch(`${server.url}${path}`, { headers: auth ? { authorization: auth } : {} })

/** Approve on the page, then the code exchanged as a client does: the sign-in's tokens. */
async function signIn(state: string): Promise<{ access: string; refresh: string; expiresIn: number }> {
  const v = verifier()
  const back = await decide('approve', state, challengeOf(v))
  const res = await exchange({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, code_verifier: v, redirect_uri: CALLBACK, client_id: FAKE_CLIENT_ID })
  expect(res.status).toBe(200)
  const body = await res.json() as { access_token: string; refresh_token: string; expires_in: number }
  return { access: body.access_token, refresh: body.refresh_token, expiresIn: body.expires_in }
}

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
      revocation_endpoint: `${server.url}/revoke`,
      code_challenge_methods_supported: ['S256'],
    })
    // A container asks through host.docker.internal: its endpoints follow the Host header, the page stays the browser's
    const asContainer = await fetch(`${server.url}/.well-known/oauth-authorization-server`, { headers: { host: `host.docker.internal:${port}` } })
    expect(await asContainer.json()).toMatchObject({ token_endpoint: `http://host.docker.internal:${port}/token`, revocation_endpoint: `http://host.docker.internal:${port}/revoke`, authorization_endpoint: `http://localhost:${port}/authorize` })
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
    const tokens = await good.json() as { access_token: string; refresh_token: string }
    expect(tokens).toEqual({ access_token: expect.stringMatching(new RegExp(`^${FAKE_ACCESS_TOKEN}-`)), refresh_token: expect.stringMatching(new RegExp(`^${FAKE_REFRESH_TOKEN}-`)), token_type: 'Bearer', expires_in: 3600 })
    expect(server.exchangedCodes).toEqual([again.searchParams.get('code')])
    // A second use of the same code
    const reuse = await exchange({ grant_type: 'authorization_code', code: again.searchParams.get('code')!, code_verifier: v, redirect_uri: CALLBACK })
    expect(reuse.status).toBe(400)
    expect(await reuse.json()).toMatchObject({ error: 'invalid_grant' })
    // Another redirect than the one the code was given for
    const third = await decide('approve', 'state-3')
    expect(await (await exchange({ grant_type: 'authorization_code', code: third.searchParams.get('code')!, redirect_uri: 'http://elsewhere.example/cb' })).json()).toMatchObject({ error: 'invalid_grant' })
    // The refresh grant: a new access token, and the refresh token rotates
    const refreshed = await (await exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).json() as { access_token: string; refresh_token: string }
    expect(refreshed.access_token).toStartWith(`${FAKE_ACCESS_TOKEN}-`)
    expect(refreshed.access_token).not.toBe(tokens.access_token)
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token)
    expect(await (await exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).json()).toMatchObject({ error: 'invalid_grant' })
    expect(await (await exchange({ grant_type: 'refresh_token', refresh_token: FAKE_REFRESH_TOKEN })).json()).toMatchObject({ error: 'invalid_grant' })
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

  it('the MCP endpoint answers 401 without a live token, and initialize and tools/list with one', async () => {
    const { access } = await signIn('state-mcp')
    const call = (method: string, auth?: string) => fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { protocolVersion: '2025-06-18' } }),
    })
    expect((await call('initialize')).status).toBe(401)
    expect((await call('initialize', 'Bearer wrong')).status).toBe(401)
    expect((await call('initialize', `Bearer ${FAKE_ACCESS_TOKEN}`)).status).toBe(401)
    const init = await call('initialize', `Bearer ${access}`)
    expect(await init.json()).toMatchObject({ result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } })
    const tools = await (await call('tools/list', `Bearer ${access}`)).json() as { result: { tools: Array<{ name: string }> } }
    expect(tools.result.tools.map(t => t.name)).toEqual(['search'])
    const called = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'web16' } } }),
    })
    expect(await called.json()).toMatchObject({ result: { content: [{ type: 'text', text: 'No documents match in the fake MCP server.' }] } })
    expect(server.toolCalls).toEqual([{ name: 'search', arguments: { query: 'web16' } }])
    expect(server.authorizations.slice(-6)).toEqual(['', 'Bearer wrong', `Bearer ${FAKE_ACCESS_TOKEN}`, `Bearer ${access}`, `Bearer ${access}`, `Bearer ${access}`])
    expect(server.signIn('state-mcp')).toMatchObject({ status: 'active', exchanges: 1, toolCalls: 1 })
  })

  it('gives each sign-in its own tokens, and revoking one (RFC 7009) ends that grant only', async () => {
    const a = await signIn('state-revoke-a')
    const b = await signIn('state-revoke-b')
    expect(a.access).not.toBe(b.access)
    expect(a.refresh).not.toBe(b.refresh)
    expect((await searchApi(`Bearer ${a.access}`)).status).toBe(200)

    // The refresh token, with its hint: the grant's refresh token and access tokens stop; the other sign-in goes on
    const revoked = await revoke({ token: a.refresh, token_type_hint: 'refresh_token', client_id: FAKE_CLIENT_ID })
    expect(revoked.status).toBe(200)
    expect(server.revocations.at(-1)).toEqual({ tokenTypeHint: 'refresh_token', kind: 'refresh_token' })
    const refused = await searchApi(`Bearer ${a.access}`)
    expect(refused.status).toBe(401)
    expect(refused.headers.get('www-authenticate')).toContain('error="invalid_token"')
    expect(await refused.json()).toMatchObject({ error: 'invalid_token', error_description: 'The access token was revoked' })
    expect(await (await exchange({ grant_type: 'refresh_token', refresh_token: a.refresh })).json()).toMatchObject({ error: 'invalid_grant' })
    expect((await searchApi(`Bearer ${b.access}`)).status).toBe(200)
    expect(server.signIn('state-revoke-a')).toMatchObject({ status: 'revoked', revocations: 1, apiCalls: 1, refusedCalls: 1 })
    expect(server.signIn('state-revoke-b')).toMatchObject({ status: 'active', revocations: 0 })

    // An access token ends its grant too; an unknown token still answers 200 (RFC 7009 §2.2); no token is 400
    expect((await revoke({ token: b.access })).status).toBe(200)
    expect(server.revocations.at(-1)).toEqual({ tokenTypeHint: null, kind: 'access_token' })
    expect(await (await exchange({ grant_type: 'refresh_token', refresh_token: b.refresh })).json()).toMatchObject({ error: 'invalid_grant' })
    expect((await revoke({ token: 'not-a-token' })).status).toBe(200)
    expect(server.revocations.at(-1)).toEqual({ tokenTypeHint: null, kind: 'unknown' })
    expect((await revoke({})).status).toBe(400)
  })

  it('an expired access token answers 401 until the refresh grant gives a new one', async () => {
    expect((await setLifetime('state-short', 1)).status).toBe(204)
    const short = await signIn('state-short')
    expect(short.expiresIn).toBe(1)
    expect((await searchApi(`Bearer ${short.access}`)).status).toBe(200)
    await Bun.sleep(1_100)
    const expired = await searchApi(`Bearer ${short.access}`)
    expect(expired.status).toBe(401)
    expect(await expired.json()).toMatchObject({ error_description: 'The access token expired' })
    const refreshed = await (await exchange({ grant_type: 'refresh_token', refresh_token: short.refresh })).json() as { access_token: string; expires_in: number }
    expect(refreshed.expires_in).toBe(1)
    expect((await searchApi(`Bearer ${refreshed.access_token}`)).status).toBe(200)
    expect(server.signIn('state-short')).toMatchObject({ exchanges: 1, refreshes: 1, apiCalls: 2, refusedCalls: 1, tokenLifetimeSeconds: 1 })
  })

  it('the API answers GET /api/search with a live token and 404 for anything else', async () => {
    const { access } = await signIn('state-api')
    expect((await searchApi()).status).toBe(401)
    const found = await searchApi(`Bearer ${access}`, '/api/search?query=hosted%20sign-in')
    expect(found.status).toBe(200)
    expect(await found.json()).toEqual({ query: 'hosted sign-in', results: [], message: 'No documents match in the fake API.' })
    expect(server.apiCalls.at(-1)).toEqual({ path: '/api/search', query: { query: 'hosted sign-in' }, authorization: `Bearer ${access}` })
    expect((await searchApi(`Bearer ${access}`, '/api/other')).status).toBe(404)
  })

  it('the development view of a sign-in answers its counts and never a token, code or state; its lifetime is set before Approve only', async () => {
    expect((await devView('state-never-seen')).status).toBe(404)
    expect((await setLifetime('state-view', 0)).status).toBe(400)
    expect((await setLifetime('state-view', 1.5)).status).toBe(400)
    expect((await setLifetime('state-view', 86_401)).status).toBe(400)
    expect((await setLifetime('state-view', 120)).status).toBe(204)
    expect(await (await devView('state-view')).json()).toEqual({ status: 'pending', tokenLifetimeSeconds: 120, exchanges: 0, refreshes: 0, revocations: 0, toolCalls: 0, apiCalls: 0, refusedCalls: 0 })
    const { access, refresh, expiresIn } = await signIn('state-view')
    expect(expiresIn).toBe(120)
    expect((await setLifetime('state-view', 60)).status).toBe(409)
    await searchApi(`Bearer ${access}`)
    const view = await devView('state-view')
    expect(view.headers.get('cache-control')).toBe('no-store')
    const text = await view.text()
    expect(JSON.parse(text)).toEqual({ status: 'active', tokenLifetimeSeconds: 120, exchanges: 1, refreshes: 0, revocations: 0, toolCalls: 0, apiCalls: 1, refusedCalls: 0 })
    for (const secret of [access, refresh, 'state-view', 'fake-auth-code']) expect(text).not.toContain(secret)
    expect((await fetch(`${server.url}/_dev/other?state=x`)).status).toBe(404)
    expect((await fetch(`${server.url}/_dev/sign-in`)).status).toBe(404)
    // In process, the test sees the tokens, oldest first
    expect(server.signIn('state-view')?.tokens).toEqual({ access: [access], refresh: [refresh] })
  })

  it('refuses a server-wide token lifetime outside 1 to 86400 seconds', async () => {
    await expect(startFakeOAuthMcp({ port: 0, tokenLifetimeSeconds: 0 })).rejects.toThrow('tokenLifetimeSeconds must be a whole number')
    const short = await startFakeOAuthMcp({ port: 0, tokenLifetimeSeconds: 45 })
    try {
      const discovery = await (await fetch(`${short.url}/.well-known/oauth-authorization-server`)).json() as { authorization_endpoint: string }
      expect(discovery.authorization_endpoint).toContain('/authorize')
      const back = await fetch(`${short.url}/authorize/decide?redirect_uri=${encodeURIComponent(CALLBACK)}&state=s45&decision=approve`, { redirect: 'manual' })
      const code = new URL(back.headers.get('location')!).searchParams.get('code')!
      const res = await fetch(`${short.url}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK }) })
      expect(await res.json()).toMatchObject({ expires_in: 45 })
    } finally {
      await short.close()
    }
  })

  it('takes --port, --host, --browser-url and --token-lifetime, 4130 and 127.0.0.1 by default', () => {
    expect(parseArgs([], {})).toEqual({ port: FAKE_OAUTH_MCP_PORT, host: '127.0.0.1' })
    expect(parseArgs(['--token-lifetime', '60'], {}).tokenLifetimeSeconds).toBe(60)
    for (const bad of ['0', '1.5', 'x', '86401']) expect(() => parseArgs(['--token-lifetime', bad], {})).toThrow('is not a whole number of seconds')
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
