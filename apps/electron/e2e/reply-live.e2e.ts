/**
 * Reply to a message, with a real model (DeepSeek through `real-model-proxy`): the model answers
 * about the message (or the part of it) the person replied to, which only the reply names. In a
 * chat and in a project's Workstream chat, where the coordinator answers. Skipped without
 * DEEPSEEK_API_KEY.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { setUpFakeModel } from './support/chat'
import { agentTurnRequests, lastUserText } from './support/fake-llm-server'
import { turnEnds } from './support/live-model'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'

const apiKey = process.env.DEEPSEEK_API_KEY

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** Selects `words` inside `scope` with the mouse, as a person drags over them. */
async function dragSelect(window: Page, scope: Locator, words: string): Promise<void> {
  const box = await scope.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.toLowerCase().indexOf(wanted.toLowerCase()) ?? -1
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

async function typeAndSend(window: Page, text: string): Promise<void> {
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type(text)
  await window.getByRole('button', { name: 'Send message' }).click()
}

const answers = (window: Page) => window.locator('[data-message-id]')

test('a real model answers about the part of its message the person replied to, and about the person\'s own message', async ({ launch }) => {
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)

    await typeAndSend(window, 'Reply with exactly these three words on one line, separated by commas, and nothing else: harbor, lantern, meadow')
    await turnEnds(window)
    const list = answers(window).last()
    await expect(list).toContainText(/lantern/i)

    // Reply to one word of it: only the reply says which
    await dragSelect(window, list, 'lantern')
    await window.getByTestId('selection-reply').click()
    await expect(window.getByTestId('reply-composer-preview')).toHaveText(/lantern/i)
    await typeAndSend(window, 'How many letters does this word have? Answer with the number only, in digits.')
    await turnEnds(window)
    await expect(answers(window).last()).toContainText('7')
    await screenshot(window, 'reply-live-1-part')

    // Reply to the person's own first message: "it" is that message
    const own = window.locator('.group\\/user-message').filter({ hasText: 'harbor, lantern, meadow' }).first()
    await own.hover()
    await own.getByTestId('message-reply').click()
    await expect(window.getByTestId('reply-composer-bar')).toContainText('Replying to You')
    await typeAndSend(window, 'What was the last word in it? Answer with that word only.')
    await turnEnds(window)
    await expect(answers(window).last()).toContainText(/meadow/i)

    // What the model was given: the words as typed, the quote as data after them
    const sent = lastUserText(agentTurnRequests(proxy.requests, 'How many letters does this word have?').at(-1)!.body)
    expect(sent).toMatch(/<quoted_message from="assistant" part="selected">\nlantern\n<\/quoted_message>/i)
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

test('a real model answers a reply and an earlier follow-up sent together, each about its own words', async ({ launch }) => {
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)

    await typeAndSend(window, 'Reply with exactly these three words on one line, separated by commas, and nothing else: harbor, lantern, meadow')
    await turnEnds(window)
    const list = answers(window).last()
    await expect(list).toContainText(/meadow/i)

    // A follow-up made before Reply took its place on answers (a note on one word, not sent yet),
    // then a reply to another word
    const sessionId = await window.locator('[data-session-id]').first().getAttribute('data-session-id')
    const messageId = await list.getAttribute('data-message-id')
    const words = await list.getByRole('paragraph').first().innerText()
    const start = words.toLowerCase().indexOf('meadow')
    expect(start).toBeGreaterThanOrEqual(0)
    await window.evaluate(async ({ sessionId, messageId, start, exact }) => {
      const now = Date.now()
      const note = 'Write this word in capital letters.'
      await (window as any).electronAPI.sessionCommand(sessionId, {
        type: 'addAnnotation', messageId,
        annotation: {
          id: `ann-${now}-live`, schemaVersion: 1, createdAt: now, intent: 'comment',
          body: [{ type: 'highlight' }, { type: 'note', text: note, format: 'plain' }],
          target: { source: { sessionId, messageId }, selectors: [{ type: 'text-position', start, end: start + exact.length }, { type: 'text-quote', exact, prefix: '', suffix: '' }] },
          style: { color: 'yellow' },
          meta: { followUp: { text: note, createdAt: now } },
        },
      })
    }, { sessionId, messageId, start, exact: words.slice(start, start + 'meadow'.length) })
    await expect(window.getByTestId('follow-up-chip')).toHaveCount(1)
    await dragSelect(window, list, 'lantern')
    await window.getByTestId('selection-reply').click()
    await expect(window.getByTestId('reply-composer-preview')).toHaveText(/lantern/i)
    await typeAndSend(window, 'First: how many letters does the word I am replying to have? Then answer the follow-up. Write only the number on the first line and what the follow-up asks for on the second.')
    await turnEnds(window)
    // What the model was given: the follow-up in the message, the reply's quote as data
    const sent = lastUserText(agentTurnRequests(proxy.requests, 'Then answer the follow-up').at(-1)!.body)
    expect(sent).toMatch(/\*\*Follow-ups\*\*\n\n> \[#1\] meadow\n→ Write this word in capital letters\./i)
    expect(sent).toMatch(/<quoted_message from="assistant" part="selected">\nlantern\n<\/quoted_message>/i)
    const answer = await answers(window).last().innerText()
    expect(answer).toContain('7')
    expect(answer).toContain('MEADOW')
    expect(answer).not.toContain('LANTERN')
    await screenshot(window, 'reply-live-3-followup')
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

test('the coordinator answers about the part of its message the person replied to', async ({ launch, profile }) => {
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(600_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const { app, window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
      .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
    const folder = join(profile.home, 'code', 'notes')
    mkdirSync(folder, { recursive: true })
    execFileSync('git', ['init', '-q', folder])
    writeFileSync(join(folder, 'README.md'), '# notes\n')
    await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
    await window.getByRole('button', { name: 'New workstream' }).first().click()
    await answerOpenDialog(app, [folder])
    await window.getByRole('dialog').getByRole('button', { name: /^Use an existing folder/ }).click()
    await window.getByRole('dialog').getByRole('button', { name: 'Choose folder…' }).click()
    await window.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click()
    await expect(window.getByTestId('project-chat')).toBeVisible()
    await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
    await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)

    const input = window.getByTestId('project-chat-input')
    await input.fill('No thread is needed for this. Reply in the chat with exactly these three words separated by commas and nothing else: copper, violet, saffron')
    await input.press('Enter')
    const replies = window.locator('[data-chat-kind="coordinator"]')
    await expect(replies.filter({ hasText: /violet/i }).first()).toBeVisible({ timeout: 300_000 })
    await expect(window.getByTestId('project-chat-working')).toHaveCount(0, { timeout: 300_000 })
    const list = replies.filter({ hasText: /violet/i }).first()
    const before = await replies.count()

    await dragSelect(window, list, 'violet')
    await list.getByTestId('selection-reply').click()
    await expect(window.getByTestId('reply-composer-bar')).toContainText('Replying to part of a message from Coordinator')
    await input.fill('No thread is needed. Which word did I quote in this reply? Answer in the chat with that one word only.')
    await input.press('Enter')
    await expect.poll(() => replies.count(), { timeout: 300_000 }).toBeGreaterThan(before)
    await expect(window.getByTestId('project-chat-working')).toHaveCount(0, { timeout: 300_000 })
    const answer = (await replies.last().innerText()).toLowerCase()
    expect(answer).toContain('violet')
    expect(answer).not.toContain('saffron')
    expect(answer).not.toContain('copper')
    await screenshot(window, 'reply-live-2-workstream')
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})
