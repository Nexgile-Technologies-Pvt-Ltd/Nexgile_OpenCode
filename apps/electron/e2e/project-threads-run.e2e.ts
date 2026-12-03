/**
 * THR-04 (issue #145): threads run.
 *
 * - With Threads at once 3, the 4th thread shows Queued and starts when one stops.
 * - A report appears under its card with Finished / Blocked / Failed / Stopped.
 * - "Answer it in Chat mode" runs the thread in Chat.
 *
 * The fake model plays the coordinator (it calls start_thread) and each thread (it calls
 * report_to_project, or holds its turn open until it is stopped). The coordinator starts at most
 * three threads for one message (THR-08), so the 4th comes from a second message.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startThreadsWithoutAsking } from './support/project-page'

const WORK = ['Stop me', 'Blocked one', 'Failed one', 'Fourth']
let llm: FakeLlmServer

/** The person's message a coordinator wake is for, if any. */
function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const event = wokenFor(body)
  if (lastUserText(body).includes('source="thread"') && !event) return { content: 'NO_REPLY' }
  const start = (titles: readonly string[]): FakeTurn => ({ toolCalls: titles.map(title => ({ name: startThread, arguments: { title, task: `Work on "${title}".` } })) })
  if (event.includes('Three jobs')) return start(WORK.slice(0, 3))
  if (event.includes('One more job')) return start(WORK.slice(3))
  if (event.includes('Answer it in Chat mode')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Read the README', task: 'Say what the README says. Change nothing.', mode: 'chat' } }] }
  }
  return undefined
}

function thread(body: any, report: string): FakeTurn | undefined {
  const brief = lastUserText(body)
  const afterTool = lastMessageRole(body) === 'tool'
  if (brief.includes('"Stop me"')) return { content: 'Working on it…', delayMs: 120_000 }
  for (const [title, outcome, summary] of [
    ['Blocked one', 'blocked', 'Needs the STRIPE_KEY secret.'],
    ['Failed one', 'failed', 'The module it names does not exist.'],
    ['Fourth', 'finished', 'The fourth job is done.'],
  ] as const) {
    if (!brief.includes(`"${title}"`)) continue
    if (afterTool) return { content: 'Reported.' }
    return {
      toolCalls: [{ name: report, arguments: { outcome, summary, did: `Looked into "${title}".`, ...(outcome === 'blocked' ? { waits_on: 'The STRIPE_KEY secret' } : {}) } }],
      delayMs: title === 'Fourth' ? 0 : 20_000,
    }
  }
  // A thread that ends its turn without report_to_project is Blocked (#343), so it reports what the README says
  if (brief.includes('"Read the README"')) {
    if (afterTool) return { content: 'The README says: # shop.' }
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The README says: # shop.', did: 'Read the README.' } }] }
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

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** New project from a git folder, the first look off, the folder trusted: threads can run. */
async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 }))
  const folder = join(home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await startThreadsWithoutAsking(window)
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const card = (window: Page, title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
/** The report right under a thread's card. */
const reportUnder = (window: Page, title: string) =>
  window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title }).locator('xpath=following-sibling::li[1]')

test('with Threads at once 3 the 4th thread is Queued and starts when one stops; each report shows under its card (THR-04)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'Three jobs, please.')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(3)
  for (const title of ['Stop me', 'Blocked one', 'Failed one']) await expect(card(window, title).locator('[data-thread-state]')).toHaveText('Working')
  await send(window, 'One more job, please.')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(4)
  for (const title of ['Stop me', 'Blocked one', 'Failed one']) await expect(card(window, title).locator('[data-thread-state]')).toHaveText('Working')
  await expect(card(window, 'Fourth').locator('[data-thread-state]')).toHaveText('Queued')
  await screenshot(window, 'thr04-1-fourth-queued')

  // Stop one: its report says Stopped, and the 4th starts (and reports Finished).
  await card(window, 'Stop me').getByTestId('thread-stop').click()
  await expect(reportUnder(window, 'Stop me')).toHaveAttribute('data-chat-kind', 'thread-report')
  await expect(reportUnder(window, 'Stop me')).toHaveAttribute('data-outcome', 'stopped')
  await expect(card(window, 'Stop me').locator('[data-thread-state]')).toHaveText('Stopped')
  await expect(reportUnder(window, 'Fourth')).toHaveAttribute('data-outcome', 'finished')
  await expect(reportUnder(window, 'Fourth')).toContainText('Finished')
  await expect(reportUnder(window, 'Fourth')).toContainText('The fourth job is done.')

  // The other two report Blocked and Failed, each under its card.
  await expect(reportUnder(window, 'Blocked one')).toHaveAttribute('data-outcome', 'blocked', { timeout: 30_000 })
  await expect(reportUnder(window, 'Blocked one')).toContainText('Needs the STRIPE_KEY secret.')
  await expect(reportUnder(window, 'Blocked one')).toContainText('Waits on: The STRIPE_KEY secret')
  await expect(reportUnder(window, 'Failed one')).toHaveAttribute('data-outcome', 'failed', { timeout: 30_000 })
  for (const [title, label] of [['Stop me', 'Stopped'], ['Blocked one', 'Blocked'], ['Failed one', 'Failed'], ['Fourth', 'Finished']]) {
    await expect(reportUnder(window, title!)).toContainText(label!)
  }
  await expect(window.locator('[data-chat-kind="thread-card"] [data-testid="thread-stop"]')).toHaveCount(0)
  await screenshot(window, 'thr04-2-reports')
  expect(pageErrors).toEqual([])
})

test('"Answer it in Chat mode" runs the thread in Chat (THR-04)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'What does the README say? Answer it in Chat mode.')
  await expect(card(window, 'Read the README')).toContainText('Chat mode')
  await expect(reportUnder(window, 'Read the README')).toHaveAttribute('data-outcome', 'finished')
  await expect(reportUnder(window, 'Read the README')).toContainText('The README says: # shop.')
  await screenshot(window, 'thr04-3-chat-mode')

  // The thread ran in Chat: its requests offered no tool that writes or edits a file.
  const threadRequests = llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/))
  expect(threadRequests.length).toBeGreaterThan(0)
  for (const r of threadRequests) {
    expect(offeredToolName(r.body, /^(write|edit|multi_edit|bash)$/i)).toBeUndefined()
  }
  expect(pageErrors).toEqual([])
})
