/**
 * WEB-12 step 5: page titles, the route announcer and the skip link, in headless Chromium with the shell bundled as
 * crash-fallback.browser.test.ts does (fixtures/titles-entry.tsx). A route change sets `document.title` to
 * `<page> · <organisation> · Nexgile Code`, reads it in the polite live region (not the page load's first title), and
 * moves focus to the new page's heading; a page's own title wins over its route's; the first Tab reaches "Skip to main
 * content", whose Enter moves focus into `main`. Without a browser: `ROUTE_TITLE_KEYS` covers every route with a
 * distinct title from `web.titles.*`.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the browser tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { SHELL_ROUTES } from '../routes'
import { ROUTE_TITLE_KEYS, shellTitle } from '../titles'

const FIXTURE = join(import.meta.dir, 'fixtures/titles-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, 'fixtures/build-fixture.ts')
const NO_CHROMIUM = 'Chromium is not installed: run npx playwright install chromium'
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nexgile Code</title></head>'
  + '<body><div id="root" style="height:100vh"></div><script type="module" src="/titles-entry.js"></script></body></html>'
const ACME_ID = '00000000-0000-4000-8000-0000000000a1'
const SIGNED_IN = {
  user: { id: '00000000-0000-4000-8000-000000000001', email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' },
  csrfToken: 'csrf-token-1',
  session: { id: '00000000-0000-4000-8000-00000000000f', createdAt: '2026-11-30T00:00:00.000Z', expiresAt: '2026-12-07T00:00:00.000Z' },
  memberships: [{ orgId: ACME_ID, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' }],
  currentOrgId: ACME_ID,
}
const words = en as Record<string, string>
const PRODUCT = words['web.shell.productName']!

describe('ROUTE_TITLE_KEYS', () => {
  test('names every route of the shell; a route without a key is one whose page sets its own title', () => {
    expect(Object.keys(ROUTE_TITLE_KEYS).sort()).toEqual([...SHELL_ROUTES.map(r => r.name), 'devRunner', 'devRunnerCreation', 'devPieces', 'devMap', 'notFound'].filter((v, i, a) => a.indexOf(v) === i).sort())
    const own = Object.entries(ROUTE_TITLE_KEYS).filter(([, key]) => key === null).map(([name]) => name).sort()
    expect(own).toEqual(['account', 'accountTab', 'connectionTries', 'connectionTry', 'devMap', 'devPieces', 'devRunner', 'devRunnerCreation', 'givenProjects', 'guide', 'hostedRuntimes', 'improveLink', 'legal', 'orgHome', 'orgSettings', 'orgSettingsHome', 'readyProject', 'runLink', 'subprocessorList', 'tryLink', 'workspace', 'workspaceCreation'])
  })

  test('each key is a web.titles.* string, and no two routes share a title', () => {
    const keys = Object.values(ROUTE_TITLE_KEYS).filter((key): key is string => key !== null)
    for (const key of keys) {
      expect(key.startsWith('web.titles.')).toBe(true)
      expect(words[key]).toBeTruthy()
    }
    expect(new Set(keys.map(key => words[key])).size).toBe(keys.length)
  })

  test('the title reads page, organisation, product; without an organisation, page and product', () => {
    expect(shellTitle('All workspaces', PRODUCT, 'Acme Dev')).toBe(`All workspaces · Acme Dev · ${PRODUCT}`)
    expect(shellTitle('Sign in', PRODUCT, null)).toBe(`Sign in · ${PRODUCT}`)
    expect(shellTitle('Sign in', PRODUCT)).toBe(`Sign in · ${PRODUCT}`)
  })

  test('names in Arabic or Hebrew beside each other keep their order: each is held, and one that is held already stays as it is', () => {
    expect(shellTitle('سلة محفوظة · متجر', PRODUCT, 'شركة')).toBe(`\u2068سلة محفوظة\u2069 · \u2068متجر\u2069 · \u2068شركة\u2069 · ${PRODUCT}`)
    expect(shellTitle('\u2068סל\u2069 · Shop', PRODUCT)).toBe(`\u2068סל\u2069 · Shop · ${PRODUCT}`)
  })
})

async function closeBrowser(browser: Browser, ms = 15_000): Promise<void> {
  await Promise.race([browser.close().catch(() => {}), Bun.sleep(ms)])
}

async function chromiumProblem(): Promise<string | null> {
  if (process.platform === 'win32' && typeof Bun !== 'undefined') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    const probe = await chromium.launch()
    await closeBrowser(probe)
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[titles-and-announcer.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

describe.skipIf(launchProblem !== null)('titles, the announcer and the skip link in a browser', () => {
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null
  let origin = ''
  let browser: Browser | null = null

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-shell-titles-'))
    const child = Bun.spawn([process.execPath, 'run', BUILD_FIXTURE, FIXTURE, outDir], { stdout: 'pipe', stderr: 'pipe' })
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()])
    if (code !== 0) throw new Error(`Bun.build failed:\n${stderr}`)
    const root = resolve(outDir)
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const { pathname } = new URL(request.url)
        if (pathname.endsWith('.js')) {
          const path = resolve(root, `.${decodeURIComponent(pathname)}`)
          if (!path.startsWith(root + sep)) return new Response('Forbidden', { status: 403 })
          const file = Bun.file(path)
          return (await file.exists()) ? new Response(file, { headers: { 'content-type': 'text/javascript' } }) : new Response('Not found', { status: 404 })
        }
        if (pathname === '/api/v1/me') return Response.json(SIGNED_IN)
        if (pathname === '/api/v1/legal/required') return Response.json({ required: [], updated: [], csrfToken: SIGNED_IN.csrfToken })
        if (pathname.startsWith('/api/')) return Response.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404 })
        return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    })
    origin = `http://127.0.0.1:${server.port}`
    const { chromium } = await import('@playwright/test')
    browser = await chromium.launch()
  }, 120_000)

  afterAll(async () => {
    if (browser) await closeBrowser(browser)
    server?.stop(true)
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  }, 30_000)

  test('a page that was left open goes on with the time when somebody comes back to it, and keeps the focus', async () => {
    const page = await browser!.newPage()
    try {
      await page.goto(`${origin}/o/acme-dev/settings/members`)
      const ago = page.locator('[data-opened-ago]')
      await ago.waitFor({ timeout: 30_000 })
      expect(await ago.textContent()).toBe('now')
      await page.getByRole('button', { name: 'Continue' }).focus()
      await page.evaluate(() => {
        const { now } = Date, { get } = Headers.prototype, ahead = 26 * 3_600_000
        Date.now = () => now() + ahead
        // the next day for the server too: each of its answers names its time
        Headers.prototype.get = function (name) {
          const value = get.call(this, name)
          return value && name.toLowerCase() === 'date' ? new Date(Date.parse(value) + ahead).toUTCString() : value
        }
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForFunction(() => document.querySelector('[data-opened-ago]')?.textContent === 'yesterday')
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Continue')
    } finally {
      await page.close()
    }
  }, 60_000)

  const go = (page: Page, path: string) => page.evaluate((to) => {
    history.pushState(null, '', to)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
  const announced = (page: Page) => page.locator('[data-route-announcer]').textContent()
  const focusedHeading = (page: Page) => page.evaluate(() => (document.activeElement?.tagName === 'H1' ? document.activeElement.textContent : null))

  test('a route change sets the title, reads it in the live region and focuses the new heading; the first title is not read', async () => {
    const page = await browser!.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    try {
      await page.goto(`${origin}/o/acme-dev/agents`)
      await page.getByRole('heading', { name: 'All workspaces' }).waitFor({ timeout: 30_000 })
      await page.waitForFunction(title => document.title === title, `All workspaces · Acme Dev · ${PRODUCT}`)
      expect(await announced(page)).toBe('')
      expect(await page.locator('[data-route-announcer]').getAttribute('aria-live')).toBe('polite')
      expect(await focusedHeading(page)).toBe('All workspaces')

      await go(page, '/o/acme-dev/agents/new')
      await page.getByRole('heading', { name: 'New workspace' }).waitFor({ timeout: 30_000 })
      const newWorkspace = `${words['web.titles.newWorkspace']} · Acme Dev · ${PRODUCT}`
      await page.waitForFunction(title => document.title === title, newWorkspace)
      expect(await announced(page)).toBe(newWorkspace)
      expect(await focusedHeading(page)).toBe('New workspace')

      // The page's own title wins over its route's
      await go(page, '/o/acme-dev/settings/members')
      const members = `Members · Settings · Acme Dev · ${PRODUCT}`
      await page.waitForFunction(title => document.title === title, members)
      expect(await announced(page)).toBe(members)

      // Outside an organisation: no organisation in the title
      await go(page, '/no-such-page')
      const notFound = `${words['web.titles.notFound']} · ${PRODUCT}`
      await page.waitForFunction(title => document.title === title, notFound)
      expect(await announced(page)).toBe(notFound)
      expect(await focusedHeading(page)).toBe(words['web.shell.notFound.title'])
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 90_000)

  test('a workspace names the tab and is read; back on the page before it, the title is that page\'s again', async () => {
    const page = await browser!.newPage()
    try {
      const agents = `All workspaces · Acme Dev · ${PRODUCT}`
      const workspace = '/o/acme-dev/agents/w/00000000-0000-4000-8000-0000000000b1'
      await page.goto(`${origin}/o/acme-dev/agents`)
      await page.waitForFunction(title => document.title === title, agents)

      await go(page, workspace)
      await page.waitForFunction(() => document.title === 'Registry core · Acme Dev')
      expect(await announced(page)).toBe('Registry core · Acme Dev')
      await go(page, '/o/acme-dev/agents')
      await page.waitForFunction(title => document.title === title, agents)
      expect(await announced(page)).toBe(agents)

      // A page that writes the tab's title itself, as a creation does
      await go(page, `${workspace}?creation=1`)
      await page.waitForFunction(() => document.title === 'A picture')
      await go(page, '/o/acme-dev/agents')
      await page.waitForFunction(title => document.title === title, agents)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('an organisation that gives no answer, and one that is suspended, do not keep the title of the page before', async () => {
    const page = await browser!.newPage()
    let isDown = true
    const other = { orgId: '00000000-0000-4000-8000-0000000000a2', slug: 'globex-dev', name: 'Globex Dev', role: 'owner' }
    const suspended = { orgId: '00000000-0000-4000-8000-0000000000a3', slug: 'initech-dev', name: 'Initech Dev', role: 'owner', suspended: true }
    let currentOrgId = ACME_ID
    try {
      await page.route('**/api/v1/me', route => route.fulfill({ json: { ...SIGNED_IN, memberships: [...SIGNED_IN.memberships, other, suspended], currentOrgId } }))
      await page.route('**/api/v1/me/current-org', async route => {
        if (isDown) return route.abort()
        currentOrgId = route.request().postDataJSON().orgId
        return route.fulfill({ json: { currentOrgId } })
      })
      await page.goto(`${origin}/o/acme-dev/settings/members`)
      await page.waitForFunction(title => document.title === title, `Members · Settings · Acme Dev · ${PRODUCT}`)

      await go(page, '/o/globex-dev/settings/members')
      await page.waitForFunction(title => document.title === title, `${words['web.titles.noAnswer']} · ${PRODUCT}`)
      isDown = false
      await page.getByRole('button', { name: words['web.shell.retry']! }).click()
      await page.waitForFunction(title => document.title === title, `Members · Settings · Globex Dev · ${PRODUCT}`)

      await go(page, '/o/initech-dev/settings/members')
      await page.waitForFunction(title => document.title === title, `Initech Dev is suspended · ${PRODUCT}`)
      expect(await announced(page)).toBe(`Initech Dev is suspended · ${PRODUCT}`)
    } finally {
      await page.close()
    }
  }, 60_000)

  // Without the app's styles here: keyboard.e2e.ts checks that the link shows only while it has the focus
  test('the first Tab reaches "Skip to main content", from the focused heading too; Enter moves focus into main and keeps the address', async () => {
    const page = await browser!.newPage()
    try {
      await page.goto(`${origin}/o/acme-dev/agents#token=kept`)
      await page.getByRole('heading', { name: 'All workspaces' }).waitFor({ timeout: 30_000 })
      // WEB-01 gave the page's heading the focus; the first Tab still reaches the link, before the header
      await page.waitForFunction(() => document.activeElement?.tagName === 'H1')
      const skip = page.getByRole('link', { name: words['web.a11y.skipToMain'] })
      await page.keyboard.press('Tab')
      expect(await skip.evaluate(el => el === document.activeElement)).toBe(true)
      // Past the link, Tab goes on as from the page's start: the header's first link
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.closest('header') !== null)).toBe(true)
      await page.keyboard.press('Shift+Tab')
      expect(await skip.evaluate(el => el === document.activeElement)).toBe(true)
      await page.keyboard.press('Enter')
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('main')
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN')
      expect(new URL(page.url()).hash).toBe('#token=kept')
      // From main, Tab reaches the page's own first control, not the link again
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Continue')
      // The landmarks: one main, the header, the organisations' navigation
      expect(await page.locator('main').count()).toBe(1)
      expect(await page.locator('header').count()).toBe(1)
      expect(await page.getByRole('navigation', { name: words['web.a11y.organisations'] }).count()).toBe(1)
    } finally {
      await page.close()
    }
  }, 60_000)
})
