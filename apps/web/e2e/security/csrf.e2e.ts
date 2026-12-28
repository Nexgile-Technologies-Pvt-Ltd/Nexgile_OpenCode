/**
 * The server's checks, seen from a browser (WEB-10 step 9): a page on another origin of the same
 * site (`attacker-server.ts`, `http://localhost:<port>` beside the app on `http://localhost:5180`)
 * tries five things with the person's session cookie, which the browser sends because the two are
 * the same site. Only the platform's Origin and CSRF checks and the app's own headers stop them:
 *
 * (a) a form `POST` to `/api/v1/orgs`: 403 `csrf_invalid`, no organisation made (the platform checks
 *     Origin before the content type, so the form's `text/plain` body is refused as cross-site);
 * (b) `fetch(…, { method: 'POST', credentials: 'include', mode: 'no-cors' })`: the same;
 * (c) a WebSocket to a workspace's runner gateway: closed before it opens (the gateway's Origin check,
 *     also asked directly with the attacker's Origin and the cookie: 403 "This origin may not connect.");
 * (d) reading `/api/v1/me` with the cookie: the browser keeps the answer from the page (the platform
 *     sends CORS headers only to the origins it allows);
 * (e) the app in a frame: `frame-ancestors 'none'` and `X-Frame-Options: DENY` leave it empty: the
 *     frame's document never loads the app's script or anything else.
 *
 * In all three browsers, against the development server or the built app (`--web=dist`).
 */
import { request as httpRequest } from 'node:http'
import type { Page } from '@playwright/test'
import { expect, test, type TestOrg } from '../support/fixtures.ts'
import { holds } from '../support/waits.ts'
import { stack } from '../support/stack.ts'
import { startAttackerServer, type AttackerServer } from './attacker-server.ts'

/** What the browsers log about the refused requests, all expected here. */
const REFUSALS = /Access-Control-Allow-Origin|CORS|Cross-Origin-Resource-Policy|Cross-Origin Request Blocked|WebSocket|can.t establish a connection|frame-ancestors|X-Frame-Options|Refused to (display|frame|load)|Failed to load resource|NetworkError|Load failed|access control checks|denied by/i

const ORIGIN_REFUSED = 'This origin may not connect.'

/** The person's organisations, without those that the tests make: other tests of the same person can run at the same time. */
const memberships = async (page: Page) =>
  ((await (await page.request.get(`${stack.web}/api/v1/me`)).json()) as { memberships: Array<{ slug: string }> }).memberships.map(m => m.slug).filter(slug => !/^e2e-\d+-[0-9a-f]{8}$/.test(slug)).sort()

/**
 * How the gateway answers a WebSocket upgrade from `origin` with the person's cookie: status and error
 * message. Asked of platform-api itself: the app's server (`serve-dist.ts`) turns every refused upstream
 * handshake into its own 403, so the reason is only readable there.
 */
function upgradeAnswer(path: string, origin: string, cookie: string): Promise<{ status: number; message: string }> {
  const url = new URL(path, stack.api)
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: url.hostname,
      port: url.port,
      path: url.pathname,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': Buffer.from('web10-attacker-key').toString('base64'),
        Origin: origin,
        Cookie: cookie,
      },
    })
    req.on('response', response => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', chunk => (body += chunk))
      response.on('end', () => {
        let message = ''
        try {
          message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? ''
        } catch {
          message = body
        }
        resolve({ status: response.statusCode ?? 0, message })
      })
    })
    req.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve({ status: response.statusCode ?? 101, message: '' })
    })
    req.on('error', reject)
    req.setTimeout(10_000, () => req.destroy(new Error('no answer to the upgrade')))
    req.end()
  })
}

test.describe('another origin of the same site @security', () => {
  let attacker: AttackerServer
  let org: TestOrg

  test.beforeEach(async ({ org: made, requestGuard, consoleGuard }) => {
    org = made
    attacker = await startAttackerServer({ port: 0, target: stack.web, orgId: org.id })
    requestGuard.allow(attacker.url)
    consoleGuard.allow(REFUSALS)
  })

  test.afterEach(async () => {
    await attacker?.close()
  })

  test('(a) a form POST and (b) a no-cors fetch with the cookie: 403 csrf_invalid, no organisation made', async ({ page }) => {
    const before = await memberships(page)
    await page.goto(`${attacker.url}/`)

    const isOrgsPost = (r: { url(): string; request(): { method(): string } }) => new URL(r.url()).pathname === '/api/v1/orgs' && r.request().method() === 'POST'
    const formAnswer = page.waitForResponse(isOrgsPost)
    await page.locator('#a').click()
    const form = await formAnswer
    expect(form.status()).toBe(403)
    // Sent from the attacker's origin (the browser names it) with a body a form can send
    expect(await form.request().headerValue('origin')).toBe(attacker.url)
    const formType = (await form.request().headerValue('content-type')) ?? ''
    expect(formType).toMatch(/^text\/plain/)

    // The no-cors fetch leaves the page with the cookie; the answer (403) is then held back by the
    // platform's `Cross-Origin-Resource-Policy: same-origin`, so Chromium and WebKit report it failed
    // (and Chromium then shows the driver only the headers it planned, without Origin)
    const fetchSent = page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/orgs' && r.method() === 'POST')
    await page.locator('#b').click()
    const fetchRequest = await fetchSent
    await expect(page.locator('#b-result')).toContainText('sent')
    const fetched = await fetchRequest.response()
    if (fetched) {
      expect(fetched.status()).toBe(403)
      expect(await fetchRequest.headerValue('origin')).toBe(attacker.url)
    }

    // The browsers keep no body for the driver (the frame may not show an API answer, and a no-cors
    // answer is opaque): the same request with the person's cookie names the reason
    const replay = await page.request.post(`${stack.web}/api/v1/orgs`, {
      headers: { Origin: attacker.url, 'Content-Type': formType },
      data: form.request().postData() ?? '',
      failOnStatusCode: false,
    })
    expect(replay.status()).toBe(403)
    expect(((await replay.json()) as { error: { code: string } }).error.code).toBe('csrf_invalid')

    expect(await memberships(page)).toEqual(before)
    expect(before).not.toContain('attacker-org')
  })

  test('(c) a WebSocket to the workspace gateway closes before it opens; the gateway refuses the origin', async ({ page, context }) => {
    await page.goto(`${attacker.url}/`)
    await page.locator('#c').click()
    await expect(page.locator('#c-result')).toHaveText(/^refused \(closed before open/)

    // The same upgrade sent to the platform directly: the attacker's Origin is refused before anything
    // else; the app's own Origin gets past that check (the made-up workspace is then refused for another reason)
    const cookie = (await context.cookies(stack.web)).map(c => `${c.name}=${c.value}`).join('; ')
    expect(cookie).toContain('nexgile_session')
    const path = `/api/v1/orgs/${org.id}/workspaces/00000000-0000-4000-8000-00000000dead/rpc`
    expect(await upgradeAnswer(path, attacker.url, cookie)).toEqual({ status: 403, message: ORIGIN_REFUSED })
    const own = await upgradeAnswer(path, new URL(stack.web).origin, cookie)
    expect(own.status).toBeGreaterThanOrEqual(400)
    expect(own.message).not.toBe(ORIGIN_REFUSED)
  })

  test('(d) reading /api/v1/me with the cookie: the browser keeps the answer from the page', async ({ page }) => {
    await page.goto(`${attacker.url}/`)
    // The request leaves the page (Chromium and WebKit then report it failed, not answered)
    const sent = page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/me')
    await page.locator('#d').click()
    await sent
    await expect(page.locator('#d-result')).toHaveText('refused (the browser kept the answer from this page)')
    // Why: the platform answers the person's session from that Origin, but with no CORS header for it
    const direct = await page.request.get(`${stack.web}/api/v1/me`, { headers: { Origin: attacker.url } })
    expect(direct.status()).toBe(200)
    expect(Object.keys(direct.headers()).filter(name => name.startsWith('access-control-'))).toEqual([])
  })

  test('(e) the app in a frame of another origin stays empty', async ({ page, browserName }) => {
    await page.goto(`${attacker.url}/`)
    // Every request from the app's origin after the frame's own document: its script, styles, fonts, API calls
    const appOrigin = new URL(stack.web).origin
    const loadedInFrame: string[] = []
    page.on('request', r => {
      if (new URL(r.url()).origin === appOrigin && !r.isNavigationRequest()) loadedInFrame.push(r.url())
    })
    const document = page.waitForRequest(r => r.isNavigationRequest() && new URL(r.url()).origin === appOrigin)
    await page.locator('#e').click()
    await expect(page.locator('#app-frame')).toBeAttached()
    await document
    // The browser fetched the document and refused to show it: nothing in it ever ran or loaded
    await holds(() => loadedInFrame.length, 0, 3_000, 'requests from the app inside the frame')
    // Whatever Chromium and WebKit show instead (an error page, a blank document), never the app.
    // (Playwright's Firefox driver cannot enter the frame of a refused document: the requests above are its proof.)
    if (browserName !== 'firefox') {
      expect(await page.frameLocator('#app-frame').locator('#root').count()).toBe(0)
      expect(await page.frameLocator('#app-frame').getByRole('heading').count()).toBe(0)
    }
  })
})
