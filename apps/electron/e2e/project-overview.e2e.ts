/**
 * THR-18 (issue #159): the Overview.
 *
 * - Rows are grouped by state with the threads that need you first; the filters All, Unread,
 *   Needs you, Errors and Snoozed show correct counts; Mark all as read clears the dots.
 * - Rename… (1 to 80 characters), Pin, Snooze, Color and Export… on a row's menu. Pin, snooze and
 *   color survive an app restart.
 * - Export… writes the thread's facts, its report and its chat to a Markdown file.
 *
 * The fake model plays the coordinator (it starts three threads) and each thread (one finishes
 * with a message, one reports blocked, one reports failed).
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

const JOBS = ['Health check', 'Payments', 'Broken build']
let llm: FakeLlmServer

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Three jobs')) {
    return { toolCalls: JOBS.map(title => ({ name: startThread, arguments: { title, task: `Work on "${title}".` } })) }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn | undefined {
  const brief = lastUserText(body)
  const afterTool = lastMessageRole(body) === 'tool'
  if (brief.includes('"Health check"')) return { content: 'Added GET /health; bun test passes.' }
  for (const [title, outcome, summary] of [
    ['Payments', 'blocked', 'Needs the STRIPE_KEY secret.'],
    ['Broken build', 'failed', 'The module it names does not exist.'],
  ] as const) {
    if (!brief.includes(`"${title}"`)) continue
    if (afterTool) return { content: 'Reported.' }
    return { toolCalls: [{ name: report, arguments: { outcome, summary, did: `Looked into "${title}".`, ...(outcome === 'blocked' ? { waits_on: 'The STRIPE_KEY secret' } : {}) } }] }
  }
  return undefined
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

const answerSaveDialog = (app: ElectronApplication, filePath: string) =>
  app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
  }, filePath)

/** New project from a git folder, the first look off, the folder trusted: threads can run. */
async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 }))
  const folder = join(home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: 'New project' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
}

const tab = (window: Page, name: string) => window.getByTestId('project-tabs').getByRole('button', { name, exact: true })
const row = (window: Page, title: string) => window.getByTestId('project-overview').locator('li[data-thread-id]').filter({ hasText: title })
const filter = (window: Page, name: string) => window.getByTestId('overview-filters').locator(`[data-filter="${name}"]`)

async function expectCounts(window: Page, counts: Record<string, number>): Promise<void> {
  for (const [name, count] of Object.entries(counts)) await expect(filter(window, name)).toHaveAttribute('data-count', String(count))
}

async function menu(window: Page, title: string, item: string): Promise<void> {
  await row(window, title).getByTestId('overview-row-menu').click()
  await window.getByTestId(item).click()
}

async function subMenu(window: Page, title: string, trigger: string, item: string): Promise<void> {
  await row(window, title).getByTestId('overview-row-menu').click()
  await window.getByTestId(trigger).hover()
  await window.getByTestId(item).click()
}

test('the Overview: counts, groups, Rename, Pin, Snooze, Color and Export, and the marks survive a restart (THR-18)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const first = await launch()
  let window = first.window
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(first.app, window, profile.home)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Three jobs, please.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-report"]')).toHaveCount(3, { timeout: 60_000 })

  // Grouped by state, what needs you first; every thread that reported is unread.
  await tab(window, 'Overview').click()
  await expect(window.locator('[data-overview-group]')).toHaveCount(3)
  await expect(window.locator('[data-overview-group]').evaluateAll(els => els.map(e => e.getAttribute('data-overview-group'))))
    .resolves.toEqual(['blocked', 'failed', 'finished'])
  await expectCounts(window, { all: 3, unread: 3, needs_you: 2, errors: 1, snoozed: 0 })
  await expect(row(window, 'Payments').getByTestId('overview-row-reason')).toHaveText('The STRIPE_KEY secret')
  await expect(row(window, 'Health check').getByTestId('overview-unread-dot')).toBeVisible()
  await screenshot(window, 'thr18-1-overview')

  // Filters show their rows.
  await filter(window, 'errors').click()
  await expect(window.getByTestId('project-overview').locator('li[data-thread-id]')).toHaveCount(1)
  await expect(row(window, 'Broken build')).toBeVisible()
  await filter(window, 'all').click()

  // Pin: on top, under Pinned.
  await menu(window, 'Health check', 'overview-menu-pin')
  await expect(window.locator('[data-overview-group]').first()).toHaveAttribute('data-overview-group', 'pinned')
  await expect(window.locator('[data-overview-group="pinned"]')).toContainText('Health check')
  await expect(row(window, 'Health check').getByTestId('overview-pin-mark')).toBeVisible()

  // Color: a stripe on the row and on the card, read as "Color: Blue".
  await subMenu(window, 'Payments', 'overview-menu-color', 'overview-color-blue')
  await expect(row(window, 'Payments').getByRole('img', { name: 'Color: Blue' })).toBeVisible()

  // Rename: an empty title is refused with the reference's words; Enter saves a good one.
  await menu(window, 'Broken build', 'overview-menu-rename')
  const rename = window.getByTestId('overview-rename-input')
  await rename.fill('   ')
  await rename.press('Enter')
  await expect(window.getByTestId('overview-rename-error')).toHaveText("A thread's title needs 1 to 80 characters.")
  await rename.fill('Fix the build')
  await rename.press('Enter')
  await expect(row(window, 'Fix the build')).toBeVisible()
  await screenshot(window, 'thr18-2-pin-color-rename')

  // Snooze until it needs me: it leaves All and Needs you, and shows under Snoozed.
  await subMenu(window, 'Payments', 'overview-menu-snooze', 'overview-snooze-needed')
  await expectCounts(window, { all: 2, needs_you: 1, snoozed: 1 })
  await filter(window, 'snoozed').click()
  await expect(row(window, 'Payments').getByTestId('overview-row-snoozed')).toHaveText('Snoozed until it needs you')
  await screenshot(window, 'thr18-3-snoozed')
  await filter(window, 'all').click()

  // Mark all as read clears the dots the list shows.
  await window.getByTestId('overview-mark-all-read').click()
  await expectCounts(window, { unread: 0 })
  await expect(window.getByTestId('overview-unread-dot')).toHaveCount(0)

  // Export… writes the thread's facts, its report and its chat.
  const file = join(profile.home, 'health-check.md')
  await answerSaveDialog(first.app, file)
  await menu(window, 'Health check', 'overview-menu-export')
  await expect.poll(() => { try { return readFileSync(file, 'utf-8') } catch { return '' } }).toContain('# Health check')
  const exported = readFileSync(file, 'utf-8')
  expect(exported).toContain('- **Project:** shop')
  expect(exported).toContain('- **State:** Finished')
  expect(exported).toContain('## Task\n\nWork on "Health check".')
  expect(exported).toContain('**Summary:** Added GET /health; bun test passes.')
  expect(exported).toMatch(/## Chat\n[\s\S]*### You[\s\S]*Work on "Health check"[\s\S]*Added GET \/health; bun test passes\./)

  // The card in the project chat has the color and the new title.
  await tab(window, 'Chat').click()
  await expect(window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Payments' }).getByRole('img', { name: 'Color: Blue' })).toBeVisible()
  await expect(window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Fix the build' })).toBeVisible()

  // Restart: pin, color and snooze are still there.
  await first.app.close()
  const second = await launch()
  window = second.window
  await window.getByRole('button', { name: 'Projects', exact: true }).first().click()
  await window.getByRole('button', { name: /^shop [A-Z][a-z]{2} \d/ }).click()
  await tab(window, 'Overview').click()
  await expect(window.locator('[data-overview-group]').first()).toHaveAttribute('data-overview-group', 'pinned')
  await expect(window.locator('[data-overview-group="pinned"]')).toContainText('Health check')
  await expectCounts(window, { all: 2, unread: 0, needs_you: 1, errors: 1, snoozed: 1 })
  await filter(window, 'snoozed').click()
  await expect(row(window, 'Payments').getByRole('img', { name: 'Color: Blue' })).toBeVisible()
  await screenshot(window, 'thr18-4-after-restart')

  // Unsnooze brings it back at once.
  await menu(window, 'Payments', 'overview-menu-unsnooze')
  await expectCounts(window, { all: 3, needs_you: 2, snoozed: 0 })
  expect(first.pageErrors).toEqual([])
  expect(second.pageErrors).toEqual([])
})
