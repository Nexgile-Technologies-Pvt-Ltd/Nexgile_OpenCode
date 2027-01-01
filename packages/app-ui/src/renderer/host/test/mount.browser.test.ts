/**
 * Browser smoke test of the test host (FND-03): builds ./entry.tsx for the browser with
 * scripts/check-app-ui-browser.ts (which also fails on any Electron, ws or Node built-in module),
 * serves the build from a local server and opens it in headless Chromium. The app shell must render
 * (the left navigation is visible) with no page error, no console error, no call the test host has
 * no answer for, and no request to any host other than the local server. Settings > App is opened
 * with each value of the three checks it reads: the `appUpdates` and `localFolders` flags and
 * `isMethodAvailable('setBackgroundSettings')` (see ./entry.tsx for the page queries).
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that
 * reason. The build takes about a minute and a half.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { RPC_CHANNELS } from '../../../shared/types'

const ROOT = resolve(import.meta.dir, '../../../../../..')
const CHECK_SCRIPT = join(ROOT, 'scripts/check-app-ui-browser.ts')
const NO_CHROMIUM = 'Chromium is not installed: run npx playwright install chromium'
const BUILD_TIMEOUT_MS = 10 * 60_000
const PAGE_TIMEOUT_MS = 60_000

// The page the build is opened in: the app's stylesheet and script, nothing from another host
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test host</title>'
  + '<link rel="stylesheet" href="/entry.css"></head>'
  + '<body><div id="root"></div><script type="module" src="/entry.js"></script></body></html>'

/**
 * Closes a browser, waiting for it at most `ms`. Late in a full `bun test` run, Bun 1.3.10 can miss
 * a child process's exit (the child stays a zombie and its exit promise never settles), and
 * Playwright's close waits for that exit; a browser left running is killed when the file ends.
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
if (launchProblem) console.warn(`[mount.browser.test] skipped: ${NO_CHROMIUM} (${launchProblem})`)

interface Visit {
  page: Page
  pageErrors: string[]
  consoleErrors: string[]
  /** Every http(s) or ws(s) address the page asked for. */
  requests: string[]
}

describe.skipIf(launchProblem !== null)('the app shell in a browser, on the test host', () => {
  let outDir = ''
  let server: ReturnType<typeof Bun.serve> | null = null
  let origin = ''
  let browser: Browser | null = null
  const visits: Visit[] = []

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'app-ui-browser-'))
    // In its own process: the build holds a few GB that this test run should not keep. spawnSync,
    // not Bun.spawn: Bun.spawn's `exited` can miss the exit late in a full run (see closeBrowser),
    // which left this hook waiting until its timeout
    const build = Bun.spawnSync([process.execPath, 'run', CHECK_SCRIPT, `--out=${outDir}`], {
      cwd: ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: BUILD_TIMEOUT_MS - 60_000,
      killSignal: 'SIGKILL',
    })
    const output = `${build.stdout.toString().slice(-4000)}\n${build.stderr.toString().slice(-4000)}`
    if (build.exitedDueToTimeout) throw new Error(`check-app-ui-browser did not finish in ${(BUILD_TIMEOUT_MS - 60_000) / 1000} s:\n${output}`)
    if (build.exitCode !== 0) throw new Error(`check-app-ui-browser failed (exit ${build.exitCode ?? build.signalCode}):\n${output}`)

    const root = resolve(outDir)
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const { pathname } = new URL(request.url)
        if (pathname === '/') return new Response(PAGE_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        const path = resolve(root, `.${decodeURIComponent(pathname)}`)
        if (!path.startsWith(root + sep)) return new Response('Forbidden', { status: 403 })
        const file = Bun.file(path)
        return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 })
      },
    })
    origin = `http://127.0.0.1:${server.port}`
    const { chromium } = await import('@playwright/test')
    browser = await chromium.launch()
  }, BUILD_TIMEOUT_MS)

  afterAll(async () => {
    for (const visit of visits) await visit.page.close().catch(() => {})
    if (browser) await closeBrowser(browser)
    server?.stop(true)
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  }, 30_000)

  async function open(query = ''): Promise<Visit> {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 800 } })
    const visit: Visit = { page, pageErrors: [], consoleErrors: [], requests: [] }
    visits.push(visit)
    page.on('pageerror', error => visit.pageErrors.push(error.stack ?? error.message))
    page.on('console', message => { if (message.type() === 'error') visit.consoleErrors.push(message.text()) })
    page.on('request', request => { if (/^(https?|wss?):/.test(request.url())) visit.requests.push(request.url()) })
    page.on('websocket', socket => visit.requests.push(socket.url()))
    await page.goto(`${origin}/${query}`)
    // The left navigation (sidebar.navigation) is the shell's
    await page.getByRole('navigation', { name: 'Navigation' }).waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(page)
    return visit
  }

  /** Waits until the app has made no new call for a second (the work started by the first render is done). */
  async function settle(page: Page): Promise<void> {
    const deadline = Date.now() + PAGE_TIMEOUT_MS / 2
    let count = -1
    let since = Date.now()
    while (Date.now() < deadline) {
      const now = await page.evaluate(() => (window as unknown as { __nexgileTestHost: { rpc: { callLog(): unknown[] } } }).__nexgileTestHost.rpc.callLog().length)
      if (now !== count) {
        count = now
        since = Date.now()
      } else if (Date.now() - since >= 1000) {
        return
      }
      await Bun.sleep(100)
    }
  }

  function unanswered(page: Page): Promise<string[]> {
    return page.evaluate(() => (window as unknown as { __nexgileTestHost: { rpc: { unanswered(): string[] } } }).__nexgileTestHost.rpc.unanswered())
  }

  function elsewhere(visit: Visit): string[] {
    return visit.requests.filter(url => new URL(url).origin !== origin)
  }

  function calledChannels(page: Page): Promise<string[]> {
    return page.evaluate(() => (window as unknown as { __nexgileTestHost: { rpc: { callLog(): { channel: string }[] } } }).__nexgileTestHost.rpc.callLog().map(call => call.channel))
  }

  /** Opens Settings > App, as the desktop e2e does (apps/electron/e2e/background.e2e.ts), and waits for its reads. */
  async function openAppSettings(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'App', exact: true }).click()
    // The About section's version comes from the last read the page makes at start (update.GET_INFO)
    await page.getByText('0.0.0-test').first().waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await page.getByRole('switch', { name: /Keep screen awake/ }).waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(page)
  }

  async function expectClean(visit: Visit): Promise<void> {
    expect(visit.pageErrors).toEqual([])
    expect(visit.consoleErrors).toEqual([])
    expect(await unanswered(visit.page)).toEqual([])
    expect(elsewhere(visit)).toEqual([])
  }

  test('the build has no Electron module, ws or Node built-in', () => {
    const result = JSON.parse(readFileSync(join(outDir, 'check-result.json'), 'utf8')) as { ok: boolean; graphFindings: unknown[]; outputFindings: unknown[] }
    expect(result.graphFindings).toEqual([])
    expect(result.outputFindings).toEqual([])
    expect(result.ok).toBe(true)
  })

  test('renders the shell with no page error, no console error and nothing unanswered', async () => {
    const visit = await open()
    expect(visit.pageErrors).toEqual([])
    expect(visit.consoleErrors).toEqual([])
    expect(await unanswered(visit.page)).toEqual([])
    expect(await visit.page.getByRole('navigation', { name: 'Navigation' }).isVisible()).toBe(true)
    expect(await visit.page.getByRole('button', { name: 'Settings' }).isVisible()).toBe(true)
    // The new chat the shell opens when there is none, with its message box
    expect(await visit.page.getByText('Describe a task or ask a question').first().isVisible()).toBe(true)
  }, PAGE_TIMEOUT_MS)

  test('sends nothing to any other host', async () => {
    const visit = await open()
    expect(visit.requests.length).toBeGreaterThan(0)
    expect(elsewhere(visit)).toEqual([])
  }, PAGE_TIMEOUT_MS)

  test('Settings > App with appUpdates and localFolders off (the test host): no update controls, no update call, no notices', async () => {
    const visit = await open()
    await openAppSettings(visit.page)
    const { page } = visit
    expect(await page.getByText('Version', { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText('Check for updates', { exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Check Now' }).count()).toBe(0)
    expect(await page.getByText('Install a different version', { exact: true }).count()).toBe(0)
    expect(await page.getByText('Update channel', { exact: true }).count()).toBe(0)
    // The installed app's licences folder (DSK-14) opens only where there are local folders
    expect(await page.getByText('Open-source notices', { exact: true }).count()).toBe(0)
    const channels = await calledChannels(page)
    expect(channels).not.toContain('update:getChannel')
    expect(channels).not.toContain('update:listVersions')
    await expectClean(visit)
  }, PAGE_TIMEOUT_MS * 2)

  test('Settings > App with appUpdates and localFolders on: check, channel, install a version and notices are shown', async () => {
    const visit = await open('?on=appUpdates,localFolders')
    await openAppSettings(visit.page)
    const { page } = visit
    expect(await page.getByText('Check for updates', { exact: true }).isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Check Now' }).isVisible()).toBe(true)
    expect(await page.getByText('Update channel', { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText('Install a different version', { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText('Open-source notices', { exact: true }).isVisible()).toBe(true)
    const channels = await calledChannels(page)
    expect(channels).toContain('update:getChannel')
    expect(channels).toContain('update:listVersions')
    await expectClean(visit)
  }, PAGE_TIMEOUT_MS * 2)

  test('Settings > App where setBackgroundSettings is available: the Background section is shown', async () => {
    const visit = await open()
    await openAppSettings(visit.page)
    const { page } = visit
    await page.getByRole('switch', { name: /Open at login/ }).waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    expect(await page.getByRole('switch', { name: /Keep running in the background/ }).isVisible()).toBe(true)
    expect(await calledChannels(page)).toContain('background:getSettings')
    await expectClean(visit)
  }, PAGE_TIMEOUT_MS * 2)

  test('Settings > App where setBackgroundSettings is not available: no Background section, and no background read', async () => {
    const visit = await open('?hideMethods=setBackgroundSettings')
    await openAppSettings(visit.page)
    const { page } = visit
    expect(await page.getByRole('switch', { name: /Open at login/ }).count()).toBe(0)
    expect(await page.getByRole('switch', { name: /Keep running in the background/ }).count()).toBe(0)
    expect(await page.getByText('Background', { exact: true }).count()).toBe(0)
    // The rest of the page is still there
    expect(await page.getByRole('switch', { name: /Keep screen awake/ }).isVisible()).toBe(true)
    expect(await calledChannels(page)).not.toContain('background:getSettings')
    await expectClean(visit)
  }, PAGE_TIMEOUT_MS * 2)

  /** A steering file is made, and the answer is held back while the person does `meanwhile`. The page that they are on afterwards. */
  async function whileMade(meanwhile: (page: Page) => Promise<void>): Promise<string | null> {
    const { page } = await open('?route=steering')
    type Held = Window & { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } }; letGo(): void }
    await page.evaluate((channel) => {
      const held = window as unknown as Held
      held.__nexgileTestHost.rpc.answer(channel, () => new Promise(done => { held.letGo = () => done({ scope: 'workspace', name: 'api-style' }) }))
    }, RPC_CHANNELS.steering.CREATE)
    await page.getByRole('button', { name: 'New steering file' }).first().click()
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('api-style')
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await meanwhile(page)
    await page.evaluate(() => (window as unknown as Held).letGo())
    await page.getByText('Created api-style').waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(page)
    return new URL(page.url()).searchParams.get('route')
  }

  test('a new file is opened once it is made, unless the person went to another page meanwhile (#2490)', async () => {
    expect(await whileMade(async () => {})).toContain('api-style')
    expect(await whileMade(async (page) => {
      await page.keyboard.press('Escape')
      await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'Creations' }).click()
      await page.waitForURL(/route=artifacts/)
    })).toBe('artifacts')
  }, PAGE_TIMEOUT_MS * 2)

  test('still renders when the crash reporter fails to start, and logs that once', async () => {
    const visit = await open('?crash=throws')
    expect(visit.pageErrors).toEqual([])
    expect(visit.consoleErrors).toHaveLength(1)
    expect(visit.consoleErrors[0]).toContain('[app-host] The crash reporter did not start; the app runs without crash reports.')
    expect(visit.consoleErrors[0]).toContain('test crash reporter failed to start')
    expect(elsewhere(visit)).toEqual([])
  }, PAGE_TIMEOUT_MS)
})
