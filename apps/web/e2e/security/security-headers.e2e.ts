/**
 * The app's headers as the server sends them (WEB-10 steps 2 to 5), in the three browsers: every
 * answer has `nosniff`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy:
 * same-origin`; documents also have the policy, `X-Frame-Options: DENY`, the opener policy, the
 * Permissions-Policy and `no-cache`; hashed files are immutable; the app's own answers never set a
 * cookie. Against the built app (`cloud:dev --web=dist`, CI's security job) the policy is the
 * production one: a `sha256-` hash for each script in the document, no `'unsafe-inline'` or `'unsafe-eval'` for scripts. The
 * fonts are the app's own, loaded from `/assets/` (no request to a font host; WEB-11's
 * `requestGuard` fails the test on any other host).
 */
import { createHash } from 'node:crypto'
import { createSocket } from 'node:dgram'
import type { APIResponse } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'

const origin = new URL(stack.web).origin
const https = new URL(stack.web).protocol === 'https:'

const COMMON = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
}

/** The directives of a policy, by name. */
function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [name, ...sources] = part.split(/\s+/)
    return [name!, sources] as [string, string[]]
  }))
}

const isProductionPolicy = (policy: string) => !(directives(policy).get('script-src') ?? []).includes("'unsafe-eval'")

function expectDocumentHeaders(response: APIResponse, what: string): void {
  const headers = response.headers()
  expect(headers, what).toMatchObject(COMMON)
  expect(headers['x-frame-options'], what).toBe('DENY')
  expect(headers['cross-origin-opener-policy'], what).toBe('same-origin-allow-popups')
  expect(headers['permissions-policy'], what).toContain('camera=()')
  expect(headers['cache-control'], what).toBe('no-cache')
  expect(headers['set-cookie'], what).toBeUndefined()
  const policy = directives(headers['content-security-policy'] ?? '')
  expect(policy.get('frame-ancestors'), what).toEqual(["'none'"])
  expect(policy.get('object-src'), what).toEqual(["'none'"])
  expect(policy.get('base-uri'), what).toEqual(["'none'"])
  // the app itself: its page of the speech model. The previews: the editor of a workspace, only where the build knows their address.
  const [frames, own, ...previews] = policy.get('frame-src') ?? []
  expect([frames, own], what).toEqual([new URL(stack.frames).origin, "'self'"])
  expect(previews.length, what).toBeLessThanOrEqual(1)
  for (const names of previews) expect(names, what).toMatch(https ? /^https:\/\/\*\.[^*]+$/ : /^https?:\/\/\*\.previews\.[^*]+$/)
}

test.describe('the app\'s headers @security', () => {
  test('documents, a hashed file and the API through the app: the header set of each', async ({ request }) => {
    const index = await request.get('/', { maxRedirects: 0 })
    expectDocumentHeaders(index, '/')
    const policyText = index.headers()['content-security-policy']!
    const production = isProductionPolicy(policyText)
    test.info().annotations.push({ type: 'policy', description: production ? 'production (built app)' : 'development server' })

    // A shell route and a page of the app fall back to the same document
    for (const path of ['/sign-in', '/o/acme-dev/agents', '/account']) expectDocumentHeaders(await request.get(path, { maxRedirects: 0 }), path)

    const html = await index.text()
    const script = /<script[^>]+src="(\/[^"]+)"/.exec(html)?.[1]
    expect(script, 'index.html loads its entry from the app').toBeDefined()
    const file = await request.get(script!)
    expect(file.status()).toBe(200)
    expect(file.headers()).toMatchObject(COMMON)
    expect(file.headers()['set-cookie']).toBeUndefined()

    // An API answer through the app's origin: the platform's own headers, the same three
    const api = await request.get('/api/v1/me', { failOnStatusCode: false })
    expect(api.status()).toBe(401)
    expect(api.headers()).toMatchObject(COMMON)

    if (!production) return
    // The built app: its hashed files are immutable; the policy has the hashes of the scripts that stand in the document, and no other
    expect(script!.startsWith('/assets/')).toBe(true)
    expect(file.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    const scripts = directives(policyText).get('script-src')!
    expect(scripts).not.toContain("'unsafe-inline'")
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, text]) => `'sha256-${createHash('sha256').update(text!).digest('base64')}'`)
    expect(inline.length).toBeGreaterThan(0)
    expect(scripts.filter(source => source.startsWith("'sha256-")).sort()).toEqual(inline.sort())
    expect(scripts.filter(source => !source.startsWith("'sha256-"))).toEqual(["'self'", "'wasm-unsafe-eval'"])
    expect(index.headers()['strict-transport-security'] !== undefined).toBe(https)
  })

  test('the fonts are the app\'s own, from its origin', async ({ page }) => {
    // The browser keeps the first 250 files of a page only; the development server gives more modules than that
    await page.addInitScript(() => performance.setResourceTimingBufferSize(10_000))
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const faces = await page.evaluate(async () => {
      await Promise.all([document.fonts.load('16px "Inter"'), document.fonts.load('16px "JetBrains Mono"')])
      await document.fonts.ready
      // document.fonts.check() is true for a font that is not defined at all: read the faces instead
      const loaded = [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replace(/["']/g, ''))
      const files = performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /\.(woff2?|ttf|otf)(\?|$)/.test(name))
      return { loaded: [...new Set(loaded)].sort(), files }
    })
    expect(faces.loaded).toEqual(expect.arrayContaining(['Inter', 'JetBrains Mono']))
    expect(faces.files.length).toBeGreaterThan(0)
    for (const file of faces.files) expect(new URL(file).origin, file).toBe(origin)
    const production = isProductionPolicy((await page.request.get('/')).headers()['content-security-policy'] ?? '')
    if (production) for (const file of faces.files) expect(new URL(file).pathname, file).toMatch(/^\/assets\//)
  })

  test('a page in a frame cannot send anything out in the first packet of a call between browsers, which no content policy stops', async ({ page, browserName }) => {
    const packets = createSocket('udp4')
    let arrived = 0
    packets.on('message', () => { arrived++ })
    await new Promise<void>(done => packets.bind(0, '127.0.0.1', done))
    try {
      const call = `const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${packets.address().port}' }] }); call.createDataChannel('x'); call.createOffer().then(offer => call.setLocalDescription(offer)).then(() => tell('begun'))`
      const script = (tell: string) => `<script>const tell = ${tell}; try { ${call} } catch (error) { tell(error.name) }</script>`
      const send = async (html: string) => page.evaluate(({ html, frames }) => new Promise<string>(done => {
        const id = crypto.randomUUID().replaceAll('-', '')
        const frame = document.createElement('iframe')
        frame.setAttribute('sandbox', 'allow-scripts')
        frame.src = `${frames}/frame.html#id=${id}&app=${encodeURIComponent(location.origin)}`
        addEventListener('message', function on({ source, data }) {
          if (source !== frame.contentWindow) return
          if (data.op === 'ready') (source as Window).postMessage({ type: data.type, op: 'render', id, html, scripts: true }, '*')
          if (!data.call) return
          removeEventListener('message', on)
          done(data.call)
        })
        document.body.append(frame)
      }), { html, frames: new URL(stack.frames).origin })
      await page.goto('/sign-in')
      // the page itself has no way to begin one
      expect(await send(script("call => parent.postMessage({ call }, '*')"))).toBe('TypeError')
      // Chrome and Edge let nothing of it out, also where a frame in the page has its own
      if (browserName === 'chromium') {
        const inner = JSON.stringify(script("call => parent.postMessage({ call }, '*')")).replaceAll('</', '<\\/')
        expect(await send(`<script>addEventListener('message', ({ data }) => parent.postMessage(data, '*')); const frame = document.createElement('iframe'); frame.srcdoc = ${inner}; document.documentElement.append(frame)</script>`)).toBe('begun')
      }
      // without the rule it is there in well under a second
      await holds(() => arrived, 0, 2_000, 'the packets that arrived')
    } finally {
      packets.close()
    }
  })
})
