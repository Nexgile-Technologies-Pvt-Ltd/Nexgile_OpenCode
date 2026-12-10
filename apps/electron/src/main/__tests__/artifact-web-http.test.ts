/**
 * Open in browser: what the app's 127.0.0.1 server answers a browser (`artifact-web-http.ts`):
 * the link signs in once, every other address needs its cookie and this page's own requests,
 * the page and its assets come only from the renderer's build, the kit is public and read-only,
 * and the WebSocket opens only for this origin with the cookie.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ARTIFACT_WEB_CHANNELS,
  ARTIFACT_WEB_EVENTS,
  artifactWebCookieName,
  artifactWebSignInPath,
  parseArtifactWebSignIn,
} from '@nexgile/app-ui/shared/artifact-web'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { createArtifactWebHttpHandler, isArtifactWebUpgradeAllowed, readCookie, sameToken } from '../artifact-web-http'

const TOKEN = 'T'.repeat(43)
const WS = '786574bb-a2a6-a228-8dfb-c581f2884d10'
let dir: string
let server: Server
let origin: string
let cookieName: string
const kitAsked: string[] = []

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'artifact-web-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'artifact-web.html'), '<!doctype html><title>page</title>')
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>the app</title>')
  writeFileSync(join(dir, 'assets', 'app-1234.js'), 'console.log(1)')
  writeFileSync(join(dir, 'secret.txt'), 'not served')
  server = createServer(createArtifactWebHttpHandler({
    token: TOKEN,
    cookieName: () => cookieName,
    rendererDir: dir,
    hasWorkspace: (id) => id === WS,
    kit: async (file, method) => {
      kitAsked.push(`${method} ${file}`)
      return new Response(file === 'chart.js' ? 'window.Chart = function () {}' : 'Not in the artifact kit', {
        status: file === 'chart.js' ? 200 : 404,
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      })
    },
  }))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  origin = `http://127.0.0.1:${port}`
  cookieName = artifactWebCookieName(port)
})

afterAll(() => {
  server.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A request as a browser would send it: a page load the person started, unless told otherwise */
function get(path: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${origin}${path}`, {
    redirect: 'manual',
    headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', ...headers },
  })
}

const signedIn = () => ({ cookie: `${cookieName}=${TOKEN}`, 'sec-fetch-site': 'same-origin' })

describe('the link', () => {
  it('signs in with an HttpOnly, SameSite=Strict cookie and moves on to the creation without the token', async () => {
    const res = await get(artifactWebSignInPath(TOKEN, WS, { artifactId: 'launch-plan-3fa9c1', version: 2 }))
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toBe(`${cookieName}=${TOKEN}; Path=/; HttpOnly; SameSite=Strict`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const page = await res.text()
    const target = /url=([^"]+)"/.exec(page)?.[1]?.replace(/&amp;/g, '&')
    expect(target).toBe(`/artifact?workspaceId=${WS}&artifactWindow=launch-plan-3fa9c1&artifactVersion=2&route=artifacts%2Flaunch-plan-3fa9c1%2Fv%2F2`)
    expect(target).not.toContain(TOKEN)
  })

  it('refuses a wrong token, a workspace the app does not have, and a link loaded as anything but a page', async () => {
    const wrong = await get(artifactWebSignInPath('W'.repeat(43), WS, { artifactId: 'plan' }))
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect((await get(artifactWebSignInPath(TOKEN, 'other-workspace', { artifactId: 'plan' }))).status).toBe(404)
    const image = await get(artifactWebSignInPath(TOKEN, WS, { artifactId: 'plan' }), { 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' })
    expect(image.status).toBe(403)
    expect(image.headers.get('set-cookie')).toBeNull()
    expect((await get(`/t/${TOKEN}/w/${WS}/artifact/..%2Fsecret`)).status).toBe(404)
  })

  it('names only artifact ids and versions from 1', () => {
    expect(parseArtifactWebSignIn(`/t/${TOKEN}/w/${WS}/artifact/plan-1/3`)).toEqual({ token: TOKEN, workspaceId: WS, target: { artifactId: 'plan-1', version: 3 } })
    expect(parseArtifactWebSignIn(`/t/${TOKEN}/w/${WS}/artifact/plan-1`)).toEqual({ token: TOKEN, workspaceId: WS, target: { artifactId: 'plan-1' } })
    for (const bad of [`/t/${TOKEN}/w/${WS}/artifact/Plan`, `/t/${TOKEN}/w/${WS}/artifact/plan/0`, `/t/short/w/${WS}/artifact/plan`, `/t/${TOKEN}/w/../artifact/plan`]) {
      expect(parseArtifactWebSignIn(bad)).toBeNull()
    }
    expect(() => artifactWebSignInPath(TOKEN, 'a/b', { artifactId: 'plan' })).toThrow()
  })
})

describe('the page and its files', () => {
  it('serves the page only with the cookie, under its own policy, never framed', async () => {
    const res = await get('/artifact?workspaceId=x', signedIn())
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('<title>page</title>')
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'")
    // The app's own fonts (FND-02): no font or stylesheet from Google Fonts or any other host
    expect(res.headers.get('content-security-policy')).toContain("font-src 'self' data:;")
    expect(res.headers.get('content-security-policy')).toContain("style-src 'self' 'unsafe-inline';")
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect((await get('/artifact', { 'sec-fetch-site': 'same-origin' })).status).toBe(401)
    expect((await get('/artifact', { cookie: `${cookieName}=${'W'.repeat(43)}`, 'sec-fetch-site': 'same-origin' })).status).toBe(401)
  })

  it('refuses requests another site or another port starts; a page opened from elsewhere asks again once', async () => {
    for (const site of ['cross-site', 'same-site']) {
      const fetched = await get('/artifact', { ...signedIn(), 'sec-fetch-site': site, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' })
      expect(fetched.status).toBe(403)
    }
    const navigated = await get('/artifact?workspaceId=x', { ...signedIn(), 'sec-fetch-site': 'cross-site' })
    expect(navigated.status).toBe(200)
    expect(await navigated.text()).toContain('url=/artifact?workspaceId=x&amp;again=1')
    expect((await get('/artifact?workspaceId=x&again=1', { ...signedIn(), 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  })

  it('serves the build\'s assets and nothing else of it', async () => {
    const js = await get('/assets/app-1234.js', signedIn())
    expect(js.status).toBe(200)
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await js.text()).toBe('console.log(1)')
    for (const path of ['/index.html', '/secret.txt', '/assets/../secret.txt', '/assets/%2e%2e/secret.txt', '/assets/missing.js']) {
      expect((await get(path, signedIn())).status).toBe(404)
    }
    expect((await get('/assets/app-1234.js', { 'sec-fetch-site': 'same-origin' })).status).toBe(401)
  })

  it('answers the kit without the cookie (the frame has an origin of its own), read-only', async () => {
    const res = await get('/kit/chart.js', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(await res.text()).toContain('window.Chart')
    expect((await get('/kit/missing.js')).status).toBe(404)
    const post = await fetch(`${origin}/kit/chart.js`, { method: 'POST' })
    expect(post.status).toBe(405)
    expect(kitAsked).toEqual(['GET chart.js', 'GET missing.js'])
  })
})

describe('the WebSocket', () => {
  const upgrade = (headers: Record<string, string | undefined>, url = '/ws') => ({ url, headers: { host: '127.0.0.1:4000', ...headers } }) as never

  it('opens only for this origin\'s page, with the cookie, on its path', () => {
    const cookie = `${artifactWebCookieName(4000)}=${TOKEN}`
    const name = artifactWebCookieName(4000)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000', cookie }), name, TOKEN)).toBe(true)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000', cookie, 'sec-fetch-site': 'same-origin' }), name, TOKEN)).toBe(true)
    // Another port of this computer: same-site, and its requests would carry the cookie
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:3000', cookie }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000', cookie, 'sec-fetch-site': 'same-site' }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'https://evil.example', cookie }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'null', cookie }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ cookie }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000' }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000', cookie: `${name}=${'W'.repeat(43)}` }), name, TOKEN)).toBe(false)
    expect(isArtifactWebUpgradeAllowed(upgrade({ origin: 'http://127.0.0.1:4000', cookie }, '/other'), name, TOKEN)).toBe(false)
  })

  it('reads cookies and compares tokens safely', () => {
    expect(readCookie('a=1; nexgile_artifacts_1=x%20y; b=2', 'nexgile_artifacts_1')).toBe('x y')
    expect(readCookie('a=%E0%A4%A', 'a')).toBeUndefined()
    expect(readCookie(undefined, 'a')).toBeUndefined()
    expect(sameToken(TOKEN, TOKEN)).toBe(true)
    expect(sameToken(`${TOKEN}x`, TOKEN)).toBe(false)
    expect(sameToken(undefined, TOKEN)).toBe(false)
  })
})

describe('what the browser tab may ask for', () => {
  it('only the creation\'s channels: never a chat, a command, a file or a setting that changes', () => {
    const known = new Set(Object.values(RPC_CHANNELS).flatMap(group => Object.values(group as Record<string, string>)))
    for (const channel of [...ARTIFACT_WEB_CHANNELS, ...ARTIFACT_WEB_EVENTS]) expect(known.has(channel)).toBe(true)
    const prefixes = new Set(ARTIFACT_WEB_CHANNELS.map(channel => channel.split(':')[0]))
    expect([...prefixes].sort()).toEqual(['artifacts', 'pages', 'preferences', 'theme', 'window', 'workspaces'])
    for (const channel of ARTIFACT_WEB_CHANNELS) {
      expect(channel).not.toMatch(/^(sessions?|session|shell|terminal|file|fs|settings|credentials|oauth|sources|dialog):/)
    }
    // The theme and preferences are read, never written; the window only shows a route in the app
    expect(ARTIFACT_WEB_CHANNELS.filter(c => c.startsWith('theme:') || c.startsWith('preferences:')).every(c => /:(get|load|read)/i.test(c))).toBe(true)
    expect(ARTIFACT_WEB_CHANNELS.filter(c => c.startsWith('window:'))).toEqual([RPC_CHANNELS.window.SHOW_IN_MAIN_WINDOW])
    // A chat's events never reach the tab
    expect(ARTIFACT_WEB_EVENTS.every(e => /^(artifacts|pages|theme):/.test(e))).toBe(true)
  })
})
