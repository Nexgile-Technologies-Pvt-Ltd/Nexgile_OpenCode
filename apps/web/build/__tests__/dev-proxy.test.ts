/** The paths the web app's servers hand to the platform (WEB-01, build/dev-proxy.ts). */
import { describe, expect, test } from 'bun:test'
import { DEV_RUNNER_PATH, devRunnerProxyEntry, isPlatformPath, sharedFlyProxyEntry, viteProxyEntries } from '../dev-proxy'
import type { IncomingMessage } from 'node:http'
import { withTraceparentParam } from '../../src/shell/traceparent'

describe('shared Fly RPC proxy', () => {
  const [path, proxy] = Object.entries(sharedFlyProxyEntry(5180, 'http://127.0.0.1:4100'))[0]!
  const id = 'ae82ea23-1234-4321-9999-000000000000'
  const url = `/api/v1/orgs/${id}/workspaces/${id}/rpc`
  test('only an exact RPC path goes to the TLS gateway', () => {
    expect(proxy.target).toBe('https://app.staging.nexgileaidynamics.com')
    expect(proxy.secure).toBe(true)
    expect(viteMatches(path, url)).toBe(true)
    const traced = new URL(withTraceparentParam('ws://localhost:5180' + url))
    expect(viteMatches(path, traced.pathname + traced.search)).toBe(true)
    expect(viteMatches(path, traced.pathname + traced.search + '&auth=token')).toBe(false)
    for (const suffix of ['?auth=token', '?x=1', '/foo']) expect(viteMatches(path, url + suffix)).toBe(false)
    expect(() => sharedFlyProxyEntry(5180, 'https://example.org')).toThrow()
  })
  test('refuses foreign, missing, ambiguous and cross-site credentials before proxying', async () => {
    const cookie = 'nexgile_session=' + 'x'.repeat(43)
    const standard = { host: 'localhost:5180', origin: 'http://localhost:5180', upgrade: 'websocket', cookie }
    for (const change of [{ origin: 'http://localhost:5181' }, { host: 'example.org' }, { origin: '' }, { 'sec-fetch-site': 'cross-site' }, { cookie: '' }, { cookie: cookie + '; ' + cookie }]) {
      const req = { method: 'GET', url, socket: { remoteAddress: '127.0.0.1' }, headers: { ...standard, ...change } } as unknown as IncomingMessage
      expect(await proxy.bypass!(req, undefined, proxy)).toBe(false)
    }
  })
})

const PLATFORM = ['/api', '/api/v1/orgs/o/workspaces/w/rpc', '/api?x=1', '/mcp', '/mcp?x=1', '/mcp/', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/.well-known/openid-configuration', '/.well-known/jwks.json']
const SHELL = ['/mcpx', '/apix', '/sign-in', '/o/acme-dev/agents', '/', '/__dev/runner', '/.well-known/other', '/o/api']

/** How Vite picks a proxy entry: a key starting with ^ is a regular expression, else a prefix. */
function viteMatches(key: string, url: string): boolean {
  return key.startsWith('^') ? new RegExp(key).test(url) : url.startsWith(key)
}

describe('isPlatformPath', () => {
  test.each(PLATFORM)('%s goes to the platform', path => {
    expect(isPlatformPath(path)).toBe(true)
  })
  test.each(SHELL)('%s stays with the shell', path => {
    expect(isPlatformPath(path)).toBe(false)
  })
})

describe('viteProxyEntries', () => {
  const entries = viteProxyEntries('http://127.0.0.1:4100')

  test('Vite proxies exactly the platform paths', () => {
    for (const path of PLATFORM) expect(Object.keys(entries).some(key => viteMatches(key, path))).toBe(true)
    for (const path of SHELL) expect(Object.keys(entries).some(key => viteMatches(key, path))).toBe(false)
  })

  test('every entry goes to the target unchanged; /api also carries WebSockets (the gateway)', () => {
    for (const entry of Object.values(entries)) {
      expect(entry.target).toBe('http://127.0.0.1:4100')
      expect(entry.rewrite).toBeUndefined()
      expect(entry.changeOrigin).toBe(true)
    }
    const api = Object.entries(entries).find(([key]) => viteMatches(key, '/api/v1/orgs/o/workspaces/w/rpc'))!
    expect(api[1].ws).toBe(true)
  })
})

describe('devRunnerProxyEntry', () => {
  const entries = devRunnerProxyEntry('ws://127.0.0.1:9100')
  const entry = entries[DEV_RUNNER_PATH]!

  test('the WebSocket of /__dev/runner goes to the headless server at /', () => {
    expect(Object.keys(entries)).toEqual(['/__dev/runner'])
    expect(entry.ws).toBe(true)
    expect(entry.target).toBe('ws://127.0.0.1:9100')
    expect(entry.rewrite?.('/__dev/runner')).toBe('/')
  })

  // Vite calls `bypass` with a response for an HTTP request and with none for a WebSocket upgrade
  const bypass = entry.bypass as (req: { url?: string }, res: object | undefined) => string | undefined

  test('a page load of /__dev/runner stays with the shell (Vite serves the app)', () => {
    expect(bypass({ url: '/__dev/runner?ws=demo' }, {})).toBe('/__dev/runner?ws=demo')
    expect(bypass({}, {})).toBe('/')
  })

  test('the WebSocket upgrade of /__dev/runner is not bypassed: it goes on to the server', () => {
    expect(bypass({ url: '/__dev/runner' }, undefined)).toBeUndefined()
    expect(bypass({ url: '/__dev/runner?x=1' }, undefined)).toBeUndefined()
  })
})
