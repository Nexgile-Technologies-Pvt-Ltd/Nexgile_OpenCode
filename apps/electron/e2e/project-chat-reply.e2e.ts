/**
 * Reply to a message in a project's Workstream chat:
 *
 * - **Reply** under the coordinator's reply (on hover) or over words selected in it, and under the
 *   person's own message, puts "Replying to …" above the box; X or Esc cancels it.
 * - The sent message shows the quote; the coordinator's wake says which message it answers, the
 *   quoted words marked as not the person's.
 * - A click on a quote brings the original into view; an original deleted since says so.
 * - Deleting the message a pending reply answers takes the bar away.
 *
 * The fake model plays the coordinator.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

const OPTIONS = 'Two ways: a REST API with Express, or a GraphQL server with Apollo.'
let llm: FakeLlmServer

function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

function coordinator(body: any): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const event = wokenFor(body)
  if (event.includes('Go with this one')) return { content: 'Going with the one you picked.' }
  if (event.includes('Only this part')) return { content: 'Noted, just that part.' }
  if (event.includes('Build an API')) return { content: OPTIONS }
  if (event) return { content: 'Noted.' }
  return { content: 'NO_REPLY' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => (offeredToolName(body, /start_thread$/) ? coordinator(body) : undefined),
  })
})

test.afterEach(async () => {
  await llm.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** With E2E_SCREENSHOT_DIR set: the window in the light theme and in the dark one, back to light after. */
async function screenshot(app: ElectronApplication, window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (!dir) return
  for (const theme of ['light', 'dark'] as const) {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
    await window.waitForTimeout(300)
    await window.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
}

async function readyProject(app: ElectronApplication, window: Page, home: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  const folder = join(home, 'code', 'api')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# api\n')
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

/** Selects `words` inside `scope` with the mouse, as a person drags over them. */
async function dragSelect(window: Page, scope: Locator, words: string): Promise<void> {
  const box = await scope.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + wanted.length)
      const rect = range.getBoundingClientRect()
      return { left: rect.left, right: rect.right, y: rect.top + rect.height / 2 }
    }
    return null
  }, words)
  if (!box) throw new Error(`"${words}" is not on screen`)
  await window.mouse.move(box.left + 1, box.y)
  await window.mouse.down()
  await window.mouse.move(box.right - 1, box.y, { steps: 8 })
  await window.mouse.up()
}

const wakeFor = (words: string) => [...llm.requests].reverse().find(r => offeredToolName(r.body, /start_thread$/) && wokenFor(r.body).includes(words))

test("replies to the coordinator's message, to part of it and to the person's own; the coordinator reads which", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'Build an API for the shop')
  const answer = window.locator('[data-chat-kind="coordinator"]').filter({ hasText: OPTIONS })
  await expect(answer).toBeVisible({ timeout: 60_000 })

  // Reply under the coordinator's message (shown on hover)
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  const bar = window.getByTestId('reply-composer-bar')
  await expect(bar).toContainText('Replying to Coordinator')
  await expect(window.getByTestId('reply-composer-preview')).toHaveText(OPTIONS)
  await expect(window.getByTestId('project-chat-input')).toBeFocused()
  await screenshot(app, window, 'workstream-reply-1-bar')

  // Esc and X cancel it
  await window.getByTestId('project-chat-input').press('Escape')
  await expect(bar).toHaveCount(0)
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await window.getByTestId('reply-composer-cancel').click()
  await expect(bar).toHaveCount(0)

  // Reply and send: the quote is on the message, and the wake names the message it answers
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await send(window, 'Go with this one')
  await expect(bar).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="coordinator"]').filter({ hasText: 'Going with the one you picked.' })).toBeVisible({ timeout: 60_000 })
  const sent = window.locator('[data-chat-kind="user"]').filter({ hasText: 'Go with this one' })
  await expect(sent.getByTestId('reply-quote')).toContainText('Coordinator')
  await expect(sent.getByTestId('reply-quote')).toContainText(OPTIONS)
  const wake = wokenFor(wakeFor('Go with this one')!.body)
  expect(wake).toContain(`Go with this one\n[This is a reply to your earlier message in the project chat (entry="`)
  expect(wake).toContain(`> ${OPTIONS}`)
  await screenshot(app, window, 'workstream-reply-2-sent')

  // Selecting words in the coordinator's message offers Reply over them, quoting just those
  await dragSelect(window, answer, 'a GraphQL server with Apollo')
  await expect(answer.getByTestId('selection-reply')).toBeVisible()
  await screenshot(app, window, 'workstream-reply-3-selection')
  await answer.getByTestId('selection-reply').click()
  await expect(bar).toContainText('Replying to part of a message from Coordinator')
  await expect(window.getByTestId('reply-composer-preview')).toHaveText('a GraphQL server with Apollo')
  await send(window, 'Only this part')
  await expect(window.locator('[data-chat-kind="coordinator"]').filter({ hasText: 'Noted, just that part.' })).toBeVisible({ timeout: 60_000 })
  const partWake = wokenFor(wakeFor('Only this part')!.body)
  expect(partWake).toContain('a reply to a part of your earlier message')
  expect(partWake).toContain('> a GraphQL server with Apollo')

  // A click on a quote brings the original into view, ringed for a moment
  await sent.getByTestId('reply-quote').click()
  await expect(answer).toHaveAttribute('data-reply-flash', 'true')

  // A reply to the person's own message; deleting that message takes the bar away
  const ownId = await window.locator('[data-chat-kind="user"]').filter({ hasText: 'Build an API for the shop' }).first().getAttribute('data-entry-id')
  const own = window.locator(`[data-entry-id="${ownId}"]`)
  await own.hover()
  await own.getByTestId('message-reply').click()
  await expect(bar).toContainText('Replying to You')
  await own.hover()
  await own.getByTestId('chat-message-delete').click()
  await window.getByTestId('chat-delete-confirm-yes').click()
  await expect(own).toContainText('You deleted this message')
  await expect(bar).toHaveCount(0)

  // Replies made before keep their quotes
  await expect(sent.getByTestId('reply-quote')).toBeVisible()
  const ownReply = window.locator('[data-chat-kind="user"]').filter({ hasText: 'Only this part' })
  await expect(ownReply.getByTestId('reply-quote')).toContainText('a GraphQL server with Apollo')

  // The edit of a reply keeps its quote
  await ownReply.hover()
  await ownReply.getByTestId('chat-message-edit').click()
  await window.getByTestId('chat-edit-input').fill('Only this part, please')
  await window.getByTestId('chat-edit-input').press('Enter')
  await expect(ownReply).toContainText('Only this part, please')
  await expect(ownReply.getByTestId('reply-quote')).toContainText('a GraphQL server with Apollo')

  expect(pageErrors).toEqual([])
})

test('a quote whose original was deleted stays, and a click on it says the original is gone', async ({ launch, profile }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await readyProject(app, window, profile.home)

  await send(window, 'Build an API for the shop')
  await expect(window.locator('[data-chat-kind="coordinator"]').filter({ hasText: OPTIONS })).toBeVisible({ timeout: 60_000 })
  const ownId = await window.locator('[data-chat-kind="user"]').filter({ hasText: 'Build an API for the shop' }).first().getAttribute('data-entry-id')
  const own = window.locator(`[data-entry-id="${ownId}"]`)
  await own.hover()
  await own.getByTestId('message-reply').click()
  await send(window, 'Go with this one')
  const sent = window.locator('[data-chat-kind="user"]').filter({ hasText: 'Go with this one' })
  await expect(sent.getByTestId('reply-quote')).toContainText('You')
  // The coordinator's wake reaches the model a moment after the message shows
  await expect.poll(() => wakeFor('Go with this one'), { timeout: 60_000 }).toBeTruthy()
  const wake = wokenFor(wakeFor('Go with this one')!.body)
  expect(wake).toContain('a reply to their own earlier message in the project chat')

  // The original is deleted: the quote stays (it is a snapshot), a click says the original is gone
  await own.hover()
  await own.getByTestId('chat-message-delete').click()
  await window.getByTestId('chat-delete-confirm-yes').click()
  await expect(own).toContainText('You deleted this message')
  await sent.getByTestId('reply-quote').click()
  await expect(window.getByText('The message this replies to is no longer in this chat.')).toBeVisible()

  expect(pageErrors).toEqual([])
})
