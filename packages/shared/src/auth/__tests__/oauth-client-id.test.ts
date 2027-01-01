/**
 * HND-03 step 1: a known OAuth client id (`McpSourceConfig.oauthClientId`, `OAuthConfig.clientId`,
 * `prepareMcpOAuth`'s `clientId`) makes both MCP sign-in flows use it as a public client and skip dynamic client
 * registration; without it they register as before.
 *
 * A fake authorization server on 127.0.0.1 counts registrations, authorize requests and token requests (no fetch is
 * mocked). For a loopback server discovery uses RFC 8414 at the origin, as it does against the local cloud stack.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { CraftOAuth, prepareMcpOAuth } from '../oauth'
import { SourceCredentialManager } from '../../sources/credential-manager'
import type { LoadedSource } from '../../sources/types'

interface Seen {
  registrations: Array<{ redirect_uris: string[] }>
  authorizes: URLSearchParams[]
  tokens: URLSearchParams[]
}

let server: ReturnType<typeof Bun.serve>
let base = ''
const seen: Seen = { registrations: [], authorizes: [], tokens: [] }

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return Response.json({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          code_challenge_methods_supported: ['S256'],
        })
      }
      if (url.pathname === '/register' && req.method === 'POST') {
        const body = await req.json() as { redirect_uris: string[] }
        seen.registrations.push(body)
        return Response.json({ client_id: 'registered-client', redirect_uris: body.redirect_uris }, { status: 201 })
      }
      if (url.pathname === '/authorize') {
        seen.authorizes.push(url.searchParams)
        const target = new URL(url.searchParams.get('redirect_uri')!)
        target.searchParams.set('code', 'the-code')
        target.searchParams.set('state', url.searchParams.get('state')!)
        return new Response(null, { status: 302, headers: { location: target.toString() } })
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        seen.tokens.push(new URLSearchParams(await req.text()))
        return Response.json({ access_token: 'at', refresh_token: 'rt', token_type: 'Bearer', expires_in: 3600 })
      }
      // The MCP endpoint itself: not 401, so discovery goes to RFC 8414
      return new Response('not found', { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
})

beforeEach(() => {
  seen.registrations = []
  seen.authorizes = []
  seen.tokens = []
})

/**
 * A browser that follows the authorize address and its redirect to the flow's callback server. The answer there must end
 * its connection: a browser keeps it otherwise, and the answer of the next sign-in, at the same port, went to the server
 * of this one (seen in the desktop app's Node; Bun's server ends with its connections).
 */
async function followInBrowser(url: string): Promise<void> {
  const answer = await fetch(url, { redirect: 'follow' })
  await answer.arrayBuffer()
  expect(new URL(answer.url).pathname).toBe('/oauth/callback')
  expect(answer.headers.get('connection')).toBe('close')
}

describe('prepareMcpOAuth', () => {
  it('uses a known client id and registers nothing', async () => {
    const prepared = await prepareMcpOAuth(`${base}/mcp`, { callbackUrl: 'http://localhost:6477/callback', clientId: 'nexgile-desktop-cloud', scopes: ['specs:read', 'specs:write'] })
    expect(seen.registrations).toHaveLength(0)
    expect(prepared.clientId).toBe('nexgile-desktop-cloud')
    expect(prepared.clientSecret).toBeUndefined()
    const authorize = new URL(prepared.authUrl)
    expect(authorize.searchParams.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(authorize.searchParams.get('redirect_uri')).toBe('http://localhost:6477/callback')
    expect(authorize.searchParams.get('scope')).toBe('specs:read specs:write')
  })

  it('registers a client without one, as before', async () => {
    const prepared = await prepareMcpOAuth(`${base}/mcp`, { callbackUrl: 'http://localhost:6477/callback' })
    expect(seen.registrations).toEqual([expect.objectContaining({ redirect_uris: ['http://localhost:6477/callback'] })])
    expect(prepared.clientId).toBe('registered-client')
  })
})

describe('CraftOAuth.authenticate', () => {
  it('uses a known client id, registers nothing and exchanges the code with it', async () => {
    const oauth = new CraftOAuth(
      { mcpUrl: `${base}/mcp`, clientId: 'nexgile-desktop-cloud', openBrowser: followInBrowser },
      { onStatus: () => {}, onError: () => {} },
    )
    const { tokens, clientId } = await oauth.authenticate()
    expect(clientId).toBe('nexgile-desktop-cloud')
    expect(tokens.accessToken).toBe('at')
    expect(seen.registrations).toHaveLength(0)
    expect(seen.authorizes[0]!.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(seen.authorizes[0]!.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/oauth\/callback$/)
    expect(seen.tokens[0]!.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(seen.tokens[0]!.get('code')).toBe('the-code')
  })

  it('registers a client without one, as before', async () => {
    const oauth = new CraftOAuth({ mcpUrl: `${base}/mcp`, openBrowser: followInBrowser }, { onStatus: () => {}, onError: () => {} })
    const { clientId } = await oauth.authenticate()
    expect(clientId).toBe('registered-client')
    expect(seen.registrations).toHaveLength(1)
    expect(seen.tokens[0]!.get('client_id')).toBe('registered-client')
  })
})

describe('SourceCredentialManager.prepareOAuth', () => {
  const source = (mcp: Record<string, unknown>): LoadedSource => ({
    config: { id: 'nexgile-specs_1', slug: 'nexgile-specs', name: 'Nexgile Specs', type: 'mcp', provider: 'nexgile', enabled: true, mcp: { transport: 'http', url: `${base}/mcp`, authType: 'oauth', ...mcp } },
    guide: null,
    folderPath: '/nowhere/sources/nexgile-specs',
    workspaceRootPath: '/nowhere',
    workspaceId: 'ws',
  }) as unknown as LoadedSource

  it("passes the source's oauthClientId to the flow", async () => {
    const prepared = await new SourceCredentialManager().prepareOAuth(source({ oauthClientId: 'nexgile-desktop-cloud', scopes: ['specs:read'] }), { callbackUrl: 'http://localhost:6478/callback' })
    expect(prepared.clientId).toBe('nexgile-desktop-cloud')
    expect(seen.registrations).toHaveLength(0)
  })

  it('registers for a source without one', async () => {
    const prepared = await new SourceCredentialManager().prepareOAuth(source({}), { callbackUrl: 'http://localhost:6478/callback' })
    expect(prepared.clientId).toBe('registered-client')
    expect(seen.registrations).toHaveLength(1)
  })
})
