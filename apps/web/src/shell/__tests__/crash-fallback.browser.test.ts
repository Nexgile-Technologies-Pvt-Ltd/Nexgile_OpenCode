/**
 * The shell's crash screen (WEB-01, shell/CrashFallback.tsx), with a page that throws while
 * rendering (./fixtures/crash-entry.tsx). The repository has no DOM library for `bun test`, so the
 * fixture is bundled with `Bun.build` (in a child process, `fixtures/build-fixture.ts`), served from
 * a local server that also answers `GET /api/v1/me` as a member of acme-dev (the organisation
 * pages are behind WEB-03's guards), and opened in headless Chromium, as FND-03's smoke test does.
 * Checks:
 *
 * - the page that throws shows `CrashFallback` (`role="alert"`, title, description, Reload) inside
 *   the shell frame, with focus on its heading, and no uncaught page error;
 * - the error goes to the web crash reporter once, tagged with the route's area, with the
 *   component stack;
 * - in an installation of a company's own, and with a yes to reports of crashes, the service hears of it once, without the words of the error, and the person
 *   reads the number of its line in the log; else nothing leaves the browser;
 * - Reload loads the page again;
 * - moving to another route of the shell shows that page: the boundary does not stick;
 * - a page that stops again after Reload, and has read words that the tab keeps, can be opened without them.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Browser, Page } from '@playwright/test'

const FIXTURE = join(import.meta.dir, 'fixtures/crash-entry.tsx')
const BUILD_FIXTURE = join(import.meta.dir, 'fixtures/build-fixture.ts')
const NO_CHROMIUM = 'Chromium is not installed: run npx playwright install chromium'
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shell crash</title></head>'
  + '<body><div id="root" style="height:100vh"></div><script type="module" src="/crash-entry.js"></script></body></html>'
const WORKSPACE_PATH = '/o/acme-dev/agents/w/0f3c9a51'
const ACME_ID = '00000000-0000-4000-8000-0000000000a1'
const SIGNED_IN = {
  user: { id: '00000000-0000-4000-8000-000000000001', email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' },
  csrfToken: 'csrf-token-1',
  session: { id: '00000000-0000-4000-8000-00000000000f', createdAt: '2026-11-30T00:00:00.000Z', expiresAt: '2026-12-07T00:00:00.000Z' },
  memberships: [{ orgId: ACME_ID, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' }],
  currentOrgId: ACME_ID,
}

interface Report {
  message: string
  tags?: Record<string, string>
  hasComponentStack: boolean
}

/**
 * Closes a browser, waiting for it at most `ms`: late in a full `bun test` run, Bun 1.3.10 can miss a
 * child process's exit, and Playwright's close waits for it (as in FND-03's mount.browser.test.ts).
 */
async function closeBrowser(browser: Browser, ms = 15_000): Promise<void> {
  await Promise.race([browser.close().catch(() => {}), Bun.sleep(ms)])
}

async function chromiumProblem(): Promise<string | null> {
  // Under Bun on Windows Playwright's Chromium launch never connects and waits out its 3-minute timeout (DSK-06)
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
if (launchProblem) console.warn(`[crash-fallback.browser.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

describe.skipIf(launchProblem !== null)('the shell crash screen in a browser', () => {
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null
  let origin = ''
  let browser: Browser | null = null

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'web-shell-crash-'))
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
        // The signed-in person the organisation pages' guards ask for (WEB-03): a member of acme-dev
        if (pathname === '/api/v1/me') return Response.json(SIGNED_IN)
        // OPS-14: nothing to accept and no changed legal document
        if (pathname === '/api/v1/legal/required') return Response.json({ required: [], updated: [], csrfToken: SIGNED_IN.csrfToken })
        // Every other path is a page of the shell, as on the dev server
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

  async function open(path: string): Promise<{ page: Page; pageErrors: string[] }> {
    const page = await browser!.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.goto(`${origin}${path}`)
    return { page, pageErrors }
  }

  const reportsOf = (page: Page) => page.evaluate(() => (window as unknown as { __shellCrashReports: Report[] }).__shellCrashReports)

  test('a page that throws shows the crash screen with Reload, inside the shell frame, focused on its heading', async () => {
    const { page, pageErrors } = await open(WORKSPACE_PATH)
    try {
      const alert = page.getByRole('alert')
      await alert.waitFor({ timeout: 30_000 })
      await expect(alert.getByRole('heading', { level: 1 }).textContent()).resolves.toBe('Something went wrong')
      await expect(alert.getByText('This page stopped because of an error. Reload to start it again.').isVisible()).resolves.toBe(true)
      await expect(alert.getByRole('button', { name: 'Reload' }).isVisible()).resolves.toBe(true)
      // The frame stays: the header link to the start page
      await expect(page.getByRole('link', { name: 'Nexgile Code' }).isVisible()).resolves.toBe(true)
      await expect(page.evaluate(() => document.activeElement?.tagName)).resolves.toBe('H1')
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 60_000)

  test('the error is reported once, with the route area and the component stack', async () => {
    const { page } = await open(WORKSPACE_PATH)
    try {
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      const reports = await reportsOf(page)
      expect(reports).toHaveLength(1)
      expect(reports[0]).toEqual({ message: 'the page failed to render', tags: { area: 'workspace' }, hasComponentStack: true })
    } finally {
      await page.close()
    }
  }, 60_000)

  test.each([
    ['an installation of its own', { isSingleOrg: true }, null, true],
    ['a yes to reports of crashes', {}, '"granted"', true],
    ['no answer yet', {}, null, false],
    ['a no', {}, '"denied"', false],
  ] as const)('%s: whether the service hears of it, and the person reads the number', async (_, more, consent, isTold) => {
    const page = await browser!.newPage()
    const told: unknown[] = []
    await page.route('**/api/v1/me', (route) => route.fulfill({ json: { ...SIGNED_IN, ...more } }))
    await page.route('**/api/v1/me/broken-page', (route) => {
      told.push(route.request().postDataJSON())
      return route.fulfill({ json: { number: '0199d2c4-86f2-72d7-a570-02086e4cc8fe' } })
    })
    if (consent) await page.addInitScript((answer) => localStorage.setItem('nexgile.web.crashReporting.v1', answer), consent)
    try {
      await page.goto(`${origin}${WORKSPACE_PATH}`)
      const alert = page.getByRole('alert')
      await alert.waitFor({ timeout: 30_000 })
      if (isTold) await alert.getByText('If it keeps happening, give this reference to support: 0199d2c4-86f2-72d7-a570-02086e4cc8fe').waitFor({ timeout: 10_000 })
      else await page.waitForTimeout(500)
      expect(told).toEqual(isTold ? [{ page: '/o/:orgSlug/agents/w/:workspaceId', error: 'Error', at: null, release: 'dev', isGone: true }] : [])
      // "Report a problem" in the Help menu takes it along
      await expect(page.evaluate(() => sessionStorage.getItem('nexgile.web.lastRequestId'))).resolves.toBe(isTold ? '0199d2c4-86f2-72d7-a570-02086e4cc8fe' : null)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('Reload loads the page again', async () => {
    const { page } = await open(WORKSPACE_PATH)
    try {
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      await page.evaluate(() => { (window as unknown as { __beforeReload?: boolean }).__beforeReload = true })
      await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload' }).click()])
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      await expect(page.evaluate(() => (window as unknown as { __beforeReload?: boolean }).__beforeReload)).resolves.toBeUndefined()
      expect(page.url()).toBe(`${origin}${WORKSPACE_PATH}`)
    } finally {
      await page.close()
    }
  }, 60_000)

  test('another route of the shell renders its page after a crash: the boundary does not stick', async () => {
    const { page, pageErrors } = await open(WORKSPACE_PATH)
    try {
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      await page.evaluate(() => {
        history.pushState(null, '', '/o/acme-dev/agents')
        dispatchEvent(new PopStateEvent('popstate'))
      })
      await page.getByRole('heading', { name: 'Another page' }).waitFor({ timeout: 30_000 })
      await expect(page.getByRole('alert').count()).resolves.toBe(0)
      // Back to the page that throws: the crash screen again, a second report
      await page.goBack()
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      expect(await reportsOf(page)).toHaveLength(2)
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 60_000)

  test('a page that stops again on words of another version of the app opens without them, and nothing else is deleted', async () => {
    const { page } = await open('/o/acme-dev/agents')
    const alert = page.getByRole('alert')
    const without = alert.getByRole('button', { name: 'Delete those words and reload' })
    try {
      await page.getByRole('heading', { name: 'Another page' }).waitFor({ timeout: 30_000 })
      await page.evaluate(() => {
        sessionStorage.setItem('words', '{"text":"of an older version"}')
        sessionStorage.setItem('others', '{"text":"of another page"}')
      })
      await page.goto(`${origin}/try-models`)
      await alert.waitFor({ timeout: 30_000 })
      // once is no reason to delete anything
      expect(await without.count()).toBe(0)
      await Promise.all([page.waitForEvent('load'), alert.getByRole('button', { name: 'Reload', exact: true }).click()])
      await without.waitFor({ timeout: 30_000 })
      expect(await alert.textContent()).toContain('This page stopped again. Words that you typed here and did not send may be the reason. You can open the page without them.')
      expect(await alert.getByRole('button', { name: 'Reload', exact: true }).count()).toBe(1)
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1')
      await Promise.all([page.waitForEvent('load'), without.click()])
      await page.getByRole('heading', { name: 'Nothing typed' }).waitFor({ timeout: 30_000 })
      expect(await page.evaluate(() => [sessionStorage.getItem('words'), sessionStorage.getItem('others')])).toEqual([null, '{"text":"of another page"}'])
    } finally {
      await page.close()
    }
  }, 60_000)

  test('a page that stops again and has read no such words offers Reload alone', async () => {
    const { page } = await open(WORKSPACE_PATH)
    try {
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Reload' }).click()])
      await page.getByRole('alert').waitFor({ timeout: 30_000 })
      expect(await page.getByRole('alert').getByRole('button').allTextContents()).toEqual(['Reload'])
    } finally {
      await page.close()
    }
  }, 60_000)
})
