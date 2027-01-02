/**
 * `web:serve` (WEB-10 step 4, scripts/serve-dist.ts): a fixture build and a fake platform-api, both
 * on free ports. Headers per path, the shell fallback, what is never served, and the platform paths
 * through the proxy with Origin, Cookie and Sec-Fetch-* unchanged, on HTTP and WebSocket.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Server } from 'bun'
import { ASSET_CACHE_CONTROL, webHeadersTable, webSecurityHeaders } from '../../build/security-headers'
import { builtFramesOrigin, refusedHandshakeStatus, sendableCode, servedFolder, startServeDist, type ServeDist } from '../serve-dist'

const OPTIONS = { framesOrigin: 'http://127.0.0.1:5181', inlineScriptHashes: ['sha256-AAAA'], production: false }
/** Longer than Bun's default idle timeout (10 s; it ends a quiet connection after about 12 s), which cut event streams through web:serve (SPC-18 local staging). */
const QUIET_MS = 15_000
const ROOT = mkdtempSync(join(tmpdir(), 'nexgile-serve-dist-'))
const DIST = join(ROOT, 'dist')
const FRAMES = join(ROOT, 'dist-frames')
const SECRET_OUTSIDE = join(ROOT, 'outside.txt')

function write(file: string, text: string) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

interface Seen { method: string; path: string; headers: Record<string, string>; body: string }
let seen: Seen[] = []
let upstream: Server<{ origin: string }>
let served: ServeDist

beforeAll(async () => {
  write(join(DIST, 'index.html'), '<!doctype html><title>app</title>')
  write(join(DIST, 'assets', 'index-abc123.js'), 'console.log(1)')
  write(join(DIST, 'assets', 'index-abc123.js.map'), '{"sources":["secret.ts"]}')
  write(join(DIST, 'assets', 'index-abc123.css'), 'body{}')
  write(join(DIST, 'button', 'feedback-1.0.0.js'), 'console.log(2)')
  write(join(DIST, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  write(join(DIST, 'bundle-report.json'), '{}')
  write(join(DIST, '.vite', 'manifest.json'), '{}')
  write(join(DIST, '.well-known', 'security.txt'), 'Contact: mailto:security@example.test\n')
  write(join(DIST, '.well-known', 'other.txt'), 'not for the site')
  write(join(DIST, '_headers.json'), JSON.stringify(webHeadersTable(OPTIONS)))
  write(SECRET_OUTSIDE, 'outside the site')
  write(join(FRAMES, 'frame.html'), '<!doctype html><title>frame</title>')
  write(join(FRAMES, 'kit', 'fonts.css'), '@font-face{}')
  write(join(FRAMES, '_headers.json'), JSON.stringify({ '/frame.html': { 'Content-Security-Policy': "default-src 'none'", 'X-Content-Type-Options': 'nosniff' }, '/kit/*': { 'Access-Control-Allow-Origin': '*' } }))

  upstream = Bun.serve<{ origin: string }, never>({
    hostname: '127.0.0.1',
    port: 0,
    // platform-api keeps a quiet connection open longer than Bun's default 10 s (its idleTimeoutSeconds)
    idleTimeout: 60,
    async fetch(request, server) {
      const url = new URL(request.url)
      const headers = Object.fromEntries(request.headers.entries())
      if (url.pathname === '/api/v1/me/notifications/stream') {
        // an event stream with a quiet spell longer than Bun's default idle timeout between its two events
        const encoder = new TextEncoder()
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            controller.enqueue(encoder.encode('event: unread\ndata: {"count":0}\n\n'))
            await Bun.sleep(QUIET_MS)
            controller.enqueue(encoder.encode('event: unread\ndata: {"count":1}\n\n'))
            controller.close()
          },
        })
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } })
      }
      if (url.pathname.endsWith('/rpc')) {
        // PLT-08's check: only the app origin may open the gateway
        if (headers.origin !== 'http://localhost:5180') return new Response('origin_not_allowed', { status: 403 })
        // and a workspace the person cannot see answers as one that does not exist
        if (url.pathname.includes('/workspaces/missing/')) return new Response('not_found', { status: 404 })
        seen.push({ method: 'UPGRADE', path: url.pathname + url.search, headers, body: '' })
        return server.upgrade(request, { data: { origin: headers.origin }, headers: { 'Sec-WebSocket-Protocol': 'nexgile.v1' } }) ? undefined : new Response('no', { status: 400 })
      }
      seen.push({ method: request.method, path: url.pathname + url.search, headers, body: await request.text() })
      if (url.pathname === '/api/v1/gzip') {
        return new Response(gzipSync('{"compressed":true}'), { headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } })
      }
      if (url.pathname === '/api/v1/auth/sign-in') return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:9101/authorize?x=1' } })
      const answer = new Headers({ 'Content-Type': 'application/json' })
      answer.append('Set-Cookie', 'nexgile_session=s1; HttpOnly; SameSite=Lax; Path=/')
      answer.append('Set-Cookie', 'other=2; Path=/')
      return new Response(JSON.stringify({ ok: true, path: url.pathname }), { status: url.pathname === '/api/v1/missing' ? 404 : 200, headers: answer })
    },
    websocket: {
      message(ws, message) {
        if (message === 'close-4001') return ws.close(4001, 'bye')
        ws.send(typeof message === 'string' ? `echo:${message}` : message)
      },
      open(ws) {
        ws.send('hello')
      },
    },
  })
  served = startServeDist({ distDir: DIST, framesDir: FRAMES, platformUrl: `http://127.0.0.1:${upstream.port}`, port: 0, framesPort: 0 })
})

afterAll(async () => {
  await served.stop()
  upstream.stop(true)
  rmSync(ROOT, { recursive: true, force: true })
})

const get = (path: string, init?: RequestInit) => fetch(`${served.url}${path}`, { redirect: 'manual', ...init })

describe('the app files', () => {
  test('index.html and every shell route: the document headers and the shell', async () => {
    for (const path of ['/', '/index.html', '/sign-in?returnTo=%2Fx', '/o/acme/agents/w/123', '/o/acme/specs/SHOP.', '/o/acme/specs/SHOP.).', '/o/acme/specs/a.b)', '/o/acme/specs/SHOP/design/components/Basket.Service', '/o/acme/specs/SHOP/design/components/Orders.js', '/apix', '/mcpx']) {
      const response = await get(path)
      expect(response.status, path).toBe(200)
      expect(await response.text(), path).toContain('<title>app</title>')
      expect(response.headers.get('content-type'), path).toStartWith('text/html')
      for (const [name, value] of Object.entries(webSecurityHeaders(OPTIONS))) expect(response.headers.get(name), `${path} ${name}`).toBe(value)
      expect(response.headers.get('set-cookie'), path).toBeNull()
    }
  })

  test('a hashed asset: immutable, with nosniff and its type', async () => {
    const response = await get('/assets/index-abc123.js')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe(ASSET_CACHE_CONTROL)
    expect(response.headers.get('content-type')).toContain('javascript')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(await response.text()).toBe('console.log(1)')
  })

  test("the feedback button's script: any page may load it, for a year (BTN-2)", async () => {
    const response = await get('/button/feedback-1.0.0.js')
    expect([response.status, response.headers.get('access-control-allow-origin'), response.headers.get('cross-origin-resource-policy'), response.headers.get('cache-control')]).toEqual([200, '*', 'cross-origin', ASSET_CACHE_CONTROL])
    expect(response.headers.get('content-type')).toContain('javascript')
    // a version that never was
    expect((await get('/button/feedback-0.0.1.js')).status).toBe(404)
    // and never a page of the app with the button's headers
    for (const path of ['/button/', '/button/feedback-1.0.0', '/button/feedback-1.0.0.']) expect((await get(path)).status, path).toBe(404)
  })

  test('HEAD has the headers and no body', async () => {
    const response = await get('/o/acme/agents', { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(await response.text()).toBe('')
  })

  test('a missing asset or file is a 404 with the common headers, never the shell', async () => {
    for (const path of ['/assets/missing.js', '/assets/', '/missing.svg', '/robots.txt', '/.well-known/missing.txt', '/.env']) {
      const response = await get(path)
      expect(response.status, path).toBe(404)
      expect(await response.text(), path).not.toContain('<title>app</title>')
      expect(response.headers.get('x-content-type-options'), path).toBe('nosniff')
    }
  })

  test('/.well-known/security.txt (OPS-05, RFC 9116) is served as the CDN serves it: text, with the common headers', async () => {
    for (const method of ['GET', 'HEAD']) {
      const response = await get('/.well-known/security.txt', { method })
      expect(response.status, method).toBe(200)
      expect(response.headers.get('content-type'), method).toBe('text/plain;charset=utf-8')
      expect(response.headers.get('x-content-type-options'), method).toBe('nosniff')
      expect(await response.text(), method).toBe(method === 'GET' ? 'Contact: mailto:security@example.test\n' : '')
    }
    const encoded = await get('/%2Ewell-known/security.txt')
    expect(encoded.status).toBe(200)
  })

  test('the build files, source maps and dot files are never served', async () => {
    for (const path of ['/_headers.json', '/bundle-report.json', '/assets/index-abc123.js.map', '/.vite/manifest.json', '/.vite/', '/%2evite/manifest.json', '/.well-known/other.txt', '/.well-known/', '/.well-known/security.txt/']) {
      const response = await get(path)
      expect(response.status, path).toBe(404)
      expect(await response.text(), path).not.toContain('sources')
    }
  })

  test('nothing outside the site, whatever the encoding', async () => {
    for (const path of ['/../outside.txt', '/%2e%2e/outside.txt', '/..%2foutside.txt', '/assets/..%2f..%2foutside.txt', '/assets/%2e%2e%2f%2e%2e%2foutside.txt', '/..%5coutside.txt', '/%00/index.html', '/%E0%A4%A']) {
      const response = await get(path)
      expect([200, 400, 404], path).toContain(response.status)
      expect(await response.text(), path).not.toContain('outside the site')
    }
    expect((await get('/%E0%A4%A')).status).toBe(400)
  })

  test('only GET and HEAD reach the files', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = await get('/o/acme/agents', { method, body: method === 'DELETE' ? undefined : 'x' })
      expect(response.status, method).toBe(405)
      expect(response.headers.get('allow')).toBe('GET, HEAD')
    }
  })
})

describe('the platform paths through the proxy', () => {
  test('/api, /mcp and the OAuth metadata reach platform-api, not the shell', async () => {
    seen = []
    for (const path of ['/api/v1/me', '/api', '/mcp', '/mcp/x?y=1', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
      const response = await get(path)
      expect(await response.text(), path).toContain('"ok":true')
    }
    expect(seen.map(s => s.path)).toEqual(['/api/v1/me', '/api', '/mcp', '/mcp/x?y=1', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server'])
  })

  test('Origin, Cookie and Sec-Fetch-* reach platform-api unchanged; the body and method too', async () => {
    seen = []
    await get('/api/v1/orgs?x=1', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5199',
        Cookie: 'nexgile_session=abc; other=1',
        'Sec-Fetch-Site': 'same-site',
        'Sec-Fetch-Mode': 'cors',
        'X-CSRF-Token': 'tok',
        'Content-Type': 'application/json',
      },
      body: '{"name":"x"}',
    })
    const request = seen[0]!
    expect(request).toMatchObject({ method: 'POST', path: '/api/v1/orgs?x=1', body: '{"name":"x"}' })
    expect(request.headers.origin).toBe('http://localhost:5199')
    expect(request.headers.cookie).toBe('nexgile_session=abc; other=1')
    expect(request.headers['sec-fetch-site']).toBe('same-site')
    expect(request.headers['sec-fetch-mode']).toBe('cors')
    expect(request.headers['x-csrf-token']).toBe('tok')
    expect(request.headers['content-type']).toBe('application/json')
    // No forwarding headers are made up (as the Vite proxy)
    expect(request.headers['x-forwarded-for']).toBeUndefined()
  })

  test("platform-api's answer as it is: status, every Set-Cookie, a redirect not followed, an encoded body", async () => {
    const missing = await get('/api/v1/missing')
    expect(missing.status).toBe(404)
    expect(missing.headers.getSetCookie()).toEqual(['nexgile_session=s1; HttpOnly; SameSite=Lax; Path=/', 'other=2; Path=/'])
    // The app's document headers are not added to an API answer
    expect(missing.headers.get('content-security-policy')).toBeNull()

    const redirect = await get('/api/v1/auth/sign-in')
    expect(redirect.status).toBe(302)
    expect(redirect.headers.get('location')).toBe('http://127.0.0.1:9101/authorize?x=1')

    const gzip = await get('/api/v1/gzip', { headers: { 'Accept-Encoding': 'gzip' } })
    expect(gzip.headers.get('content-encoding')).toBe('gzip')
    expect(await gzip.json()).toEqual({ compressed: true })
  })

  test('platform-api down: 502 platform_unavailable', async () => {
    const down = startServeDist({ distDir: DIST, framesDir: null, platformUrl: 'http://127.0.0.1:9', port: 0 })
    try {
      const response = await fetch(`${down.url}/api/v1/me`)
      expect(response.status).toBe(502)
      expect(await response.json()).toMatchObject({ error: { code: 'platform_unavailable' } })
      expect(down.framesUrl).toBeNull()
    } finally {
      await down.stop()
    }
  })

  test('an event stream stays open through a quiet spell longer than 10 s: both events arrive, the stream ends cleanly', async () => {
    const response = await get('/api/v1/me/notifications/stream', { headers: { Accept: 'text/event-stream' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/event-stream')
    // with Bun's default idle timeout the proxy cut the connection here and reading threw
    const text = await response.text()
    expect(text).toBe('event: unread\ndata: {"count":0}\n\nevent: unread\ndata: {"count":1}\n\n')
  }, QUIET_MS + 10_000)
})

describe('the gateway WebSocket through the proxy', () => {
  const wsUrl = () => `${served.url.replace('http:', 'ws:')}/api/v1/orgs/o1/workspaces/w1/rpc?x=1`

  function open(headers: Record<string, string>, protocols: string[] = ['nexgile.v1']) {
    const socket = new WebSocket(wsUrl(), { headers, protocols } as unknown as string[])
    const messages: string[] = []
    const events: string[] = []
    socket.addEventListener('message', event => messages.push(String(event.data)))
    const done = new Promise<{ opened: boolean; code: number; reason: string }>(settle => {
      let opened = false
      socket.addEventListener('open', () => {
        opened = true
        events.push('open')
      })
      socket.addEventListener('error', () => events.push('error'))
      socket.addEventListener('close', event => settle({ opened, code: event.code, reason: event.reason }))
    })
    return { socket, messages, events, done }
  }

  test('Origin, Cookie and Sec-Fetch-Site reach the gateway unchanged; messages both ways; its close code comes back', async () => {
    seen = []
    const { socket, messages, done } = open({ Origin: 'http://localhost:5180', Cookie: 'nexgile_session=abc', 'Sec-Fetch-Site': 'same-origin' })
    await new Promise<void>(resolve => socket.addEventListener('open', () => resolve(), { once: true }))
    expect(socket.protocol).toBe('nexgile.v1')
    socket.send('ping')
    await Bun.sleep(100)
    socket.send('close-4001')
    const closed = await done
    expect(closed).toMatchObject({ opened: true, code: 4001, reason: 'bye' })
    // The gateway's first message, sent before the browser's socket was open, is not lost
    expect(messages).toEqual(['hello', 'echo:ping'])
    const upgrade = seen.find(s => s.method === 'UPGRADE')!
    expect(upgrade.path).toBe('/api/v1/orgs/o1/workspaces/w1/rpc?x=1')
    expect(upgrade.headers.origin).toBe('http://localhost:5180')
    expect(upgrade.headers.cookie).toBe('nexgile_session=abc')
    expect(upgrade.headers['sec-fetch-site']).toBe('same-origin')
    expect(upgrade.headers['sec-websocket-protocol']).toBe('nexgile.v1')
  })

  test('a handshake the gateway refuses (another Origin) is refused here too: the socket never opens', async () => {
    const { events, done } = open({ Origin: 'http://localhost:5199', Cookie: 'nexgile_session=abc' })
    const closed = await done
    expect(closed.opened).toBe(false)
    expect(events).not.toContain('open')
  })

  test("a refused handshake keeps the gateway's status, as the production edge does; an unreachable platform is 502", async () => {
    const status = async (base: string, path: string, origin: string) => {
      const url = new URL(path, base)
      const request = [`GET ${url.pathname} HTTP/1.1`, `Host: ${url.host}`, 'Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', `Origin: ${origin}`, '', ''].join('\r\n')
      return await new Promise<string>((resolve, reject) => {
        let data = ''
        void Bun.connect({
          hostname: url.hostname,
          port: Number(url.port),
          socket: {
            open: socket => void socket.write(request),
            data: (socket, chunk) => {
              data += Buffer.from(chunk).toString('latin1')
              const line = /^HTTP\/1\.1 (\d{3})/.exec(data)
              if (line) {
                socket.end()
                resolve(line[1]!)
              }
            },
            error: (_socket, error) => reject(error),
          },
        })
      })
    }
    expect(await status(served.url, '/api/v1/orgs/o1/workspaces/w1/rpc', 'http://localhost:5199')).toBe('403')
    expect(await status(served.url, '/api/v1/orgs/o1/workspaces/missing/rpc', 'http://localhost:5180')).toBe('404')
    const down = startServeDist({ distDir: DIST, framesDir: FRAMES, platformUrl: 'http://127.0.0.1:9', port: 0, framesPort: 0 })
    try {
      expect(await status(down.url, '/api/v1/orgs/o1/workspaces/w1/rpc', 'http://localhost:5180')).toBe('502')
    } finally {
      await down.stop()
    }
  })

  test('the browser closing goes to the gateway', async () => {
    const { socket, done } = open({ Origin: 'http://localhost:5180' })
    await new Promise<void>(resolve => socket.addEventListener('open', () => resolve(), { once: true }))
    socket.close(1000, 'done')
    expect((await done).code).toBe(1000)
  })
})

describe('the frames site', () => {
  test('its files with its own headers; nothing else, no shell, read-only', async () => {
    const frame = await fetch(`${served.framesUrl}/frame.html`)
    expect(frame.status).toBe(200)
    expect(frame.headers.get('content-security-policy')).toBe("default-src 'none'")
    const kit = await fetch(`${served.framesUrl}/kit/fonts.css`)
    expect(kit.headers.get('access-control-allow-origin')).toBe('*')
    expect(kit.headers.get('content-type')).toContain('text/css')
    for (const path of ['/', '/index.html', '/o/acme', '/_headers.json', '/api/v1/me']) expect((await fetch(`${served.framesUrl}${path}`)).status, path).toBe(404)
    expect((await fetch(`${served.framesUrl}/frame.html`, { method: 'POST', body: 'x' })).status).toBe(405)
  })
})

describe('helpers', () => {
  test("refusedHandshakeStatus: the status in Bun's client error, else 502", () => {
    const failed = (status: string) => `WebSocket connection to 'ws://127.0.0.1:4100/api/v1/orgs/o/workspaces/w/rpc' failed: Expected 101 status code: ${status}`
    expect(['401', '403', '404', '409', '429', '503'].map(code => refusedHandshakeStatus(failed(code)))).toEqual([401, 403, 404, 409, 429, 503])
    // not a refusal status, no status, or no answer at all
    expect([failed('200'), failed('302'), failed('4011'), 'connect ECONNREFUSED 127.0.0.1:4100', undefined].map(refusedHandshakeStatus)).toEqual([502, 502, 502, 502, 502])
  })

  test('sendableCode: report-only codes become 1011', () => {
    expect([1000, 1001, 1008, 1011, 4001, 3000].map(sendableCode)).toEqual([1000, 1001, 1008, 1011, 4001, 3000])
    expect([1005, 1006, 1004, 1015, 999, 2000, 5000].map(sendableCode)).toEqual([1011, 1011, 1011, 1011, 1011, 1011, 1011])
  })

  test('builtFramesOrigin reads frame-src of the built policy', () => {
    expect(builtFramesOrigin(webHeadersTable(OPTIONS))).toBe('http://127.0.0.1:5181')
    expect(builtFramesOrigin({})).toBeNull()
  })

  test('servedFolder: `dist`, with --tests the build for the browser tests; a folder that is not there names the command that makes it', () => {
    expect(servedFolder([], ROOT)).toEqual({ folder: 'dist', distDir: DIST })
    expect(() => servedFolder(['--tests'], ROOT)).toThrow('apps/web/dist-tests is missing: run `bun run web:build:tests` first')
    write(join(ROOT, 'dist-tests', 'index.html'), '<!doctype html><title>tests</title>')
    expect(servedFolder(['--tests'], ROOT)).toEqual({ folder: 'dist-tests', distDir: join(ROOT, 'dist-tests') })
    expect(() => servedFolder([], join(ROOT, 'assets'))).toThrow('run `bun run web:build` first')
  })
})
