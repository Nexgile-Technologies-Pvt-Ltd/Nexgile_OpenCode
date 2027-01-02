/**
 * HND-03 (#435): the desktop signs in to Nexgile Cloud and works on the person's work items.
 *
 * Against the fake cloud (support/fake-specs-cloud.ts: HND-06's OAuth endpoints and HND-01's Specs MCP tools, 30 items
 * in 2 projects, 12 assigned to the signed-in person) and the fake model:
 *
 * - Settings → Account → Nexgile Cloud: a sign-in whose answer carries another `state` ends with "did not match" and
 *   exchanges no code; the next one signs in (the address from NEXGILE_CLOUD_URL, the fake browser approving).
 * - Work items lists the 12 items; NEX-2 starts as a thread in a git folder whose origin is acme/web (Choose a folder…,
 *   then Trust folder); the thread reports Finished; the cloud got `update_work_item_status in_progress` and the
 *   comment of a run that ended without a pull request.
 * - The cloud's three answers (503 mcp_disabled, 403 legal_not_accepted, 429 with Retry-After) as the view words them;
 *   a status set while the cloud is away waits in the outbox and is sent once the cloud answers again.
 * - The list stands under its epics. A task of a story starts with the other tasks that are left of it: one thread, each of
 *   them claimed and In review with its report; one that somebody else has is named first. **In the cloud** opens the web
 *   app's page for the item or the story and starts nothing here, and an item an agent in the cloud has offers no start.
 * - Signed out of the workspace, the open view shows the sign-in state; its Sign in button opens Settings, and once the
 *   source's own sign-in has finished the view lists the items again by itself (no Refresh).
 * - No axe violation at FAILING_IMPACTS in the Settings section, the list and the item's page.
 * - The issue's non-functional checks, counted on the fake cloud: 100 assigned items are on screen within 300 ms of the
 *   cloud's answer, and with the window's clock faked the open view lists by itself once per 2 minutes (5 times in 10
 *   minutes) and not at all while the window is hidden. An item assigned while the view is open appears by itself and
 *   nothing starts (no item is claimed).
 *
 * Linux only, like oauth.e2e.ts: the issue's manual check covers Windows and macOS until DSK-06 runs this suite there.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { fakeBrowser } from './support/fake-browser'
import { allMessagesText, lastMessageRole, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { ME, ME_EMAIL, MY_KEYS, startFakeSpecsCloud, type FakeSpecsCloud, type ServedFakeSpecsCloud } from './support/fake-specs-cloud'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'

test.skip(process.platform !== 'linux', 'Linux only, like oauth.e2e.ts; Windows and macOS are checked by hand until DSK-06 runs this suite there')

const SUMMARY = 'The health check answers at /health.'

let served: ServedFakeSpecsCloud
let llm: FakeLlmServer

test.beforeEach(async () => {
  served = await startFakeSpecsCloud()
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      // The project's coordinator, woken when the thread reports: nothing to say
      if (offeredToolName(body, /start_thread$/)) return { content: 'NO_REPLY' }
      const report = offeredToolName(body, /report_to_project$/)
      if (!report || !/NEX-[26]\b/.test(allMessagesText(body))) return undefined
      if (lastMessageRole(body) === 'tool') return { content: 'Reported.' }
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: SUMMARY, did: 'Added GET /health.' } }] }
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await served.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function expectNoViolations(window: Page, include: string): Promise<void> {
  const violations = (await scanAccessibility(window, include)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
}

/** A git checkout of acme/<name> with one commit on main. */
function checkout(home: string, name = 'web'): string {
  const folder = join(home, 'code', name)
  mkdirSync(folder, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', ...args], { cwd: folder })
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', `https://github.com/acme/${name}.git`)
  writeFileSync(join(folder, 'README.md'), `# ${name}\n`)
  git('add', 'README.md')
  git('commit', '-q', '-m', 'First commit')
  return folder
}

test('sign in, list the assigned items, start NEX-2 as a thread, and keep a status while the cloud is away (HND-03)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { cloud, address } = served
  const browser = fakeBrowser(profile.home)
  const { app, window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: address } })
  await completeOnboardingWithFakeLlm(window, llm)

  // Settings → Account → Nexgile Cloud: the address comes from NEXGILE_CLOUD_URL
  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await expect(section.getByRole('textbox', { name: 'Cloud address' })).toHaveValue(address)

  // An answer with another sign-in's state is anybody's: no code is exchanged, and the app goes on waiting for its own, until the person stops it
  cloud.authorizeOverride = { state: 'another-sign-in' }
  await section.getByTestId('cloud-sign-in').click()
  await expect.poll(() => browser.opened().length).toBe(1)
  await expect.poll(() => cloud.authorizeOverride).toBeNull()
  await expect(section.getByTestId('cloud-status')).toContainText('Waiting for your browser')
  expect(cloud.exchanges).toHaveLength(0)
  await section.getByRole('button', { name: 'Cancel' }).click()
  await expect(section.getByTestId('cloud-status')).toContainText('Not signed in')
  await expect(section.getByTestId('cloud-error')).toHaveCount(0)

  // Its own state, and another server that says it sent it: no code is exchanged either, and the person reads why
  cloud.authorizeOverride = { iss: 'https://another.example.test' }
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-error')).toContainText('The sign-in answer did not match. Try again.')
  expect(cloud.exchanges).toHaveLength(0)
  await expect(section.getByTestId('cloud-status')).not.toContainText('Signed in as')

  // Again: the browser approves and the workspace is signed in
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${ME_EMAIL}`)
  await expect(section.getByTestId('cloud-organisations')).toContainText('Acme Dev')
  await expect(section.getByTestId('cloud-workspace-sign-out')).toBeVisible()
  expect(browser.opened().some(url => url.startsWith(`${address}/api/v1/oauth/authorize?`))).toBe(true)
  await expectNoViolations(window, '[data-testid="cloud-section"]')
  await screenshot(window, 'hnd03-1-settings-signed-in')
  await closeSettings(window)

  // Work items: the 12 assigned to the signed-in person
  await window.getByRole('button', { name: 'Work items', exact: true }).first().click()
  const page = window.getByTestId('work-items-page')
  await expect(page.getByTestId('work-items-count')).toHaveText(String(MY_KEYS.length))
  await expect(page.locator('[data-testid^="work-item-row-"]')).toHaveCount(MY_KEYS.length)
  for (const key of MY_KEYS) await expect(page.getByTestId(`work-item-row-${key}`)).toBeVisible()
  await expectNoViolations(window, '[data-testid="work-items-page"]')

  // NEX-2's page: no local project has acme/web yet
  await page.getByTestId('work-item-row-NEX-2').click()
  const detail = page.getByTestId('work-item-detail')
  await expect(detail.locator('#work-item-title')).toHaveText('Add a health check')
  await expect(detail.getByTestId('work-item-no-target')).toContainText('acme/web')
  await expectNoViolations(window, '[data-testid="work-item-detail"]')
  await screenshot(window, 'hnd03-2-work-items')

  // Start as a thread in the checkout: Choose a folder…, Trust folder, then it starts
  const folder = checkout(profile.home)
  await answerOpenDialog(app, [folder])
  await detail.getByTestId('work-item-choose-folder').click()
  const trust = detail.getByTestId('work-item-trust-folder')
  await expect(trust).toBeVisible()
  await trust.getByRole('button', { name: 'Trust folder' }).click()
  await expect(detail.getByTestId('work-item-run-going')).toBeVisible()
  await expect(detail.getByTestId('work-item-open-thread')).toBeVisible()
  // The project made for the folder is now where NEX-2 runs on this computer
  await expect(detail.getByTestId('work-item-targets')).toContainText(folder)
  await expect(detail.getByTestId('work-item-no-target')).toHaveCount(0)

  // The claim, then the thread's Finished report without a pull request
  await expect.poll(() => cloud.callsOf('update_work_item_status').filter(args => args.item === 'NEX-2').map(args => args.status)).toEqual(['in_progress'])
  await expect.poll(() => cloud.comments.filter(c => c.key === 'NEX-2').map(c => c.body), { timeout: 90_000 })
    .toEqual([`The desktop run finished without a pull request: ${SUMMARY}`])
  expect(cloud.item('NEX-2').status).toBe('in_progress')
  expect(cloud.item('NEX-2').assignee?.name).toBe('Edith')
  await screenshot(window, 'hnd03-3-nex2-running')

  // The cloud away: each answer as the view words it, and a status that waits in the outbox
  await page.getByTestId('work-item-row-NEX-1').click()
  await expect(detail.locator('#work-item-title')).toHaveText('Specs demo item 1')
  const refresh = page.getByRole('button', { name: 'Refresh' })
  const listProblem = page.getByRole('region', { name: 'Work items' }).getByTestId('work-items-problem')

  cloud.answerAll = { status: 503, code: 'mcp_disabled' }
  await refresh.click()
  await expect(listProblem).toHaveAttribute('data-problem', 'disabled')
  await expect(listProblem).toContainText('Turned off by Nexgile for now')
  await detail.getByTestId('work-item-set-in_review').click()
  await expect(detail.getByTestId('work-item-announcement')).toHaveText('In review is waiting to be sent to Nexgile Cloud')
  const outbox = join(profile.configDir, 'work-items-outbox.json')
  expect(existsSync(outbox)).toBe(true)
  const waiting = readFileSync(outbox, 'utf-8')
  expect(waiting).toContain('"NEX-1"')
  expect(waiting).toContain('"in_review"')
  expect(waiting).not.toContain('Text written by people')

  cloud.answerAll = { status: 403, code: 'legal_not_accepted' }
  await refresh.click()
  await expect(listProblem).toHaveAttribute('data-problem', 'legal_not_accepted')
  await expect(listProblem).toContainText('Accept the updated terms in the web app')

  cloud.answerAll = { status: 429, code: 'rate_limited', retryAfter: '3' }
  await refresh.click()
  await expect(listProblem).toHaveAttribute('data-problem', 'rate_limited')
  await expect(listProblem).toContainText('Too many requests, trying again in 3 seconds')
  expect(cloud.callsOf('update_work_item_status').some(args => args.item === 'NEX-1')).toBe(false)

  // The cloud answers again: the view tries again by itself after Retry-After, and the waiting status is sent
  cloud.answerAll = null
  await expect(listProblem).toHaveCount(0, { timeout: 30_000 })
  await expect.poll(() => cloud.callsOf('update_work_item_status').filter(args => args.item === 'NEX-1').map(args => args.status)).toEqual(['in_review'])
  expect(cloud.item('NEX-1').status).toBe('in_review')
  await expect.poll(() => existsSync(outbox)).toBe(false)
  await expect(detail.locator('[data-testid="work-item-set-in_review"][aria-pressed="true"]')).toBeVisible()

  // Signed out of this workspace, then in again from the view's own button: the open view lists again by itself
  await openSettingsPage(window, 'Account')
  await section.getByTestId('cloud-workspace-sign-out').click()
  await expect(section.getByTestId('cloud-sign-in')).toBeVisible()
  await closeSettings(window)
  await expect(page.getByTestId('work-items-empty')).toBeVisible()
  await page.getByTestId('work-items-sign-in').click()
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-workspace-sign-out')).toBeVisible()
  await closeSettings(window)
  await expect(page.getByTestId('work-items-count')).toHaveText(String(MY_KEYS.length))

  // Open thread: the thread "NEX-2: Add a health check" in its project, Finished
  await page.getByTestId('work-item-row-NEX-2').click()
  await detail.getByTestId('work-item-open-thread').click()
  await expect(window.getByTestId('project-workspace')).toBeVisible()
  await expect(window.getByTestId('project-panel')).toContainText('NEX-2: Add a health check')
  await expect(window.getByTestId('project-panel')).toContainText('Finished')
  await screenshot(window, 'hnd03-4-thread')

  expect(pageErrors).toEqual([])
})

test('a whole story starts here as one thread, or goes on in the web app for an agent in the cloud', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { cloud, address } = served
  const browser = fakeBrowser(profile.home)
  const { app, window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: address } })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'Account')
  await window.getByTestId('cloud-section').getByTestId('cloud-sign-in').click()
  await expect(window.getByTestId('cloud-section').getByTestId('cloud-status')).toHaveText(`Signed in as ${ME_EMAIL}`)
  await closeSettings(window)
  await window.getByRole('button', { name: 'Work items', exact: true }).first().click()

  // Under their epics, each task with its story
  const page = window.getByTestId('work-items-page')
  await expect(page.getByTestId('work-item-epic').getByRole('heading')).toHaveText(['Epic: The web app', 'Epic: Health checks', 'Without an epic'])
  await expect(page.getByTestId('work-item-row-NEX-8')).toContainText('Story: A monitor asks whether the service is up')

  // NEX-8 with the rest of its story: what is left of it is one thread
  await page.getByTestId('work-item-row-NEX-8').click()
  const detail = page.getByTestId('work-item-detail')
  await expect(detail.getByTestId('work-item-epic-of')).toHaveText('Epic: Health checks')
  await expect(detail.getByTestId('work-item-story-tasks').getByRole('button')).toHaveCount(3)
  await expect(detail.getByTestId('work-item-whole-story')).toBeChecked()
  await expect(detail.getByTestId('work-item-here')).toBeChecked()
  await expectNoViolations(window, '[data-testid="work-items-page"]')
  await screenshot(window, 'desktop-1-story')
  const folder = checkout(profile.home, 'specs-demo')
  await answerOpenDialog(app, [folder])
  await detail.getByTestId('work-item-choose-folder').click()
  await detail.getByTestId('work-item-trust-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(detail.getByTestId('work-item-run-story')).toContainText('NEX-6 and NEX-8')
  expect(cloud.callsOf('update_work_item_status').map(args => [args.item, args.status])).toEqual([['NEX-6', 'in_progress'], ['NEX-8', 'in_progress']])
  await screenshot(window, 'desktop-2-story-running')

  // The other task says the same, and the thread's report is said once, on the first of them
  await detail.getByTestId('work-item-story-tasks').getByRole('button', { name: /NEX-6/ }).click()
  await expect(detail.locator('#work-item-title')).toHaveText('Specs demo item 6')
  await expect(detail.getByTestId('work-item-run-story')).toContainText('NEX-6 and NEX-8')
  await expect.poll(() => cloud.comments.map(c => c.key), { timeout: 90_000 }).toEqual(['NEX-6'])
  await detail.getByTestId('work-item-open-thread').click()
  await expect(window.getByTestId('project-panel')).toContainText('NEX-6: A monitor asks whether the service is up')
  await window.getByRole('button', { name: 'Work items', exact: true }).first().click()

  // Dana has a task of the other story: only NEX-10 is suggested, and the whole story says who has the other one
  const writes = () => cloud.callsOf('update_work_item_status').filter(args => args.item === 'NEX-10' || args.item === 'NEX-12').length
  await page.getByTestId('work-item-row-NEX-10').click()
  await expect(detail.getByTestId('work-item-only-this')).toBeChecked()
  await detail.getByTestId('work-item-whole-story').check()
  await detail.getByTestId('work-item-start-thread').click()
  await expect(detail.getByTestId('work-items-problem')).toContainText('Dana is working on this')
  expect(writes()).toBe(0)
  await screenshot(window, 'desktop-3-somebody-else')

  // In the cloud: the web app asks for the workspace and the limit, for the story or for the one task
  await detail.getByTestId('work-item-cloud').check()
  await expect(detail.getByTestId('work-item-start-thread')).toHaveCount(0)
  await expect(detail.getByTestId('work-items-problem')).toHaveCount(0)
  await expectNoViolations(window, '[data-testid="work-item-detail"]')
  await screenshot(window, 'desktop-4-cloud')
  await detail.getByTestId('work-item-start-cloud').click()
  await expect.poll(() => browser.opened().at(-1)).toBe(`${address}/o/acme-dev/specs/NEX/s/health/plan?build=2`)
  await detail.getByTestId('work-item-only-this').check()
  await detail.getByTestId('work-item-start-cloud').click()
  await expect.poll(() => browser.opened().at(-1)).toBe(`${address}/o/acme-dev/specs/items/NEX-10?runInCloud=1`)
  expect(writes()).toBe(0)

  // It started there: the page says so and offers no second start
  cloud.activeRuns.add('NEX-10')
  await page.getByRole('button', { name: 'Refresh' }).click()
  await expect(detail.getByTestId('work-item-cloud-run')).toContainText('An agent works on it · asked for by Dana')
  await expect(detail.getByTestId('work-item-start-thread')).toHaveCount(0)
  await expect(detail.getByTestId('work-item-start-cloud')).toHaveCount(0)
  await screenshot(window, 'desktop-5-in-the-cloud')
  expect(pageErrors).toEqual([])
})

/** Times the cloud answered `list_work_items` (this process's clock, epoch ms). */
function listAnswers(cloud: FakeSpecsCloud): number[] {
  const answeredAt: number[] = []
  const handle = cloud.handle.bind(cloud)
  cloud.handle = async request => {
    const before = cloud.callsOf('list_work_items').length
    const response = await handle(request)
    if (cloud.callsOf('list_work_items').length > before) answeredAt.push(Date.now())
    return response
  }
  return answeredAt
}

test('100 items are on screen within 300 ms of the answer; the open view lists by itself once per 2 minutes, never while hidden (HND-03)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { cloud, address } = served
  const answeredAt = listAnswers(cloud)
  const browser = fakeBrowser(profile.home)
  const { window, pageErrors } = await launch({ env: { ...browser.env, NEXGILE_CLOUD_URL: address } })
  await completeOnboardingWithFakeLlm(window, llm)
  await openSettingsPage(window, 'Account')
  const section = window.getByTestId('cloud-section')
  await section.getByTestId('cloud-sign-in').click()
  await expect(section.getByTestId('cloud-status')).toHaveText(`Signed in as ${ME_EMAIL}`)
  await closeSettings(window)

  const workItems = window.getByRole('button', { name: 'Work items', exact: true }).first()
  await workItems.click()
  const page = window.getByTestId('work-items-page')
  await expect(page.getByTestId('work-items-count')).toHaveText(String(MY_KEYS.length))

  // 88 more open items assigned to the person: 100 (the desktop asks for 100 a page)
  const template = cloud.item('NEX-1')
  for (let i = 1; i <= 100 - MY_KEYS.length; i += 1) {
    cloud.items.push({
      ...template,
      id: `9c0d1e2f-3a4b-4c5d-8e6f-${(5000 + i).toString(16).padStart(12, '0')}`,
      key: `NEX-${100 + i}`,
      title: `Load item ${i}`,
      status: 'ready',
      assignee: ME,
      updatedAt: new Date(Date.UTC(2026, 10, 2, 8, 0, 0) + i * 60_000).toISOString(),
    })
  }

  // Rendering: from the cloud's answer to the 100th row painted (MCP parse and IPC included, so an upper bound)
  const painted = window.evaluate(() => new Promise<number>(resolve => {
    const rows = () => document.querySelectorAll('[data-testid="work-items-page"] [data-testid^="work-item-row-"]').length
    const observer = new MutationObserver(() => {
      if (rows() < 100) return
      observer.disconnect()
      requestAnimationFrame(() => setTimeout(() => resolve(performance.timeOrigin + performance.now()), 0))
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }))
  const answersBefore = answeredAt.length
  await page.getByRole('button', { name: 'Refresh' }).click()
  const paintedAt = await painted
  expect(answeredAt.length).toBeGreaterThan(answersBefore)
  const renderMs = Math.round(paintedAt - answeredAt[answeredAt.length - 1]!)
  console.log(`[HND-03] 100 work items on screen ${renderMs} ms after the cloud's answer`)
  expect(renderMs).toBeLessThan(300)
  await expect(page.getByTestId('work-items-count')).toHaveText('100')

  // The view's own timer on a faked clock: leave the view, fake the window's clock, open it again
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(page).toHaveCount(0)
  await window.clock.install()
  await workItems.click()
  await expect(page.getByTestId('work-items-count')).toHaveText('100')
  await expect.poll(() => cloud.callsOf('list_work_items').length).toBeGreaterThan(0)
  const lists = () => cloud.callsOf('list_work_items').length

  // An item assigned to the person while the view is open (one of the 100 goes to nobody, so the page stays 100)
  cloud.change('NEX-101', { assignee: null })
  cloud.items.push({ ...template, id: '9c0d1e2f-3a4b-4c5d-8e6f-000000002000', key: 'NEX-200', title: 'Assigned while the view is open', status: 'ready', assignee: ME, updatedAt: '2026-11-03T08:00:00.000Z' })

  // Shown: 10 minutes make 5 lists, one per 2 minutes
  let before = lists()
  await window.clock.runFor('10:00')
  await expect.poll(() => lists() - before).toBe(5)
  await window.waitForTimeout(1_000)
  expect(lists() - before).toBe(5)
  // The new item is listed by the view's own timer, and nothing started: no item was claimed
  await expect(page.getByTestId('work-item-row-NEX-200')).toBeVisible()
  await expect(page.getByTestId('work-item-row-NEX-101')).toHaveCount(0)
  expect(cloud.callsOf('update_work_item_status')).toEqual([])

  // Hidden: 10 minutes make none. Under Xvfb a hidden Electron window still reports itself visible (no compositor
  // tells Chromium it is covered), so the page is told it is hidden the way Chromium tells it
  const setVisibility = (state: 'hidden' | 'visible') => window.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value === 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await setVisibility('hidden')
  before = lists()
  await window.clock.runFor('10:00')
  await window.waitForTimeout(1_000)
  expect(lists() - before).toBe(0)

  // Shown again: the next tick lists
  await setVisibility('visible')
  before = lists()
  await window.clock.runFor('02:00')
  await expect.poll(() => lists() - before).toBe(1)
  expect(pageErrors).toEqual([])
})
