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

  /** The answer of `channel` is held back until the function that this gives is called with it, or with `refused`. */
  async function holdAnswer(page: Page, channel: string): Promise<(answer: { value: unknown } | { refused: string }) => Promise<void>> {
    type Held = Window & { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } }; letGo(answer: { value?: unknown; refused?: string }): void }
    await page.evaluate((channel) => {
      const held = window as unknown as Held
      held.__nexgileTestHost.rpc.answer(channel, () => new Promise((done, fail) => {
        held.letGo = answer => (answer.refused === undefined ? done(answer.value) : fail(new Error(answer.refused)))
      }))
    }, channel)
    return answer => page.evaluate(answer => (window as unknown as Held).letGo(answer), answer)
  }

  /** The dialog "New steering file", with a name; the answer to Create is held back. */
  async function steeringFileInTheMaking() {
    const { page } = await open('?route=steering')
    const letGo = await holdAnswer(page, RPC_CHANNELS.steering.CREATE)
    const openDialog = () => page.getByRole('button', { name: 'New steering file' }).first().click()
    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    const content = page.getByRole('textbox', { name: 'Content', exact: true })
    await openDialog()
    await name.fill('api-style')
    return { page, letGo, openDialog, name, content, create: page.getByRole('button', { name: 'Create', exact: true }) }
  }
  const MADE = { value: { scope: 'workspace', name: 'api-style' } }
  const routeOf = (page: Page) => new URL(page.url()).searchParams.get('route')

  test('a new file is opened once it is made, unless the person went to another page meanwhile (#2490)', async () => {
    const stays = await steeringFileInTheMaking()
    await stays.create.click()
    await stays.letGo(MADE)
    await stays.page.waitForURL(/api-style/, { timeout: PAGE_TIMEOUT_MS })

    const leaves = await steeringFileInTheMaking()
    await leaves.create.click()
    await leaves.page.keyboard.press('Escape')
    await leaves.page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: 'Creations' }).click()
    await leaves.page.waitForURL(/route=artifacts/, { timeout: PAGE_TIMEOUT_MS })
    await leaves.letGo(MADE)
    await leaves.page.getByText('Created api-style').waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(leaves.page)
    expect(routeOf(leaves.page)).toBe('artifacts')
  }, PAGE_TIMEOUT_MS * 2)

  test('a dialog takes no words while its thing is made, and a late answer never closes the dialog that was opened after it (#2490)', async () => {
    const { page, letGo, openDialog, name, content, create } = await steeringFileInTheMaking()
    // The answer is a refusal: what stands there can be changed again, and the person goes on where they were
    await content.fill('Small functions.')
    await content.focus()
    await create.evaluate((button: HTMLButtonElement) => button.click())
    await page.keyboard.type(' And this was never saved.')
    expect(await content.isDisabled()).toBe(true)
    expect(await content.inputValue()).toBe('Small functions.')
    await letGo({ refused: 'The disk is full' })
    await page.getByText('The disk is full').waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(page)
    await page.keyboard.type(' Short names.')
    expect(await content.inputValue()).toContain(' Short names.')

    // The person does not wait, and begins with the next one
    await create.click()
    await page.keyboard.press('Escape')
    await openDialog()
    await name.fill('tests')
    await letGo(MADE)
    await page.getByText('Created api-style').waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })
    await settle(page)
    expect(await name.inputValue()).toBe('tests')
    expect(await create.isEnabled()).toBe(true)
  }, PAGE_TIMEOUT_MS * 2)

  test('a field is empty once its words are saved, but what was typed since stays (#2490)', async () => {
    const { page } = await open()
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'settings/directory' } })))
    const letGo = await holdAnswer(page, RPC_CHANNELS.catalog.ADD_REGISTRY)
    const name = page.getByRole('textbox', { name: 'Registry name' })
    const url = page.getByRole('textbox', { name: 'Registry URL' })
    await name.fill('Tools')
    await url.fill('https://registry.example.test/catalog.json')
    await page.getByRole('button', { name: 'Add registry' }).click()
    await name.fill('Designs')
    await letGo({ value: { settings: {}, managed: null, includeBuiltin: true, allowCustomRegistries: true, includeLiveRegistries: false } })
    await page.waitForFunction(() => (document.querySelector('input[aria-label="Registry URL"]') as HTMLInputElement | null)?.value === '', undefined, { timeout: PAGE_TIMEOUT_MS })
    expect(await name.inputValue()).toBe('Designs')
  }, PAGE_TIMEOUT_MS * 2)

  /**
   * `channel` answers each call with the value of the first word of `answers` that is among what it was called with. The answer of the first
   * word, which was asked for first, comes only when the function that this gives is called: after the one to the next question.
   */
  async function firstAnswersLast(page: Page, channel: string, answers: Array<[word: string, value: unknown]>): Promise<() => Promise<void>> {
    type Late = Window & { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } }; late?: Array<() => void> }
    await page.evaluate(({ channel, answers }) => {
      const at = window as unknown as Late
      const late: Array<() => void> = at.late = []
      at.__nexgileTestHost.rpc.answer(channel, (...args: unknown[]) => {
        const asked = JSON.stringify(args)
        const [word, value] = answers.find(([word]) => asked.includes(word))!
        return word === answers[0]![0] ? new Promise(done => { late.push(() => done(value)) }) : value
      })
    }, { channel, answers })
    return async () => {
      const count = await page.evaluate(() => { const all = (window as unknown as Late).late!.splice(0); for (const one of all) one(); return all.length })
      expect(count).toBeGreaterThan(0)
      await settle(page)
    }
  }
  const answerWith = (page: Page, channel: string, value: unknown) => page.evaluate(({ channel, value }) => {
    (window as unknown as { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } } }).__nexgileTestHost.rpc.answer(channel, value)
  }, { channel, value })
  const goTo = (page: Page, route: string) => page.evaluate(route => window.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route } })), route)
  const shown = (page: Page, text: string) => page.getByText(text, { exact: true }).first().waitFor({ state: 'visible', timeout: PAGE_TIMEOUT_MS })

  test('a workstream or a work item that answers late is not shown in place of the one that was opened after it (#2490)', async () => {
    const { page } = await open()
    const project = (slug: string, goal: string) => ({
      config: { id: slug, slug, name: slug, goal, createdAt: 0, updatedAt: 0 }, folderPath: `/w/${slug}`, assetsPath: `/w/${slug}/assets`, workspaceRootPath: '/w', workspaceId: 'test-workspace',
    })
    await answerWith(page, RPC_CHANNELS.projects.RUN_STATUS, [])
    const projectAnswers = await firstAnswersLast(page, RPC_CHANNELS.projects.GET_ONE, [['slow-shop', project('slow-shop', 'Sell slowly')], ['quick-shop', project('quick-shop', 'Sell quickly')]])
    await goTo(page, 'projects/project/slow-shop')
    await settle(page)
    await goTo(page, 'projects/project/quick-shop')
    await shown(page, 'Sell quickly')
    await projectAnswers()
    expect(await page.getByText('Sell quickly', { exact: true }).first().isVisible()).toBe(true)
    expect(await page.getByText('Sell slowly').count()).toBe(0)

    const item = (key: string, title: string) => ({
      ok: true, targets: [], item: {
        id: key, organisation: 'acme', key, title, status: 'todo', priority: 'medium', type: 'task', assignee: null, url: 'https://app.example.test', project: { id: 'p', key: 'SHOP', name: 'Shop' },
        blockedReason: null, labels: [], brief: '', acceptance: [], dependencies: [], links: [], spec: null, repositories: [], version: 1,
      },
    })
    await answerWith(page, RPC_CHANNELS.workItems.LIST, { ok: true, items: [], projects: [], nextCursor: null })
    const itemAnswers = await firstAnswersLast(page, RPC_CHANNELS.workItems.GET, [['SHOP-1', item('SHOP-1', 'The slow one')], ['SHOP-2', item('SHOP-2', 'The quick one')]])
    await goTo(page, 'work-items/item/acme/SHOP-1')
    await settle(page)
    await goTo(page, 'work-items/item/acme/SHOP-2')
    await shown(page, 'The quick one')
    await itemAnswers()
    expect(await page.getByText('The quick one', { exact: true }).first().isVisible()).toBe(true)
    expect(await page.getByText('The slow one').count()).toBe(0)
  }, PAGE_TIMEOUT_MS * 2)

  test('a link to a workstream, a scheduled task or a thread that is not there any more says so, and one to a thread of a moment ago opens it (#2305)', async () => {
    type Answers = Record<string, unknown[]>
    /** Opens an address of an email: each channel answers its values one after the other, and then always the last one. */
    const openLink = async (query: string, answers: Answers) => {
      const page = await browser!.newPage({ viewport: { width: 1280, height: 800 } })
      visits.push({ page, pageErrors: [], consoleErrors: [], requests: [] })
      await page.addInitScript((answers: Answers) => {
        type Host = { rpc: { answer(channel: string, value: unknown): void } }
        let host: Host
        Object.defineProperty(window, '__nexgileTestHost', {
          configurable: true,
          get: () => host,
          set: (made: Host) => {
            host = made
            for (const [channel, values] of Object.entries(answers)) host.rpc.answer(channel, () => structuredClone(values.length > 1 ? values.shift() : values[0]))
          },
        })
      }, answers)
      await page.goto(`${origin}/${query}`)
      return page
    }
    const { projects, threads } = RPC_CHANNELS
    const failed = (page: Page) => page.getByText('Error loading content').count()

    const workstream = await openLink('?route=projects%2Fproject%2Fshop', { [projects.GET_ONE]: [null] })
    await shown(workstream, 'This workstream is no longer here. It may have been deleted.')
    expect(await failed(workstream)).toBe(0)

    await shown(await openLink('?route=automations%2Fautomation%2F0b1f9a', {}), 'This automation is no longer here. It may have been deleted.')

    const shop = { config: { id: 'shop', slug: 'shop', name: 'Shop', createdAt: 0, updatedAt: 0 }, folderPath: '/w/shop', assetsPath: '/w/shop/assets', workspaceRootPath: '/w', workspaceId: 'test-workspace' }
    const thread = { id: 'thr_new', title: 'Prices with taxes', task: 'Show the prices with taxes', state: 'running', running: true, isolation: 'worktree', createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z', artifacts: [], waitsFor: [], doneWhen: [] }
    const state = (...of: unknown[]) => ({ projectId: 'shop', projectSlug: 'shop', chat: [], threads: of, folderTrusted: true, folder: '/w/shop' })
    const before = { [projects.GET_ONE]: [shop], [projects.RUN_STATUS]: [[]] }
    const address = '?route=projects%2Fproject%2Fshop&thread='
    const searchOf = (page: Page) => page.evaluate(() => decodeURIComponent(window.location.search))

    const gone = await openLink(`${address}thr_old`, { ...before, [threads.GET_PROJECT]: [state(thread)] })
    await shown(gone, 'The thread of this link is no longer in this workstream.')
    expect(await searchOf(gone)).not.toContain('thread=')

    const started = await openLink(`${address}thr_new`, { ...before, [threads.GET_PROJECT]: [state(), state(thread)] })
    await shown(started, 'Prices with taxes')
    expect(await started.getByText('The thread of this link is no longer in this workstream.').count()).toBe(0)
    expect(await searchOf(started)).not.toContain('thread=')
  }, PAGE_TIMEOUT_MS * 3)

  test('a list shows what fits what is chosen and typed now, also when the answer for what was there before comes last (#2490)', async () => {
    const { page } = await open()
    const flow = (slug: string, title: string) => ({ enabled: true, recipes: [], workflows: [{ slug, title, goal: '', valid: true, errors: [], params: [], runs: [] }] })
    const flowAnswers = await firstAnswersLast(page, RPC_CHANNELS.tasks.LIST_WORKFLOWS, [['"re"', flow('re', 'Release notes')], ['"rev"', flow('rev', 'Review a change')], ['', flow('all', 'All of them')]])
    await goTo(page, 'workflows')
    await shown(page, 'All of them')
    const words = page.getByRole('textbox', { name: 'Search runs' })
    await words.fill('re')
    await words.fill('rev')
    await shown(page, 'Review a change')
    await flowAnswers()
    expect(await page.getByText('Review a change', { exact: true }).first().isVisible()).toBe(true)
    expect(await page.getByText('Release notes').count()).toBe(0)

    const row = (key: string, title: string) => ({ organisation: 'acme', key, title, status: 'todo', priority: 'medium', type: 'task', assignee: null, spec: null, url: 'https://app.example.test', updatedAt: '2027-01-01T10:00:00.000Z' })
    const list = (items: unknown[], nextCursor: string | null) => ({ ok: true, items, projects: [], nextCursor })
    const moreAnswers = await firstAnswersLast(page, RPC_CHANNELS.workItems.LIST, [
      ['after-the-first', list([row('SHOP-2', 'The next of mine')], null)], ['"anyone"', list([row('SHOP-3', 'Of a colleague')], null)], ['', list([row('SHOP-1', 'The first of mine')], 'after-the-first')],
    ])
    await goTo(page, 'work-items')
    await shown(page, 'The first of mine')
    await page.getByRole('button', { name: 'Load more' }).click()
    await page.getByRole('combobox', { name: 'Assignee' }).click()
    await page.getByRole('option', { name: 'Everyone' }).click()
    await shown(page, 'Of a colleague')
    await moreAnswers()
    expect(await page.getByText('Of a colleague', { exact: true }).first().isVisible()).toBe(true)
    expect(await page.getByText('The next of mine').count()).toBe(0)
  }, PAGE_TIMEOUT_MS * 2)

  test('of two folders that were pressed one after the other the later one opens, also when the first answers last (#2490)', async () => {
    const { page } = await open()
    await page.evaluate(() => {
      (window as unknown as { electronAPI: { getTransportConnectionState(): unknown } }).electronAPI.getTransportConnectionState = async () => ({ mode: 'remote', status: 'connected', url: 'wss://server.test', attempt: 0, updatedAt: 0 })
    })
    await answerWith(page, RPC_CHANNELS.server.HOME_DIR, '/srv')
    const folder = (path: string, inside: string) => ({
      currentPath: path, parentPath: null, platform: 'linux', truncated: false, totalEntries: 1, breadcrumbs: [{ name: 'large', path: '/large' }, { name: 'small', path: '/small' }],
      entries: [{ name: inside, path: `${path}/${inside}`, isSymlink: false }],
    })
    const largeAnswers = await firstAnswersLast(page, RPC_CHANNELS.fs.LIST_DIRECTORY, [['/large', folder('/large', 'of the large one')], ['/small', folder('/small', 'of the small one')], ['/srv', folder('/srv', 'of the start')]])
    await goTo(page, 'settings/workspace')
    await page.getByRole('button', { name: 'Change...', exact: true }).last().click()
    await shown(page, 'of the start')
    await page.getByRole('button', { name: 'large', exact: true }).click()
    await page.getByRole('button', { name: 'small', exact: true }).click()
    await shown(page, 'of the small one')
    await largeAnswers()
    expect(await page.getByText('of the small one', { exact: true }).isVisible()).toBe(true)
    expect(await page.getByText('of the large one').count()).toBe(0)
  }, PAGE_TIMEOUT_MS * 2)

  test('Source control reads again after a press, although a reading from before it is still on its way (#2493)', async () => {
    const { page } = await open()
    await answerWith(page, RPC_CHANNELS.sessions.CREATE, { id: 'in-a-folder', workspaceId: 'test-workspace', workspaceName: 'Test workspace', createdAt: Date.now(), lastMessageAt: Date.now(), messages: [], isProcessing: false, workingDirectory: '/w/shop' })
    await page.evaluate(({ status, stage }) => {
      type Stub = { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } }; letStatusGo?(): void; isSlow?: boolean }
      const at = window as unknown as Stub
      const change = [{ path: 'basket.ts', status: 'modified' }]
      let isStaged = false
      at.__nexgileTestHost.rpc.answer(status, () => {
        const now = { kind: 'repo', status: { repoRoot: '/w/shop', branch: 'main', head: 'c0ffee1', upstream: null, ahead: 0, behind: 0, staged: isStaged ? change : [], unstaged: isStaged ? [] : change, conflicts: [], remotes: [] } }
        if (!at.isSlow) return now
        at.isSlow = false
        return new Promise(done => { at.letStatusGo = () => done(now) })
      })
      at.__nexgileTestHost.rpc.answer(stage, () => { isStaged = true })
    }, { status: RPC_CHANNELS.sourceControl.STATUS, stage: RPC_CHANNELS.sourceControl.STAGE })
    await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New/ }).first().click()
    await shown(page, 'shop')
    await page.getByRole('button', { name: 'Source Control', exact: true }).first().click()
    await shown(page, 'basket.ts')
    // the next one, which the pane asks for by itself, takes longer than the press
    await page.evaluate(() => { (window as unknown as { isSlow: boolean }).isSlow = true })
    await page.waitForFunction(() => 'letStatusGo' in window, undefined, { timeout: PAGE_TIMEOUT_MS })
    await page.getByRole('button', { name: 'Stage all changes' }).click()
    await page.getByRole('button', { name: 'Unstage all changes' }).waitFor({ state: 'visible', timeout: 2_000 })
    await page.evaluate(() => (window as unknown as { letStatusGo(): void }).letStatusGo())
    await settle(page)
    expect(await page.getByRole('button', { name: 'Unstage all changes' }).isVisible()).toBe(true)
  }, PAGE_TIMEOUT_MS * 2)

  test('the Explorer shows a file that is made while its folder is being read, and its mark (#2493)', async () => {
    const { page } = await open()
    await answerWith(page, RPC_CHANNELS.sessions.CREATE, { id: 'in-a-folder', workspaceId: 'test-workspace', workspaceName: 'Test workspace', createdAt: Date.now(), lastMessageAt: Date.now(), messages: [], isProcessing: false, workingDirectory: '/w/shop' })
    await page.evaluate(({ read, status }) => {
      const at = window as unknown as { __nexgileTestHost: { rpc: { answer(channel: string, value: unknown): void } }; names: string[]; held: Record<string, () => void>; isHeld: Record<string, boolean> }
      // the look of every four seconds rests, so that only what was told counts
      document.hasFocus = () => false
      Object.assign(at, { names: ['one.ts'], held: {}, isHeld: {} })
      const answer = (channel: string, name: string, now: () => unknown) => at.__nexgileTestHost.rpc.answer(channel, () => {
        const value = now()
        if (!at.isHeld[name]) return value
        at.isHeld[name] = false
        return new Promise(done => { at.held[name] = () => done(value) })
      })
      answer(read, 'folder', () => ({ path: '/w/shop', entries: at.names.map(name => ({ name, path: `/w/shop/${name}`, kind: 'file' })) }))
      answer(status, 'status', () => ({ repo: true, repoRoot: '/w/shop', gitDir: '/w/shop/.git', branch: 'main', files: Object.fromEntries(at.names.slice(1).map(name => [name, 'untracked'])) }))
    }, { read: RPC_CHANNELS.workbench.READ_DIRECTORY, status: RPC_CHANNELS.workbench.EXPLORER_STATUS })
    const make = (name: string) => page.evaluate(({ name, channel }) => {
      const at = window as unknown as { __nexgileTestHost: { rpc: { emit(channel: string, ...args: unknown[]): void } }; names: string[] }
      at.names.push(name)
      at.__nexgileTestHost.rpc.emit(channel, ['/w/shop'])
    }, { name, channel: RPC_CHANNELS.workbench.FOLDERS_CHANGED })
    const hold = (name: string) => page.evaluate(name => { (window as unknown as { isHeld: Record<string, boolean> }).isHeld[name] = true }, name)
    const letGo = async (name: string) => {
      await page.waitForFunction(name => !!(window as unknown as { held: Record<string, () => void> }).held[name], name, { timeout: PAGE_TIMEOUT_MS })
      await page.evaluate(name => (window as unknown as { held: Record<string, () => void> }).held[name]!(), name)
      await settle(page)
    }
    await page.getByRole('navigation', { name: 'Navigation' }).getByRole('button', { name: /^New/ }).first().click()
    await shown(page, 'shop')
    await page.keyboard.press('ControlOrMeta+Shift+E')
    const file = (name: string) => page.locator(`[role="treeitem"][data-path="/w/shop/${name}"]`)
    await file('one.ts').waitFor({ timeout: PAGE_TIMEOUT_MS })

    await hold('folder')
    await hold('status')
    await make('two.ts')
    // git's status is asked for a moment after a change
    await page.waitForFunction(() => !!(window as unknown as { held: Record<string, () => void> }).held.status, undefined, { timeout: PAGE_TIMEOUT_MS })
    await make('three.ts')
    await file('three.ts').waitFor({ timeout: PAGE_TIMEOUT_MS })
    await letGo('folder')
    expect(await file('three.ts').count()).toBe(1)

    await page.waitForTimeout(300)
    await letGo('status')
    await page.locator('[data-path="/w/shop/three.ts"][data-git-status="untracked"]').waitFor({ timeout: PAGE_TIMEOUT_MS })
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
