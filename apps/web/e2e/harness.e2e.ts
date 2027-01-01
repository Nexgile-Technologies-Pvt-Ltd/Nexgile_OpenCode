/**
 * The web suite's own tests (WEB-11 step 5, `@smoke`): they prove the harness every journey builds
 * on, in Chromium, Firefox and WebKit. The sign-in page loads; a seeded person signs in and
 * `/api/v1/me` answers through the web origin; signing out ends the session; someone new signs in
 * through the provider page; `addMember` puts a person into a fresh organisation; the scripted
 * model answers through the address the runner uses, and in the nightly run a real model does
 * (`@nightly`); the fake model's log and the fake GitHub helpers work; axe scans under a policy
 * without `'unsafe-eval'`; and the two guards fail a test that logs an error or reaches another
 * site (expected failures, `test.fail()`).
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations, failingViolations, formatViolations, scanAccessibility } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { stack } from './support/stack.ts'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'

/**
 * The fake model as this test process reaches it. `baseUrl` is the runner's address for it, which names
 * `host.docker.internal` for runner containers (`NEXGILE_DEV_RUNNERS=provider`): that name is the host as a container
 * sees it and does not resolve on a Linux host, so the harness's own calls use the host's address of the same server.
 */
const fromTests = (baseUrl: string): string => {
  expect(baseUrl).toBe(stack.fakeLlmForRunner)
  return `${stack.fakeLlm}/v1`
}

test.describe('the web suite harness @smoke', () => {
  test('the sign-in page loads with no console error and no serious axe violation', async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  test('a page has the new size as soon as its window has it, also what stands in a box with a fixed place', async ({ page, signInAs }) => {
    await signInAs(page, 'viewer@acme.test')
    await page.goto('/account')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (let i = 0; i < 12; i++) {
      const width = [320, 1536, 390, 1280][i % 4]!
      await page.setViewportSize({ width, height: 800 })
      expect(await page.locator('.shell-bar').evaluate(bar => Math.round(bar.getBoundingClientRect().width)), `resize ${i}`).toBe(width)
    }
  })

  test('the same while the clock of the page stands still: nobody waits for a picture that never comes', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'its next picture is asked of the clock that stands still')
    await page.clock.install()
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.clock.pauseAt(Date.now() + 60_000)
    const left = await page.evaluate(() => document.documentElement.childElementCount)
    const started = Date.now()
    for (const width of [320, 1536, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => document.body.getBoundingClientRect().width)).toBe(width)
    }
    expect(Date.now() - started).toBeLessThan(4_000)
    expect(await page.evaluate(() => document.documentElement.childElementCount), 'nothing is left in the page').toBe(left)
  })

  test('axe reads the colours of the page: a text too pale for its background is found', async ({ page, signInAs }) => {
    await signInAs(page, 'owner@acme.test')
    for (const path of ['/sign-in', '/account']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.evaluate(() => {
        const pale = document.createElement('p')
        pale.id = 'pale'
        pale.style.cssText = 'color: #ccc; background: #fff'
        pale.textContent = 'Too pale to read'
        document.querySelector('main')!.prepend(pale)
      })
      const found = failingViolations(await scanAccessibility(page)).find(v => v.id === 'color-contrast')
      expect(found?.nodes.map(n => n.target.join(' ')), path).toEqual(['#pale'])
    }
  })

  test('a message that fades while axe reads is no finding, and one that stays too pale is', async ({ page }) => {
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // puts axe into the page
    await scanAccessibility(page)
    /** A message in the corner that the first readings of axe see too pale: as beside other tests of the same person, where each falls into the fade of another one. */
    const paleFor = (readings: number) => page.evaluate((readings) => {
      const message = document.createElement('li')
      message.setAttribute('data-sonner-toast', '')
      message.textContent = 'A new member joined'
      message.style.background = '#fff'
      document.querySelector('main')!.append(message)
      const { axe } = window as unknown as { axe: { run(...all: unknown[]): Promise<unknown> } }
      const run = axe.run.bind(axe)
      let read = 0
      axe.run = (...all) => {
        message.style.color = read++ < readings ? '#ccc' : '#111'
        return run(...all)
      }
    }, readings)
    const pale = async () => failingViolations(await scanAccessibility(page)).filter(v => v.id === 'color-contrast').flatMap(v => v.nodes.map(node => node.html))
    await paleFor(3)
    expect(await pale()).toEqual([])
    await paleFor(Infinity)
    expect(await pale()).toEqual([expect.stringContaining('A new member joined')])
  })

  test('axe reads what a person has to scroll to: a text too pale below the first screen, and a button named otherwise than it reads', async ({ page, signInAs }) => {
    // not the owner: a notice from the test of another worker would change what is counted
    await signInAs(page, 'viewer@acme.test')
    await page.goto('/account')
    // All of the page, so that nothing comes in between the two looks at its styles
    await expect(page.locator('[data-work-area-form]')).toBeVisible()
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
    // Both ways in which the frame of a page hides from axe what is below the first screen: what cuts it off, and a fixed place
    const styles = () => page.evaluate(() => {
      const all = [...document.querySelectorAll('html, body, body *')].map(e => getComputedStyle(e))
      return { hidden: all.filter(s => s.overflow === 'hidden').length, fixed: all.filter(s => s.position === 'fixed').length }
    })
    await page.evaluate(() => {
      const below = document.createElement('div')
      below.style.cssText = 'padding-top: 3000px; background: #fff'
      below.innerHTML = '<p id="pale" style="color: #ccc">Too pale to read</p><button id="other" style="color: #000" aria-label="Open the report when needed">Open when needed</button>'
      document.querySelector('main')!.append(below)
    })
    const before = await styles()
    expect(before.hidden).toBeGreaterThan(0)
    expect(before.fixed).toBeGreaterThan(0)
    const found = failingViolations(await scanAccessibility(page))
    const at = (rule: string) => found.find(v => v.id === rule)?.nodes.map(n => n.target.join(' '))
    expect(at('color-contrast')).toEqual(['#pale'])
    expect(at('label-content-name-mismatch')).toEqual(['#other'])
    // the page is left as it was
    expect(await styles()).toEqual(before)
    expect(await page.locator('[data-axe-uncut], [data-axe-unfixed]').count()).toBe(0)
  })

  test('a control that a bar half covers is measured where a person scrolls it to, and one that is too small stays a finding', async ({ page, signInAs }) => {
    await signInAs(page, 'viewer@acme.test')
    await page.goto('/account')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // the list of sessions above has another height than its place holder, and Safari does not keep what one reads in its place
    await expect(page.locator('[data-sessions]')).toBeVisible()
    await page.evaluate(() => {
      const box = (id: string, style = '') => `<label style="display: flex; gap: 8px; min-height: 40px; ${style}"><input type="checkbox" id="${id}" style="width: 16px; height: 16px">${id}</label>`
      const form = document.createElement('div')
      form.style.cssText = 'position: relative; color: #000; background: #fff; padding-bottom: 40px'
      form.innerHTML = `${Array.from({ length: 40 }, (_, i) => box(`choice-${i}`)).join('')}
        <div style="display: flex"><button id="tiny-1" aria-label="One" style="width: 10px; height: 10px; padding: 0"></button><button id="tiny-2" aria-label="Two" style="width: 10px; height: 10px; padding: 0"></button></div>
        <div style="position: sticky; bottom: 0; z-index: 1; background: #fff"><button id="save" style="width: 100%; height: 100px; color: #000; background: #fff">Save</button></div>`
      document.querySelector('main')!.append(form)
    })
    // The bar with the button lies over the lower half of a box
    const covered = await page.evaluate(() => {
      const box = document.querySelector('#choice-20')!
      const save = document.querySelector('#save')!
      box.scrollIntoView({ block: 'end', behavior: 'instant' })
      const frame = [...document.querySelectorAll('main, main *, html, body')].concat(document.querySelector('main')!.parentElement!).find(e => e.contains(box) && e.scrollTop > 0) ?? document.scrollingElement!
      frame.scrollBy({ top: box.getBoundingClientRect().top + 8 - save.getBoundingClientRect().top, behavior: 'instant' })
      return [Math.round(save.getBoundingClientRect().top - box.getBoundingClientRect().top), frame.scrollTop]
    })
    expect(covered[0]).toBeGreaterThan(0)
    expect(covered[0]).toBeLessThan(16)
    const found = failingViolations(await scanAccessibility(page)).find(v => v.id === 'target-size')
    expect(found?.nodes.map(n => n.target.join(' '))).toEqual(['#tiny-1', '#tiny-2'])
    // the page is left where it was
    expect(await page.evaluate(() => Math.round(document.querySelector('#save')!.getBoundingClientRect().top - document.querySelector('#choice-20')!.getBoundingClientRect().top))).toBe(covered[0])
  })

  test('a seeded person signs in, and /api/v1/me answers through the web origin', async ({ page, signInAs }) => {
    const signedIn = await signInAs(page, 'owner@acme.test')
    const response = await page.request.get('/api/v1/me')
    expect(response.status()).toBe(200)
    expect(new URL(response.url()).origin).toBe(new URL(stack.web).origin)
    const me = (await response.json()) as { user: { id: string; email: string }; memberships: Array<{ slug: string; role: string }> }
    expect(me.user).toMatchObject({ id: signedIn.id, email: 'owner@acme.test' })
    expect(me.memberships).toContainEqual(expect.objectContaining({ slug: 'acme-dev', role: 'owner' }))
    // The session cookie is the web origin's, HttpOnly
    const session = (await page.context().cookies(stack.web)).find(c => c.name === 'nexgile_session')
    expect(session).toMatchObject({ httpOnly: true, domain: new URL(stack.web).hostname })
  })

  test('signing out ends the session: /api/v1/me answers 401', async ({ page, signInAs }) => {
    // A session of its own: signing out the run's cached one would sign out every later test
    await signInAs(page, 'member@acme.test', '/', { fresh: true })
    const me = (await (await page.request.get('/api/v1/me')).json()) as { csrfToken: string }
    // As the browser sends it: the web origin, and the CSRF token of /api/v1/me
    const origin = new URL(stack.web).origin
    const noToken = await page.request.post('/api/v1/auth/sign-out', { headers: { origin }, failOnStatusCode: false })
    expect(noToken.status(), 'sign-out without the CSRF token is refused').toBe(403)
    const otherSite = await page.request.post('/api/v1/auth/sign-out', { headers: { origin: 'https://example.com', 'x-csrf-token': me.csrfToken }, failOnStatusCode: false })
    expect(otherSite.status(), 'sign-out from another site is refused').toBe(403)
    expect((await page.request.get('/api/v1/me')).status(), 'the refused attempts left the session').toBe(200)
    const out = await page.request.post('/api/v1/auth/sign-out', { headers: { origin, 'x-csrf-token': me.csrfToken } })
    expect(out.status()).toBe(200)
    expect((await page.request.get('/api/v1/me', { failOnStatusCode: false })).status()).toBe(401)
  })

  test('someone who is not seeded signs in through the provider page', async ({ page, signInNew }) => {
    const email = `new-${randomBytes(4).toString('hex')}@example.test`
    // To /account, a page with no organisation in it: `/` asks a new person where they work (first-run.e2e.ts)
    const me = await signInNew(page, email, '/account')
    expect(me.email).toBe(email)
    const body = (await (await page.request.get('/api/v1/me')).json()) as { user: { email: string; displayName: string }; memberships: unknown[] }
    expect(body.user.email).toBe(email)
    expect(body.memberships).toEqual([])
  })

  test('addMember puts editor@acme.test into a fresh organisation as editor', async ({ page, org, addMember }) => {
    expect(org.name).toMatch(/^E2E \d+ [0-9a-f]{8}$/)
    const userId = await addMember(org, 'editor@acme.test', 'editor')
    const { items } = await platformClient(page.request).call('orgs.members.list', { params: { orgId: org.id } })
    expect(items).toContainEqual(expect.objectContaining({ userId, role: 'editor' }))
    expect(items).toContainEqual(expect.objectContaining({ userId: org.owner.userId, role: 'owner' }))
    expect(items).toHaveLength(2)
  })

  test('the scripted model answers a request sent to the runner\'s fake model address with its model id', async ({ scriptedModel, fakeModel }) => {
    const scripted = await scriptedModel(body => ({ content: `scripted reply to: ${lastUserText(body)}` }))
    expect(scripted.baseUrl).toBe(stack.fakeLlmForRunner)
    expect(scripted.model).toMatch(/^scripted-[0-9a-f]{8}$/)
    // An ordinary "OpenAI compatible" call to the stack's fake model, as a runner makes it
    const models = (await (await fetch(`${fromTests(scripted.baseUrl)}/models`)).json()) as { data: Array<{ id: string }> }
    expect(models.data.map(m => m.id)).toContain(scripted.model)
    const response = await fetch(`${fromTests(scripted.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer any-key' },
      body: JSON.stringify({ model: scripted.model, stream: true, messages: [{ role: 'user', content: 'ping from the harness' }] }),
    })
    expect(response.status).toBe(200)
    const text = (await response.text()).split('\n').filter(l => l.startsWith('data: ') && !l.includes('[DONE]')).map(l => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('')
    expect(text).toBe('scripted reply to: ping from the harness')
    expect(scripted.requests.filter(r => r.method === 'POST')).toHaveLength(1)
    // The stack's log has the request, forwarded to this test's model, with the key redacted
    const logged = await fakeModel.requests()
    const entry = logged.find(r => r.upstream === scripted.model)
    expect(entry).toBeDefined()
    expect(entry!.headers.authorization).toBe('<redacted>')
  })

  test('a real model answers through the runner\'s fake model address, its key never logged @nightly', async ({ realModel, fakeModel }) => {
    expect(realModel.baseUrl).toBe(stack.fakeLlmForRunner)
    const response = await fetch(`${fromTests(realModel.baseUrl)}/chat/completions`, {
      method: 'POST',
      // What a runner sends: any key, the stack's fake model address, the scripted id
      headers: { 'content-type': 'application/json', authorization: 'Bearer not-the-real-key' },
      body: JSON.stringify({ model: realModel.model, stream: true, max_tokens: 20, messages: [{ role: 'user', content: 'Reply with the single word pong, in lowercase, and nothing else.' }] }),
    })
    expect(response.status).toBe(200)
    const chunks = (await response.text()).split('\n').filter(l => l.startsWith('data: ') && !l.includes('[DONE]'))
    // Streamed: more than one chunk, as the provider sent them
    expect(chunks.length).toBeGreaterThan(1)
    const text = chunks.map(l => JSON.parse(l.slice(6)).choices?.[0]?.delta?.content ?? '').join('')
    console.log(`[web-11] ${realModel.provider} (${realModel.upstreamModel}) through ${realModel.model}: ${JSON.stringify(text.slice(0, 80))} in ${realModel.proxy.responses[0]?.ms} ms`)
    expect(text.toLowerCase()).toContain('pong')
    expect(realModel.proxy.responses).toEqual([expect.objectContaining({ status: 200, finish: 'stop' })])
    const logged = (await fakeModel.requests()).filter(r => r.upstream === realModel.model)
    expect(logged).toHaveLength(1)
    expect(logged[0]!.headers.authorization).toBe('<redacted>')
    expect(JSON.stringify(logged)).not.toContain(process.env.NEXGILE_E2E_MODEL_API_KEY!)
  })

  test('the fake model\'s log holds this test\'s requests only', async ({ fakeModel }) => {
    expect(await fakeModel.requests()).toEqual([])
    const marker = `harness ${randomBytes(4).toString('hex')}`
    const r = await fetch(`${fromTests(fakeModel.baseUrl)}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: fakeModel.model, messages: [{ role: 'user', content: marker }] }),
    })
    expect(((await r.json()) as { choices: Array<{ message: { content: string } }> }).choices[0]!.message.content).toContain('fake model')
    const mine = (await fakeModel.requests()).filter(e => JSON.stringify(e.body).includes(marker))
    expect(mine).toHaveLength(1)
  })

  test('the fake GitHub helpers list branches and pull requests and deliver a webhook', async ({ fakeGithub }) => {
    expect(await fakeGithub.branches('acme-dev/hello-world')).toContain('main')
    expect(Array.isArray(await fakeGithub.pullRequests('acme-dev/hello-world'))).toBe(true)
    const delivery = await fakeGithub.sendWebhook('ping', undefined, { repo: 'acme-dev/hello-world' })
    expect(delivery.event).toBe('ping')
    expect(delivery.status).toBeGreaterThanOrEqual(200)
  })

  test('the fake GitHub opens and merges a pull request through SPC-12\'s routes', async ({ fakeGithub }) => {
    const head = `harness-${Date.now().toString(36)}`
    const number = await fakeGithub.openPullRequest('acme-dev/hello-world', { title: 'Harness pull request', head })
    await fakeGithub.mergePullRequest('acme-dev/hello-world', number)
    const pr = (await fakeGithub.pullRequests('acme-dev/hello-world')).find(p => p.number === number)
    expect(pr?.state).toBe('closed')
    expect(pr?.head.ref).toBe(head)
  })

  test('axe runs under a policy without \'unsafe-eval\', with no bypassCSP', async ({ page, consoleGuard, cspGuard }) => {
    // The development server's policy allows 'unsafe-eval' (React Refresh, WEB-10): this replaces it
    // on the sign-in page's response with one without, as a build has, so the page's own code may not
    // eval, and axe still runs.
    // Chromium treats a document answered through page.route as being on an unknown network and
    // refuses its connection to the development server's hot-reload WebSocket (Local Network
    // Access): that is this test's routing, not the app.
    consoleGuard.allow('ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS')
    consoleGuard.allow('[vite] failed to connect to websocket')
    const policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws:"
    await page.route(`${stack.web}/sign-in`, async route => {
      const response = await route.fetch()
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } })
    })
    const violations: string[] = []
    page.on('console', m => { if (/unsafe-eval|Content Security Policy|EvalError|call to eval/i.test(m.text())) violations.push(m.text()) })
    await page.goto('/sign-in')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    // The page's own code (a timer callback, outside Playwright's evaluate) tries eval
    await page.evaluate(() => {
      setTimeout(() => {
        try {
          ;(window as unknown as { __evalResult: string }).__evalResult = `ran: ${String((0, eval)('1 + 1'))}`
        } catch (error) {
          ;(window as unknown as { __evalResult: string }).__evalResult = (error as Error).name
        }
      }, 0)
    })
    await expect.poll(() => page.evaluate(() => (window as unknown as { __evalResult?: string }).__evalResult)).toBe('EvalError')
    consoleGuard.allow(/unsafe-eval|Content Security Policy|call to eval/i)
    // The refused eval is this test's own
    cspGuard.allow(/^script-src\S* eval$/)
    const found = await scanAccessibility(page)
    expect(failingViolations(found), formatViolations(failingViolations(found))).toEqual([])
    expect(await page.evaluate(() => typeof (window as { axe?: unknown }).axe)).toBe('object')
  })

  test('requestGuard fails a test whose page requests another site', async ({ page, requestGuard }) => {
    test.fail(true, 'expected: the request guard names https://example.com when the test ends')
    await page.route('https://example.com/**', route => route.abort())
    await page.goto('/sign-in')
    // An image: the app's policy lets images come from any https: address, and refuses a fetch to one
    await page.evaluate(() => { new Image().src = 'https://example.com/ping.png' })
    await expect.poll(() => requestGuard.refused()).toEqual(['https://example.com/ping.png'])
  })

  test('cspGuard names a violation of the app\'s policy and fails the test unless allowed', async ({ page, cspGuard, consoleGuard }) => {
    consoleGuard.allow(/Content.Security.Policy|Refused to (load|frame)|example\.com/)
    await page.goto('/sign-in')
    await frameAnotherSite(page, 'https://example.com/framed')
    await expect.poll(() => cspGuard.problems().map(v => `${v.directive} ${new URL(v.blocked).origin}`)).toEqual(['frame-src https://example.com'])
    expect(() => cspGuard.check()).toThrow(/broke its own Content-Security-Policy once[\s\S]*frame-src blocked https:\/\/example\.com/)
    // Allowed now, so the test ends without the guard's failure
    cspGuard.allow(/^frame-src https:\/\/example\.com/)
    expect(cspGuard.problems()).toEqual([])
  })

  test('consoleGuard fails a test whose page logs an error', async ({ page, consoleGuard }) => {
    test.fail(true, 'expected: the console guard names the error when the test ends')
    await page.goto('/sign-in')
    await page.evaluate(() => console.error('a deliberate error for the console guard'))
    await expect.poll(() => consoleGuard.problems().map(p => p.text)).toEqual(['a deliberate error for the console guard'])
  })

  test('the guards let through what a test allows', async ({ page, requestGuard, consoleGuard, cspGuard }) => {
    requestGuard.allow('https://example.com')
    consoleGuard.allow('an expected error')
    cspGuard.allow(/^frame-src https:\/\/example\.com/)
    // The aborted request: Chromium logs "Failed to load resource: net::ERR_FAILED" about it, Firefox
    // a CORS error naming it, WebKit nothing. The refused frame: each browser's policy message names
    // frame-src (Chromium names only the frame's origin)
    consoleGuard.allow('https://example.com/allowed')
    consoleGuard.allow(/frame-src/)
    await page.route('https://example.com/**', route => route.abort())
    await page.goto('/sign-in')
    await page.evaluate(() => {
      console.error('an expected error, allowed by the test')
      new Image().src = 'https://example.com/allowed'
    })
    await frameAnotherSite(page, 'https://example.com/allowed-frame')
    await expect.poll(() => cspGuard.seen.length).toBe(1)
    await expect.poll(() => requestGuard.requests.some(r => r.endsWith('https://example.com/allowed'))).toBe(true)
    expect(requestGuard.refused()).toEqual([])
    expect(consoleGuard.problems()).toEqual([])
  })

})

/**
 * Puts a frame of another site in the page: frame-src has only the frames site, so the browser refuses
 * it before any request (a violation). An element, not a call made by the test's script: WebKit runs
 * `page.evaluate` outside the page's policy, so a `fetch` from there is sent and never reported.
 */
async function frameAnotherSite(page: Page, url: string): Promise<void> {
  await page.evaluate(src => {
    const frame = document.createElement('iframe')
    frame.src = src
    document.body.append(frame)
  }, url)
}
