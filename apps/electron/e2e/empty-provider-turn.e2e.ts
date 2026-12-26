/**
 * ART-62 (#304): a provider turn that brings nothing back is never a silent finished turn.
 *
 * In the live run of 23 Nov 2026 a flowchart request ended in 7 s with no reply and no tool call,
 * and the chat looked finished. Now:
 * - chat: an empty stream ends in "No reply from the model" with Retry; a connection the provider
 *   drops (a TLS handshake that fails, a reset) ends, after the agent's own retries, in an error
 *   with Retry too. Retry asks again and the answer comes.
 * - project chat: the coordinator's empty turn is "could not answer" with Retry.
 * - threads: a thread's empty turn shows the error with Retry in its chat, and the thread tries
 *   again by itself (THR-24) and finishes.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { sendMessage, setUpCustomEndpoint, visible } from './support/custom-endpoint'
import { completeOnboardingWithFakeLlm, transcriptMessage } from './support/setup'
import { startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer
test.afterEach(async () => { await llm?.close() })

async function screenshot(window: Page, name: string): Promise<void> {
  await window.screenshot({ path: test.info().outputPath(`${name}.png`) })
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

for (const failure of ['empty', 'drop'] as const) {
  test(`chat: a provider turn that ${failure === 'empty' ? 'streams nothing' : 'drops the connection'} ends in an error with Retry`, async ({ launch }) => {
    test.setTimeout(240_000)
    let failing = false
    llm = await startFakeLlmServer({
      reply: 'The refund flowchart is ready.',
      respond: () => (failing ? (failure === 'empty' ? { content: '' } : { drop: true }) : undefined),
    })
    const { window, pageErrors } = await launch()
    await setUpCustomEndpoint(window, llm.baseUrl)
    failing = true
    await sendMessage(window, 'Draw a flowchart of our refund process')

    const retry = visible(window.getByRole('button', { name: 'Retry', exact: true }))
    await expect(retry).toHaveCount(1, { timeout: 150_000 })
    if (failure === 'empty') {
      await expect(window.getByText('No reply from the model', { exact: true })).toBeVisible()
      await expect(window.getByText('The model ended its turn without a reply or a step. Retry to ask again.')).toBeVisible()
    }
    await screenshot(window, `chat-${failure}-error`)

    failing = false
    await retry.first().click()
    await expect(transcriptMessage(window, 'The refund flowchart is ready.')).toBeVisible({ timeout: 60_000 })
    await expect(retry).toHaveCount(0)
    expect(pageErrors).toEqual([])
  })
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** A project on a trusted git folder, first look off; opens on its chat. */
async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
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

/** The person's message the coordinator's wake is for. */
function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

test('project chat and threads: an empty turn says so with Retry; a thread tries again by itself', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  let coordinatorEmpty = 1
  let threadEmpty = 1
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body): FakeTurn | undefined => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) {
        const event = wokenFor(body)
        if (event.includes('What does this project do?')) {
          if (coordinatorEmpty > 0) { coordinatorEmpty--; return { content: '' } }
          return { content: 'A small shop.' }
        }
        if (event.includes('Add a health endpoint')) {
          if (lastMessageRole(body) === 'user') return { toolCalls: [{ name: startThread, arguments: { title: 'Add a health endpoint', task: 'Add GET /health.' } }] }
        }
        return { content: 'NO_REPLY' }
      }
      const report = offeredToolName(body, /report_to_project$/)
      if (report) {
        if (threadEmpty > 0) { threadEmpty--; return { content: '' } }
        if (lastMessageRole(body) === 'tool') return { content: 'Reported.' }
        return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'GET /health answers 200.', did: 'Added the route.' } }] }
      }
      return undefined
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  // Project chat: the coordinator's empty turn could not answer, with Retry
  await send(window, 'What does this project do?')
  const failed = window.locator('[data-chat-kind="coordinator-failed"]')
  await expect(failed).toContainText('The coordinator could not answer: No reply from the model: The model ended its turn without a reply or a step.', { timeout: 60_000 })
  await screenshot(window, 'project-chat-empty')
  await window.getByTestId('coordinator-retry').click()
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText('A small shop.', { timeout: 60_000 })
  await expect(window.getByTestId('coordinator-retry')).toHaveCount(0)

  // Threads: the thread's first turn is empty; its chat shows the error with Retry, and it tries again
  await send(window, 'Add a health endpoint')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Add a health endpoint' })
  await expect(card).toHaveCount(1, { timeout: 60_000 })
  await expect.poll(() => threadEmpty, { timeout: 60_000 }).toBe(0)
  await card.locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-pane')
  await expect(pane.getByText('No reply from the model', { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(visible(pane.getByRole('button', { name: 'Retry', exact: true }))).toHaveCount(1)
  await screenshot(window, 'thread-empty')
  await expect(pane.locator('[data-thread-state]').first()).toHaveText('Finished', { timeout: 90_000 })
  expect(pageErrors).toEqual([])
})
