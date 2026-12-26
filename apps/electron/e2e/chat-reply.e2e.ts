/**
 * Reply to a message in a chat:
 *
 * - **Reply** under an answer (and under the person's own message) puts "Replying to …" above the
 *   box with the quote on one line; X or Esc cancels it.
 * - Selecting words in an answer offers **Reply** (alone, as in Claude), quoting only those words.
 * - The sent message shows the quote at its top; a click on it brings the original into view.
 * - The model gets the person's words unchanged plus a note naming the quoted message as data.
 * - A message queued with Ctrl+Enter while the agent works keeps its reply.
 * - The quote is still there after a restart.
 * - What is queued when the page goes away is in the box of the next one, and no longer once it was sent.
 *
 * The fake model answers; each request it gets is recorded, so the test reads what the model saw.
 */
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { agentTurnRequests, lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'

const FIRST_PROMPT = 'Which database should I use?'
const FIRST_ANSWER = 'Use Postgres for the orders and SQLite for the tests.'
const WHY_ANSWER = 'Because the orders need many writers at once.'
const PART_ANSWER = 'SQLite keeps the tests fast and needs no server.'

let llm: FakeLlmServer
let release: (() => void) | undefined

test.beforeEach(async () => {
  release = undefined
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const text = lastUserText(body)
      // Only the agent's turn carries tools. The emoji reaction to the message quotes its words too, and since the
      // reaction waits for the prompt hooks (#561) it can reach this server after the turn and take the hold
      if (text.includes('Tell me a long story') && Array.isArray(body?.tools) && body.tools.length > 0) {
        return { content: 'Once upon a time.', holdUntil: new Promise<void>(resolve => { release = resolve }) }
      }
      if (text.includes('and in production?')) return { content: 'In production, Postgres.' }
      if (text.includes('Why this one?')) return { content: WHY_ANSWER }
      if (text.includes('What about this part?')) return { content: PART_ANSWER }
      if (text.includes('I meant this question')) return { content: 'Understood, your own question.' }
      if (text.includes(FIRST_PROMPT)) return { content: FIRST_ANSWER }
      return undefined
    },
  })
})

test.afterEach(async () => {
  release?.()
  await llm.close()
})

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

/** The agent's turn request whose last message carries `words` (the person's message and its turn note). */
const requestWith = (words: string) => agentTurnRequests(llm.requests, words).at(-1)

/** The answer's turn (its frame carries the answer's message id). */
const answerTurn = (window: Page, text: string) => window.locator('[data-message-id]').filter({ hasText: text }).last()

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

test('replies to an answer, to part of it and to the person\'s own message; the model reads which; the quote survives a restart', async ({ launch }) => {
  test.setTimeout(240_000)
  const first = await launch()
  const { window, pageErrors } = first
  await setUpFakeModel(window, llm)

  await sendPrompt(window, FIRST_PROMPT)
  await expect(transcriptMessage(window, FIRST_ANSWER)).toBeVisible({ timeout: 90_000 })
  const answer = answerTurn(window, FIRST_ANSWER)

  // Reply under the answer: the bar names who wrote it and quotes it on one line
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  const bar = window.getByTestId('reply-composer-bar')
  await expect(bar).toBeVisible()
  await expect(bar).toContainText('Replying to Assistant')
  await expect(window.getByTestId('reply-composer-preview')).toHaveText(FIRST_ANSWER)
  await screenshot(first.app, window, 'reply-1-bar')

  // Esc cancels it, and so does X
  await window.locator('[contenteditable="true"]').first().press('Escape')
  await expect(bar).toHaveCount(0)
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await expect(bar).toBeVisible()
  await window.getByTestId('reply-composer-cancel').click()
  await expect(bar).toHaveCount(0)

  // Reply and send: the bubble shows the quote, the model reads the quote as data after the words
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await expect(bar).toBeVisible()
  await sendPrompt(window, 'Why this one?')
  await expect(bar).toHaveCount(0)
  await expect(transcriptMessage(window, WHY_ANSWER)).toBeVisible({ timeout: 90_000 })
  const reply = window.getByTestId('reply-quote').first()
  await expect(reply).toContainText('Assistant')
  await expect(reply).toContainText(FIRST_ANSWER)
  await expect(transcriptMessage(window, 'Why this one?')).toHaveText('Why this one?')
  const whyText = lastUserText(requestWith('Why this one?')!.body)
  expect(whyText.indexOf('Why this one?')).toBeLessThan(whyText.indexOf('<quoted_message'))
  expect(whyText).toContain(`<quoted_message from="assistant">\n${FIRST_ANSWER}\n</quoted_message>`)
  expect(whyText).toContain('a reply to an earlier message you wrote')
  await screenshot(first.app, window, 'reply-2-sent')

  // Selecting words in the answer offers Reply alone; it quotes just those words
  await dragSelect(window, answer.getByRole('paragraph').first(), 'SQLite for the tests')
  const selectionReply = window.getByTestId('selection-reply')
  await expect(selectionReply).toBeVisible()
  await expect(window.getByRole('button', { name: 'Follow-up' })).toHaveCount(0)
  await screenshot(first.app, window, 'reply-3-selection')
  await selectionReply.click()
  await expect(bar).toContainText('Replying to part of a message from Assistant')
  await expect(window.getByTestId('reply-composer-preview')).toHaveText('SQLite for the tests')
  await sendPrompt(window, 'What about this part?')
  await expect(transcriptMessage(window, PART_ANSWER)).toBeVisible({ timeout: 90_000 })
  const partText = lastUserText(requestWith('What about this part?')!.body)
  expect(partText).toContain('<quoted_message from="assistant" part="selected">\nSQLite for the tests\n</quoted_message>')
  expect(partText).toContain('a part of an earlier message you wrote')

  // A reply to the person's own message
  const own = window.locator('.group\\/user-message').filter({ has: window.getByRole('paragraph').filter({ hasText: FIRST_PROMPT }) }).first()
  await own.hover()
  await own.getByTestId('message-reply').click()
  await expect(bar).toContainText('Replying to You')
  await expect(window.getByTestId('reply-composer-preview')).toHaveText(FIRST_PROMPT)
  await sendPrompt(window, 'I meant this question')
  await expect(transcriptMessage(window, 'Understood, your own question.')).toBeVisible({ timeout: 90_000 })
  expect(lastUserText(requestWith('I meant this question')!.body)).toContain(`<quoted_message from="user">\n${FIRST_PROMPT}\n</quoted_message>`)

  // A click on a quote brings the original back into view and rings it
  await window.getByTestId('reply-quote').first().click()
  await expect(window.locator('[data-current="true"]').filter({ hasText: FIRST_ANSWER })).toHaveCount(1)
  await screenshot(first.app, window, 'reply-4-jump')

  // A message queued with Ctrl+Enter while the agent works keeps its reply
  await sendPrompt(window, 'Tell me a long story')
  await expect.poll(() => !!release).toBe(true)
  await answer.hover()
  await answer.getByTestId('message-reply').click()
  await expect(bar).toBeVisible()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('and in production?')
  await window.keyboard.press('Control+Enter')
  await expect(window.locator('[data-queued-messages="true"]')).toContainText('and in production?')
  await expect(bar).toHaveCount(0)
  release!()
  await expect(transcriptMessage(window, 'In production, Postgres.')).toBeVisible({ timeout: 90_000 })
  expect(lastUserText(requestWith('and in production?')!.body)).toContain(`<quoted_message from="assistant">\n${FIRST_ANSWER}\n</quoted_message>`)
  // A message sent with no reply carries none
  expect(lastUserText(requestWith('Tell me a long story')!.body)).not.toContain('quoted_message')
  const quotes = await window.getByTestId('reply-quote').count()
  expect(quotes).toBe(4)

  expect(pageErrors).toEqual([])
  await first.app.close()

  // After a restart the quotes load with the messages
  const second = await launch()
  await second.window.locator('[data-session-id] > button').first().click()
  await expect(transcriptMessage(second.window, 'Why this one?')).toBeVisible()
  await expect(second.window.getByTestId('reply-quote')).toHaveCount(4)
  await expect(second.window.getByTestId('reply-quote').first()).toContainText(FIRST_ANSWER)
  expect(second.pageErrors).toEqual([])
})

test('a message queued with Ctrl+Enter is in the box after a reload, and not once it was sent', async ({ launch }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const box = window.locator('[contenteditable="true"]').first()
  const queued = window.locator('[data-queued-messages="true"]')
  const drafts = () => window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: { getAllDrafts(): Promise<Record<string, { text: string }>> } }).electronAPI
    return Object.values(await api.getAllDrafts()).map(draft => draft.text)
  })

  await sendPrompt(window, 'Tell me a long story')
  await expect.poll(() => !!release).toBe(true)
  await box.click()
  await window.keyboard.type('and in production?')
  await window.keyboard.press('Control+Enter')
  await expect(queued).toContainText('and in production?')
  await expect(box).toHaveText('')

  await window.reload()
  await expect(box).toHaveText('and in production?', { timeout: 60_000 })
  await expect(queued).toHaveCount(0)

  // Queued again, and sent by the turn's end: nothing of it is left for the next page
  await box.click()
  await window.keyboard.press('Control+Enter')
  await expect(queued).toContainText('and in production?')
  release!()
  await expect(transcriptMessage(window, 'In production, Postgres.')).toBeVisible({ timeout: 90_000 })
  await expect.poll(drafts).not.toContain('and in production?')
  await window.reload()
  await expect(transcriptMessage(window, 'In production, Postgres.')).toBeVisible({ timeout: 60_000 })
  await expect(box).toHaveText('')
  expect(pageErrors).toEqual([])
})
