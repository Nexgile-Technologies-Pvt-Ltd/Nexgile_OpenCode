/**
 * THR-23 (issue #164): around the app's life.
 *
 * - Quitting the app while a thread works and opening it again: the thread shows "Stopped when
 *   the app closed", the line above the chat says so with Resume all, the coordinator starts no
 *   request for it, and Resume all carries the thread on from where it stopped.
 * - Pause in the thread pane stops the project (the thread: Stopped: the project is paused) and
 *   Resume project starts it again; the thread's own Resume then carries it on.
 * - With the project's page not on screen, the coordinator's post is a notification that opens
 *   the project.
 * - A second window shows the project read-only ("Running in another window"): its box sends
 *   nothing, until the first window closes.
 *
 * The fake model plays the coordinator (start_thread) and the thread, whose turns are held open
 * until the test lets them go.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { closeProjectPanel, startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer
/** The coordinator's requests, as the last user text of each. */
let coordinatorWakes: string[] = []
/** What each of the thread's turns was sent. */
let threadMessages: string[] = []
let finish: () => void = () => {}
let finished: Promise<void> = Promise.resolve()

const NEVER = new Promise<void>(() => {})

function coordinator(body: any, startThread: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'Started the long job.' }
  const text = lastUserText(body)
  coordinatorWakes.push(text)
  const person = text.lastIndexOf('<event source="person"')
  if (person >= 0 && text.slice(person).includes('Start the long job')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Long job', task: 'Do the long job.' } }] }
  }
  if (text.includes('"Long job"') && text.includes('reported finished')) return { content: 'The long job is done.' }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string): FakeTurn {
  if (lastMessageRole(body) === 'tool') return { content: 'Long job done.' }
  const text = lastUserText(body)
  threadMessages.push(text)
  // After Pause, its Resume: it reports finished once the test lets it (a turn that ends without
  // report_to_project is Blocked, #343).
  if (text.includes('The project was paused while you were working')) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Long job done.', did: 'Did the long job.' } }], holdUntil: finished }
  }
  // The first turn, and the one Resume all carries on: held until the app closes or Pause stops it.
  return { content: 'Still working.', holdUntil: NEVER }
}

test.beforeEach(async () => {
  coordinatorWakes = []
  threadMessages = []
  finished = new Promise<void>(resolve => { finish = resolve })
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report)
      return undefined
    },
  })
})

test.afterEach(async () => {
  finish()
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

/** A new project on a plain folder (threads work in the folder), the first look off, the folder trusted. */
async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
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

/** Opens the project "shop" from the Projects page. */
async function openShop(window: Page): Promise<void> {
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByTestId('project-card').filter({ hasText: 'shop' }).click()
  // A fresh window opens a project on its Sessions tab.
  await closeProjectPanel(window)
  await expect(window.getByTestId('project-chat')).toBeVisible()
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const card = (window: Page) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Long job' })
const recentNotifications = (app: ElectronApplication) =>
  app.evaluate(() => ((globalThis as { __nexgileRecentNotifications?: Array<{ title: string; body: string; projectSlug?: string; shown: boolean }> }).__nexgileRecentNotifications ?? []).map(n => ({ ...n })))

test('quitting the app mid-thread and reopening resumes the thread; Pause in the pane; a notification (THR-23)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  await readyProject(first.app, first.window, profile.home)

  await send(first.window, 'Start the long job, please.')
  await expect(card(first.window).locator('[data-thread-state]')).toHaveText('Working', { timeout: 60_000 })
  await expect.poll(() => threadMessages.length, { timeout: 60_000 }).toBe(1)
  expect(threadMessages[0]).toContain('Do the long job.')
  await screenshot(first.window, 'thr23-1-working')

  // ── Quit while it works ──
  await first.app.close()
  const wakesBefore = coordinatorWakes.length
  const { app, window, pageErrors } = await launch()
  await openShop(window)
  await expect(card(window).locator('[data-thread-state]')).toHaveText('Stopped when Nexgile Code stopped', { timeout: 30_000 })
  await expect(window.getByTestId('project-app-closed')).toHaveText(/1 thread stopped when Nexgile Code stopped\./)
  await expect(card(window).getByTestId('thread-resume-line')).toContainText('Stopped when Nexgile Code stopped, before it reported.')
  await screenshot(window, 'thr23-2-stopped-when-the-app-closed')
  // The coordinator starts no request for it.
  await window.waitForTimeout(1_500)
  expect(coordinatorWakes.length).toBe(wakesBefore)

  // ── Resume all: it carries on from where it stopped ──
  await window.getByTestId('project-resume-all').click()
  await expect(card(window).locator('[data-thread-state]')).toHaveText('Working', { timeout: 30_000 })
  await expect(window.getByTestId('project-app-closed')).toHaveCount(0)
  await expect.poll(() => threadMessages.length, { timeout: 60_000 }).toBe(2)
  expect(threadMessages[1]).toContain('The app closed while you were working, before you reported')
  expect(threadMessages[1]).toContain('Carry on from where you stopped')

  // ── Pause in the pane, then Resume project ──
  await card(window).getByTestId('thread-card-open').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  // The project's Pause and Resume are in the pane's More actions
  await pane.getByTestId('thread-pane-more').click()
  await window.getByTestId('thread-pane-pause-project').click()
  await expect(pane.locator('[data-thread-state]')).toHaveText('Stopped by the pause', { timeout: 30_000 })
  await pane.getByTestId('thread-pane-more').click()
  await expect(window.getByTestId('thread-pane-resume-project')).toBeVisible()
  await screenshot(window, 'thr23-3-paused-from-the-pane')
  await window.getByTestId('thread-pane-resume-project').click()
  // The menu opened before the pane knows of the resuming can close under the pointer: opened again then
  await expect(async () => {
    if (!await window.getByTestId('thread-pane-pause-project').isVisible()) await pane.getByTestId('thread-pane-more').click()
    await expect(window.getByTestId('thread-pane-pause-project')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await window.keyboard.press('Escape')
  // The coordinator is not woken for it: with the person's next message it reads that the thread stopped when the app closed.
  expect(coordinatorWakes.length).toBe(wakesBefore)
  await send(window, 'How is it going?')
  await expect.poll(() => coordinatorWakes.slice(wakesBefore).join('\n'), { timeout: 60_000 }).toContain('Stopped when Nexgile Code stopped, before reporting: "Long job"')

  // The thread's own Resume carries it on.
  await pane.getByTestId('thread-resume').click()
  await expect(pane.locator('[data-thread-state]')).toHaveText('Working', { timeout: 30_000 })
  await expect.poll(() => threadMessages.at(-1) ?? '', { timeout: 60_000 }).toContain('The project was paused while you were working')
  await closeProjectPanel(window)

  // ── Away from the project's page, the coordinator's post is a notification ──
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await expect(window.getByTestId('project-chat')).toHaveCount(0)
  finish()
  await expect.poll(async () => (await recentNotifications(app)).find(n => n.body.includes('The coordinator posted in the workstream chat: The long job is done.')), { timeout: 90_000 })
    .toMatchObject({ title: 'shop', projectSlug: 'shop' })
  await openShop(window)
  await expect(card(window).locator('[data-thread-state]')).toHaveText('Finished')
  await expect(window.getByTestId('project-chat')).toContainText('The long job is done.')
  await screenshot(window, 'thr23-4-finished')
  expect(pageErrors).toEqual([])
})

test('a second window shows the project read-only until the first closes (THR-23)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)
  await expect(window.getByTestId('project-running-elsewhere')).toHaveCount(0)

  // A second window of the same workspace (New Window), on the same project.
  const opened = app.waitForEvent('window')
  await window.evaluate(() => (window as unknown as { electronAPI: { menuNewWindow(): Promise<void> } }).electronAPI.menuNewWindow())
  const second = await opened
  await second.waitForLoadState('domcontentloaded')
  await openShop(second)
  await expect(second.getByTestId('project-running-elsewhere')).toHaveText('Running in another window: this window shows the workstream read-only until that window closes.')
  const box = second.getByTestId('project-chat-input')
  await expect(box).toBeDisabled()
  await expect(box).toHaveAttribute('placeholder', 'This workstream is running in another window. Nothing typed here is sent.')
  // Nothing sent from here reaches the project.
  const refused = await second.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    try {
      await api.threads.sendMessage(workspace.id, 'shop', 'Hello from the second window')
      return 'sent'
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  expect(refused).toContain('This project is running in another window.')
  await screenshot(second, 'thr23-5-second-window-read-only')
  // The first window still runs it.
  await expect(window.getByTestId('project-chat-input')).toBeEnabled()

  // The first window closes: the second takes the project over.
  await window.evaluate(() => window.close())
  await expect(second.getByTestId('project-running-elsewhere')).toHaveCount(0, { timeout: 30_000 })
  await expect(box).toBeEnabled()
  await screenshot(second, 'thr23-6-second-window-runs-it')
  expect(pageErrors).toEqual([])
})
