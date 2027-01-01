import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { fakeBrowser } from './support/fake-browser'

/**
 * Issue #2 (E0-2): source sign-in redirects straight to the app's loopback
 * callback server, never through a hosted relay (thecraftagents.com or Nexgile).
 *
 * A fake OAuth MCP server plays the provider (discovery, dynamic client
 * registration, authorize, token). The OS "open in browser" step is played by
 * the tests' fake browser (support/fake-browser.ts, the NEXGILE_E2E_BROWSER seam
 * of openUrl), which follows the authorize redirect the way a browser would
 * after the user approves, on every OS.
 */

interface FakeOAuthServer {
  url: string
  registeredRedirectUris: string[][]
  authorizeRedirectUris: string[]
  answersToOthers: number[]
  tokenRequests: URLSearchParams[]
  close(): Promise<void>
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = ''
  for await (const chunk of req) body += chunk
  return body
}

async function startFakeOAuthServer(): Promise<FakeOAuthServer> {
  const state = { registeredRedirectUris: [] as string[][], authorizeRedirectUris: [] as string[], answersToOthers: [] as number[], tokenRequests: [] as URLSearchParams[] }
  let base = ''
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', base)
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        code_challenge_methods_supported: ['S256'],
      }))
      return
    }
    if (url.pathname === '/register' && req.method === 'POST') {
      const body = JSON.parse(await readBody(req)) as { redirect_uris: string[] }
      state.registeredRedirectUris.push(body.redirect_uris)
      res.setHeader('content-type', 'application/json')
      res.statusCode = 201
      res.end(JSON.stringify({ client_id: 'fake-client', redirect_uris: body.redirect_uris }))
      return
    }
    if (url.pathname === '/authorize') {
      const redirectUri = url.searchParams.get('redirect_uri')!
      state.authorizeRedirectUris.push(redirectUri)
      const target = new URL(redirectUri)
      // Another page that the person has open tries to end the sign-in with an account of its own
      for (const query of ['code=theirs', 'code=theirs&state=guessed', 'error=access_denied&state=guessed']) {
        state.answersToOthers.push((await fetch(`${redirectUri}?${query}`)).status)
      }
      target.searchParams.set('code', 'fake-auth-code')
      target.searchParams.set('state', url.searchParams.get('state')!)
      res.statusCode = 302
      res.setHeader('location', target.toString())
      res.end()
      return
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      state.tokenRequests.push(new URLSearchParams(await readBody(req)))
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ access_token: 'fake-access-token', refresh_token: 'fake-refresh-token', token_type: 'Bearer', expires_in: 3600 }))
      return
    }
    res.statusCode = 404
    res.end('not found')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url: base, ...state, close: () => new Promise(resolve => server.close(() => resolve())) }
}

test('MCP source sign-in redirects straight to the loopback callback, with no hosted relay', async ({ launch, profile }) => {
  const provider = await startFakeOAuthServer()
  try {
    // A fake browser: follow the authorize URL (and its redirect to the app's callback server).
    const browser = fakeBrowser(profile.home)

    // First launch creates the default workspace; add an OAuth MCP source to it.
    const first = await launch()
    await enterWithoutConnection(first.window)
    await expect(first.window.getByText('No sessions yet')).toBeVisible()
    await first.app.close()
    const config = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
    const sourceDir = join(config.workspaces[0]!.rootPath, 'sources', 'fake-mcp')
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'config.json'), JSON.stringify({
      id: 'fake-mcp_1', slug: 'fake-mcp', name: 'Fake MCP', type: 'mcp', provider: 'fake', enabled: true,
      mcp: { transport: 'http', url: `${provider.url}/mcp`, authType: 'oauth' },
    }, null, 2))

    const { window, pageErrors } = await launch({ env: browser.env })
    await expect(window.getByText('No sessions yet')).toBeVisible()
    const result = await window.evaluate(() =>
      (globalThis as unknown as { electronAPI: { performOAuth(args: { sourceSlug: string }): Promise<{ success: boolean; error?: string }> } })
        .electronAPI.performOAuth({ sourceSlug: 'fake-mcp' }))
    expect(result).toEqual(expect.objectContaining({ success: true }))

    // The browser was opened once, on the provider's authorize URL with a loopback redirect.
    const opened = browser.opened()
    expect(opened).toHaveLength(1)
    const authorize = new URL(opened[0]!)
    expect(authorize.origin).toBe(provider.url)
    const redirectUri = authorize.searchParams.get('redirect_uri')!
    expect(redirectUri).toMatch(/^http:\/\/localhost:\d+\/callback$/)
    expect(opened[0]).not.toContain('thecraftagents.com')
    expect(opened[0]).not.toContain('code.nexgile.com')

    // Registration, authorize and token exchange all used that same loopback redirect.
    expect(provider.registeredRedirectUris).toEqual([[redirectUri]])
    expect(provider.authorizeRedirectUris).toEqual([redirectUri])
    expect(provider.answersToOthers).toEqual([400, 400, 400])
    expect(provider.tokenRequests).toHaveLength(1)
    expect(provider.tokenRequests[0]!.get('redirect_uri')).toBe(redirectUri)
    expect(provider.tokenRequests[0]!.get('code')).toBe('fake-auth-code')

    // The source is now signed in.
    await expect.poll(() => {
      const saved = JSON.parse(readFileSync(join(sourceDir, 'config.json'), 'utf-8')) as { isAuthenticated?: boolean }
      return saved.isAuthenticated
    }).toBe(true)
    expect(existsSync(join(profile.configDir, 'credentials.enc')) || existsSync(join(profile.configDir, 'credentials'))).toBe(true)
    expect(pageErrors).toEqual([])
  } finally {
    await provider.close()
  }
})
