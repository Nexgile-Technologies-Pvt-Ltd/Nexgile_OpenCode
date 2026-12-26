/**
 * THR-09 (issue #150): in the project chat,
 *
 * - **Edit** resends the person's message to the coordinator, marked edited; an empty edit is refused.
 *   **Delete** asks first and leaves "This message was deleted."
 * - `/btw` answers in a side pane and changes nothing (no chat entry, the coordinator never wakes).
 * - A coordinator silent for 5 minutes (shortened here) shows **Restart**, which hands what it was
 *   answering to a fresh coordinator chat.
 *
 * The fake model plays the coordinator (it answers in words) and the side question.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, systemPromptText, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

const SIDE_MARKER = 'You answer side questions the person asks about their project'
let llm: FakeLlmServer
let slowFirst = 0

function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

function coordinator(body: any): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const event = wokenFor(body)
  if (event.includes('Take your time') && slowFirst++ === 0) return { content: 'Still thinking…', delayMs: 120_000 }
  if (event.includes('Take your time')) return { content: 'Answered by the fresh chat.' }
  if (event.includes('edited="true"') && event.includes('signup')) return { content: 'Noted: the signup bug (edited).' }
  if (event.includes('login')) return { content: 'Noted: the login bug.' }
  if (event) return { content: 'Noted.' }
  return { content: 'NO_REPLY' }
}

test.beforeEach(async () => {
  slowFirst = 0
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      if (systemPromptText(body).includes(SIDE_MARKER)) return { content: 'No thread has touched the login code yet.' }
      if (offeredToolName(body, /start_thread$/)) return coordinator(body)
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

async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await answerOpenDialog(app, [folder])
  await window.getByRole('dialog').getByRole('button', { name: /^Use an existing folder/ }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Choose folder…' }).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const coordinatorRequests = () => llm.requests.filter(r => offeredToolName(r.body, /start_thread$/)).length
const coordinatorReplies = (window: Page) => window.locator('[data-chat-kind="coordinator"]')

test('Edit resends a message marked edited, an empty edit is refused, Delete asks first; /btw changes nothing (THR-09)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'Fix the login bug')
  await expect(coordinatorReplies(window).last()).toContainText('Noted: the login bug.')
  const message = window.locator('[data-chat-kind="user"]').first()

  // Edit: Esc leaves it as it was; an empty edit is refused; Enter resends it, marked edited.
  await message.hover()
  await message.getByTestId('chat-message-edit').click()
  const box = window.getByTestId('chat-edit-input')
  await expect(box).toHaveValue('Fix the login bug')
  await box.press('Escape')
  await expect(box).toHaveCount(0)
  // The keyboard goes on where it was, not at the top of the window
  await expect(message.getByTestId('chat-message-edit')).toBeFocused()
  await message.hover()
  await message.getByTestId('chat-message-edit').click()
  await box.fill('   ')
  await box.press('Enter')
  await expect(window.getByTestId('chat-edit-refusal')).toHaveText('A message needs words or a file. To remove it, delete it instead.')
  await screenshot(window, 'thr09-1-empty-edit-refused')
  await box.fill('Fix the signup bug')
  await box.press('Enter')
  await expect(box).toHaveCount(0)
  await expect(message).toContainText('Fix the signup bug')
  await expect(message.getByTestId('chat-message-edited')).toContainText('edited')
  await expect(coordinatorReplies(window).last()).toContainText('Noted: the signup bug (edited).')
  const editedWake = llm.requests.filter(r => offeredToolName(r.body, /start_thread$/) && lastMessageRole(r.body) === 'user').at(-1)!
  expect(wokenFor(editedWake.body)).toContain('edited="true"')
  expect(await window.locator('[data-chat-kind="user"]').count()).toBe(1)
  await screenshot(window, 'thr09-2-edited')

  // /btw: answered in the side pane; no chat entry, and the coordinator is not woken.
  const before = coordinatorRequests()
  const entriesBefore = await window.locator('[data-testid="project-chat-entries"] > li').count()
  await send(window, '/btw which threads touched the login code?')
  const pane = window.getByTestId('project-side-pane')
  await expect(pane).toBeVisible()
  await expect(pane.locator('[data-side-exchange]').first()).toContainText('which threads touched the login code?')
  await expect(pane.getByTestId('project-side-answer')).toContainText('No thread has touched the login code yet.')
  await screenshot(window, 'thr09-3-btw')
  expect(await window.locator('[data-testid="project-chat-entries"] > li').count()).toBe(entriesBefore)
  expect(coordinatorRequests()).toBe(before)
  // Closed and opened again with a bare /btw: the earlier side question is still there.
  await pane.getByTestId('project-side-close').click()
  await expect(pane).toHaveCount(0)
  // `/btw` is offered in the / menu: Enter picks it, Enter again opens the pane.
  const input = window.getByTestId('project-chat-input')
  await input.fill('/bt')
  await expect(window.getByTestId('project-chat-commands').locator('[data-command="btw"]')).toBeVisible()
  await input.press('Enter')
  await expect(input).toHaveValue('/btw ')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(window.getByTestId('project-side-answer')).toContainText('No thread has touched the login code yet.')

  // Delete asks first, then leaves its place.
  await message.hover()
  await message.getByTestId('chat-message-delete').click()
  await expect(window.getByTestId('chat-delete-confirm')).toBeVisible()
  // Esc keeps the message, and the keyboard is back on Delete
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('chat-delete-confirm')).toHaveCount(0)
  await expect(message.getByTestId('chat-message-delete')).toBeFocused()
  await window.keyboard.press('Enter')
  await window.getByTestId('chat-delete-confirm-yes').click()
  await expect(window.locator('[data-chat-kind="user"][data-deleted="true"]')).toHaveText('This message was deleted.')
  await screenshot(window, 'thr09-4-deleted')
  expect(pageErrors).toEqual([])
})

test('a coordinator silent for 5 minutes shows Restart, and the fresh chat answers (THR-09)', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch({ env: { NEXGILE_COORDINATOR_SILENT_MS: '3000' } })
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'Take your time with this one')
  await expect(window.getByTestId('project-chat-working')).toBeVisible()
  const silent = window.getByTestId('project-chat-silent')
  await expect(silent).toContainText("The coordinator hasn't responded in over 5 minutes", { timeout: 20_000 })
  await screenshot(window, 'thr09-5-silent')
  // On a busy machine the coordinator starts after the silence is up: a restart before its first request would leave the slow answer to the fresh chat.
  await expect.poll(() => slowFirst, { timeout: 60_000 }).toBe(1)
  await silent.getByTestId('project-chat-restart').click()
  await expect(window.locator('[data-chat-kind="coordinator-restarted"]')).toBeVisible()
  await expect(coordinatorReplies(window).last()).toContainText('Answered by the fresh chat.', { timeout: 30_000 })
  await expect(silent).toHaveCount(0)
  await screenshot(window, 'thr09-6-restarted')
  expect(pageErrors).toEqual([])
})
