/**
 * The frames dev server (WEB-13, frames/dev-server.ts) on a random port: frame.html and a kit file
 * with their headers and bodies, HEAD, refusals, and no cookie anywhere.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtifactKitStore } from '@nexgile/shared/artifacts/kit'
import { startFramesServer, type FramesServer } from '../dev-server'
import { frameHtml } from '../frame-html'
import { framesSecurityHeaders } from '../headers'
import { stageKitInChild } from './stage-kit'

const FRAMES = 'http://127.0.0.1:5181'
const APPS = ['http://localhost:5180', 'http://127.0.0.1:5180']
let root: string
let server: FramesServer

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-frames-dev-test-'))
  await stageKitInChild(root)
  server = startFramesServer({ framesOrigin: FRAMES, appOrigins: APPS, kit: createArtifactKitStore(root), port: 0, log: { warn() {}, error() {} } })
}, 120_000)

afterAll(async () => {
  await server?.stop()
  rmSync(root, { recursive: true, force: true })
})

const headersOf = (response: Response) => Object.fromEntries([...response.headers].filter(([name]) => name !== 'date' && name !== 'content-length'))

describe('frames dev server', () => {
  test('GET /frame.html: the frame host with exactly the headers of headers.ts', async () => {
    const response = await fetch(`${server.url}/frame.html`)
    expect(response.status).toBe(200)
    const expected = Object.fromEntries(Object.entries(framesSecurityHeaders(FRAMES, APPS)).map(([name, value]) => [name.toLowerCase(), value]))
    expect(headersOf(response)).toEqual(expected)
    expect(await response.text()).toBe(frameHtml(APPS))
  })

  test('HEAD /frame.html: the same headers, no body', async () => {
    const response = await fetch(`${server.url}/frame.html`, { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-security-policy')).toContain('frame-ancestors http://localhost:5180 http://127.0.0.1:5180')
    expect(await response.text()).toBe('')
  })

  test('GET /kit/chart.js: the kit file, readable from an opaque origin, cached an hour', async () => {
    const response = await fetch(`${server.url}/kit/chart.js`)
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(readFileSync(join(root, 'chart.js'))))
  })

  test('a kit stylesheet comes with its fonts inlined, as the desktop serves it', async () => {
    const response = await fetch(`${server.url}/kit/fonts/fraunces.css`)
    expect(response.status).toBe(200)
    const css = await response.text()
    expect(css).toContain('data:font/woff2;base64,')
    expect(css).not.toMatch(/url\(\s*["']?kit:/)
  })

  test('refuses what the kit does not hold, a path that leaves it, writes, and every other path', async () => {
    const statuses = await Promise.all([
      fetch(`${server.url}/kit/no-such-file.css`),
      fetch(`${server.url}/kit/%2e%2e/manifest.json`),
      fetch(`${server.url}/kit/..%2Fpackage.json`),
      fetch(`${server.url}/`),
      fetch(`${server.url}/frame.html/x`),
      fetch(`${server.url}/api/v1/me`),
      fetch(`${server.url}/frame.html`, { method: 'POST', body: 'x' }),
      fetch(`${server.url}/kit/chart.js`, { method: 'PUT', body: 'x' }),
    ].map(request => request.then(response => response.status)))
    expect(statuses).toEqual([404, 404, 404, 404, 404, 404, 405, 405])
  })

  test('a script the kit does not hold is answered as on the desktop: a line in the frame\'s console, never cached', async () => {
    const response = await fetch(`${server.url}/kit/no-such-file.js`)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-nexgile-kit-error')).toBe('not-listed')
    expect(response.headers.get('cache-control')).toBe('no-cache')
    expect(await response.text()).toStartWith('console.error(')
  })

  test('no response sets a cookie', async () => {
    for (const path of ['/frame.html', '/kit/chart.js', '/kit/kit.css', '/nothing']) {
      const response = await fetch(`${server.url}${path}`, { headers: { Cookie: 'session=abc' } })
      expect(response.headers.get('set-cookie')).toBeNull()
    }
  })
})
