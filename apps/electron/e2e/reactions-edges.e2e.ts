/**
 * Edge cases of emoji reactions, in the real app with a scripted model.
 *
 * Chat:
 * - What the model answers to the reaction prompt: junk words, two emoji, a quoted emoji, a skin
 *   tone, a family (ZWJ), a flag, a keycap, an error, a slow answer that lands after the reply.
 * - A very long message (the prompt quotes only its start) and one in Hindi.
 * - Refusals said in words: not one emoji, an unknown message, a 21st different emoji.
 * - Many toggles at once end where they should, as shown and as saved.
 * - The picker: Escape, no results, keyboard, skin tone, recently used.
 * - A reaction taken back before the next message is not told to the agent; one given while a
 *   turn runs is.
 *
 * Workstream:
 * - Reacting wakes nobody; a deleted message drops its reactions and takes no new one; the
 *   coordinator's reaction failing leaves its reply alone; a non-emoji is refused.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt } from './support/chat'

const REACTION_PROMPT = 'Your reaction:'

/** The message the reaction prompt asks about. */
function reactionTarget(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf("The user's new message:")
  return at < 0 ? '' : text.slice(at)
}

/** What the scripted model answers to the reaction prompt, by a word in the person's message. */
const REACTION_ANSWERS: Array<[RegExp, FakeTurn]> = [
  [/edge junk/, { content: 'I would react with 🎉 because it is good news' }],
  [/edge two/, { content: '🎉🎉' }],
  [/edge quoted/, { content: '"🙏"' }],
  [/edge tone/, { content: '👍🏽' }],
  [/edge family/, { content: '👨‍👩‍👧' }],
  [/edge flag/, { content: '🇮🇳' }],
  [/edge keycap/, { content: '1️⃣' }],
  [/edge heart without selector/, { content: '❤' }],
  [/edge error/, { error: { status: 500, message: 'upstream exploded' } }],
  [/edge slow/, { content: '🐢', delayMs: 5000 }],
  [/edge long/, { content: '📚' }],
  [/धन्यवाद/, { content: '🙏' }],
  [/edge none lowercase/, { content: 'none' }],
]

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Here you go.',
    respond: (body) => {
      const text = lastUserText(body)
      if (text.includes(REACTION_PROMPT)) {
        const target = reactionTarget(body)
        for (const [pattern, answer] of REACTION_ANSWERS) if (pattern.test(target)) return answer
        if (/fix the checkout/i.test(target)) return { content: '👀' }
        if (/coordinator reaction fails/i.test(target)) return { error: { status: 500, message: 'no reaction today' } }
        return { content: 'NONE' }
      }
      if (offeredToolName(body, /start_thread$/)) return { content: 'On it.' }
      if (text.includes('slow turn please')) return { content: 'A slow reply.', delayMs: 6000 }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

const reactionRequests = () => llm.requests.filter(r => r.method === 'POST' && lastUserText(r.body).includes(REACTION_PROMPT))
const personMessage = (window: Page, text: string) =>
  window.locator('.group\\/user-message').filter({ has: window.getByText(text, { exact: true }) }).first()
const chips = (scope: Locator) => scope.locator('[data-testid="reaction-chip"]')
const chip = (scope: Locator, emoji: string) => scope.locator(`[data-testid="reaction-chip"][data-emoji="${emoji}"]`)
const toast = (window: Page, text: string) => window.locator('[data-sonner-toast]').filter({ hasText: text })

type Api = {
  getSessions(): Promise<Array<{ id: string; hidden?: boolean; lastMessageAt?: number }>>
  getSessionMessages(id: string): Promise<{ messages: Array<{ id: string; role: string; content: string; reactions?: Array<{ emoji: string; by: string }> }> } | null>
  sessionCommand(id: string, command: unknown): Promise<unknown>
}

/** The open chat's id and its messages as the server keeps them. */
async function serverChat(window: Page): Promise<{ id: string; messages: Array<{ id: string; role: string; content: string; reactions?: Array<{ emoji: string; by: string }> }> }> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const sessions = (await api.getSessions()).filter(s => !s.hidden)
    const latest = sessions.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))[0]!
    const session = await api.getSessionMessages(latest.id)
    return { id: latest.id, messages: session?.messages ?? [] }
  })
}

/** Sends a toggle straight to the server; resolves to the refusal's words, or null. */
async function toggleOnServer(window: Page, sessionId: string, messageId: string, emoji: string): Promise<string | null> {
  return window.evaluate(async ({ sessionId, messageId, emoji }) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    try {
      await api.sessionCommand(sessionId, { type: 'toggleReaction', messageId, emoji })
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, { sessionId, messageId, emoji })
}

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('reactions in a chat hold up at the edges', async ({ launch }) => {
  test.setTimeout(420_000)
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)

  // ── What the model answers ───────────────────────────────────────────────
  const cases: Array<[string, string | null]> = [
    ['edge junk: the build passed', null],
    ['edge two: we launched', null],
    ['edge quoted: thanks a lot', '🙏'],
    ['edge tone: sounds good', '👍🏽'],
    ['edge family: my kids say hi', '👨‍👩‍👧'],
    ['edge flag: shipping to India now', '🇮🇳'],
    ['edge keycap: step one done', '1️⃣'],
    ['edge heart without selector: love it', '❤️'],
    ['edge none lowercase: what time is it', null],
    ['edge error: please check this', null],
  ]
  for (const [message, expected] of cases) {
    const asked = reactionRequests().length
    await sendPrompt(window, message)
    await expect(window.getByText('Here you go.').last()).toBeVisible()
    await expect.poll(() => reactionRequests().length, { message }).toBeGreaterThan(asked)
    const bubble = personMessage(window, message)
    if (expected) {
      await expect(chip(bubble, expected), message).toBeVisible({ timeout: 15_000 })
      await expect(chip(bubble, expected)).toHaveAttribute('data-by-agent', 'true')
      await expect(chips(bubble)).toHaveCount(1)
    } else {
      await window.waitForTimeout(1500)
      await expect(chips(bubble), message).toHaveCount(0)
    }
  }
  // The error never reached the person: the reply came, and no toast
  await expect(toast(window, 'upstream exploded')).toHaveCount(0)

  // A slow answer lands after the reply, under the right message
  await sendPrompt(window, 'edge slow: take your time')
  await expect(window.getByText('Here you go.').last()).toBeVisible()
  const slow = personMessage(window, 'edge slow: take your time')
  await expect(chip(slow, '🐢')).toBeVisible({ timeout: 20_000 })

  // A very long message: the prompt quotes only its start, and the reaction still comes
  const long = `edge long ${'word '.repeat(2000)}end`
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.insertText(long)
  await window.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => reactionRequests().some(r => reactionTarget(r.body).includes('edge long'))).toBe(true)
  const longAsk = reactionRequests().find(r => reactionTarget(r.body).includes('edge long'))!
  expect(reactionTarget(longAsk.body).length).toBeLessThan(1200)
  await expect(window.locator('[data-testid="reaction-chip"][data-emoji="📚"]')).toBeVisible({ timeout: 15_000 })

  // Another language
  await sendPrompt(window, 'धन्यवाद, सब ठीक है')
  await expect(chip(personMessage(window, 'धन्यवाद, सब ठीक है'), '🙏')).toBeVisible({ timeout: 15_000 })

  // ── Refusals, said in words ──────────────────────────────────────────────
  const chat = await serverChat(window)
  const reply = chat.messages.filter(m => m.role === 'assistant').at(-1)!
  for (const bad of ['great', '', '🏽', '👍👍', 'a👍']) {
    expect(await toggleOnServer(window, chat.id, reply.id, bad), JSON.stringify(bad)).toContain('exactly one emoji')
  }
  expect(await toggleOnServer(window, chat.id, 'no-such-message', '👍')).toContain('no longer in the chat')
  expect(await toggleOnServer(window, 'no-such-chat', reply.id, '👍')).toBeTruthy()

  // Many toggles at once: an even number of the same emoji leaves none, an odd number leaves it
  await window.evaluate(async ({ id, messageId }) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    await Promise.all([
      ...Array.from({ length: 6 }, () => api.sessionCommand(id, { type: 'toggleReaction', messageId, emoji: '🔥' })),
      ...Array.from({ length: 5 }, () => api.sessionCommand(id, { type: 'toggleReaction', messageId, emoji: '✅' })),
    ])
  }, { id: chat.id, messageId: reply.id })
  const answer = window.locator('.group\\/answer').last()
  await expect(chip(answer, '✅')).toBeVisible()
  await expect(chip(answer, '🔥')).toHaveCount(0)
  const saved = (await serverChat(window)).messages.find(m => m.id === reply.id)!
  expect(saved.reactions?.map(r => r.emoji)).toEqual(['✅'])

  // Full: 20 different emoji, then a 21st is refused with a toast; one of the 20 still comes off
  const twenty = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '😙', '🥲', '😚']
  for (const emoji of twenty) expect(await toggleOnServer(window, chat.id, reply.id, emoji)).toBeNull()
  await expect(chips(answer)).toHaveCount(20)
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('rocket')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(toast(window, "Couldn't save the reaction")).toBeVisible()
  await expect(toast(window, "Couldn't save the reaction")).toContainText('at most 20 different emoji')
  await expect(chips(answer)).toHaveCount(20)
  // Closed as a person does: under the pointer it stays, and it lies over the short answer below
  await toast(window, "Couldn't save the reaction").getByRole('button', { name: 'Close toast' }).click()
  await expect(toast(window, "Couldn't save the reaction")).toHaveCount(0)
  // The refused emoji is no recent pick: not in the quick row, not under Recently used
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await expect(window.getByTestId('quick-reaction').first()).toBeVisible()
  await expect(window.getByTestId('quick-reaction').filter({ hasText: '🚀' })).toHaveCount(0)
  await expect(window.locator('[data-emoji-section="recent"]')).toHaveCount(0)
  expect(await window.evaluate(() => Object.entries(localStorage).filter(([, v]) => v.includes('🚀')).length)).toBe(0)
  await window.keyboard.press('Escape')
  await shot(window, 'reactions-edges-full')
  await chip(answer, '😀').click()
  await expect(chips(answer)).toHaveCount(19)
  for (const emoji of twenty.slice(1)) await toggleOnServer(window, chat.id, reply.id, emoji)
  await expect(chips(answer)).toHaveCount(1)

  // ── The picker ───────────────────────────────────────────────────────────
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  const picker = window.getByTestId('emoji-picker')
  await expect(picker).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  // Enter with nothing typed picks nothing: the picker stays open, no chip is added
  const before = await chips(answer).count()
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await expect(window.getByTestId('emoji-search')).toBeFocused()
  await window.getByTestId('emoji-search').press('Enter')
  await window.getByTestId('emoji-search').fill('   ')
  await window.getByTestId('emoji-search').press('Enter')
  await window.waitForTimeout(500)
  await expect(picker).toBeVisible()
  await expect(chips(answer)).toHaveCount(before)
  await window.keyboard.press('Escape')
  // No results: nothing is picked on Enter
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('zzzqqq')
  await expect(picker.getByText('No emoji found')).toBeVisible()
  await window.getByTestId('emoji-search').press('Enter')
  await expect(picker).toBeVisible()
  // The keyboard: down into the results, Enter
  await window.getByTestId('emoji-search').fill('heart')
  await window.getByTestId('emoji-search').press('ArrowDown')
  await window.keyboard.press('Enter')
  await expect(picker).toBeHidden()
  await expect(chip(answer, '❤️')).toBeVisible()
  // A skin tone applies to emoji that have them
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-skin-tone').click()
  await window.getByRole('radio', { name: 'Medium-dark' }).click()
  await window.getByTestId('emoji-search').fill('wave')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(chip(answer, '👋🏾')).toBeVisible()
  // …and is remembered; the recent picks come first in the quick row
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await expect(window.getByTestId('quick-reaction').first()).toHaveText('👋🏾')
  await expect(picker.getByText('Recently used')).toBeVisible()
  await window.keyboard.press('Escape')

  // ── What the agent is told ───────────────────────────────────────────────
  // Taken back before the next message: not told. Given and kept: told.
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '😂' }).click()
  await expect(chip(answer, '😂')).toBeVisible()
  await chip(answer, '😂').click()
  await expect(chip(answer, '😂')).toHaveCount(0)
  await sendPrompt(window, 'what did I think of that')
  await expect.poll(() => llm.requests.some(r => lastUserText(r.body).includes('what did I think of that') && Array.isArray(r.body?.tools))).toBe(true)
  const told = llm.requests.filter(r => Array.isArray(r.body?.tools) && allMessagesText(r.body).includes('what did I think of that')).at(-1)!
  const note = allMessagesText(told.body).match(/Since your last turn[\s\S]*?<\/system-reminder>/)?.[0] ?? ''
  expect(note).toContain('❤️')
  expect(note).toContain('👋🏾')
  expect(note).not.toContain('😂')
  expect(note).not.toContain('🔥')
  await expect(window.getByText('Here you go.').last()).toBeVisible()

  // While a turn runs, the person reacts to an earlier reply; the turn ends as usual, and the
  // reaction reaches the agent with the next message
  await sendPrompt(window, 'slow turn please')
  await expect(window.getByRole('button', { name: /^Stop/ }).first()).toBeVisible()
  const earlier = window.locator('.group\\/answer').last()
  await earlier.hover()
  await earlier.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '🎉' }).click()
  await expect(chip(earlier, '🎉')).toBeVisible()
  await expect(window.getByText('A slow reply.')).toBeVisible({ timeout: 20_000 })
  await expect(chip(window.locator('.group\\/answer').filter({ hasText: 'Here you go.' }).last(), '🎉')).toBeVisible()
  await sendPrompt(window, 'and now')
  await expect.poll(() => llm.requests.some(r => Array.isArray(r.body?.tools) && allMessagesText(r.body).includes('and now') && /Since your last turn[\s\S]*🎉/.test(allMessagesText(r.body)))).toBe(true)

  expect(pageErrors).toEqual([])
})

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  return dir
}

async function createProjectWithFolder(app: ElectronApplication, window: Page, folder: string, name: string): Promise<void> {
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await app.evaluate(({ dialog: d }, filePaths) => {
    d.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof d.showOpenDialog
  }, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await expect(dialog.getByPlaceholder('Workstream name')).toHaveValue(name)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
}

test('reactions in a workstream chat hold up at the edges', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await createProjectWithFolder(app, window, repo(profile.home, 'shop'), 'shop')
  const input = window.getByTestId('project-chat-input')
  const entries = window.getByTestId('project-chat-entries')
  const coordinatorTurns = () => llm.requests.filter(r => offeredToolName(r.body, /start_thread$/)).length

  // The coordinator's reaction fails: no chip, and its reply is posted all the same
  await input.fill('The coordinator reaction fails here')
  await input.press('Enter')
  const first = entries.locator('[data-chat-kind="user"]').filter({ hasText: 'The coordinator reaction fails here' })
  const reply = entries.locator('[data-chat-kind="coordinator"]').filter({ hasText: 'On it.' }).first()
  await expect(reply).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => reactionRequests().length).toBeGreaterThan(0)
  await window.waitForTimeout(1500)
  await expect(chips(first)).toHaveCount(0)

  // Reacting wakes nobody
  const turns = coordinatorTurns()
  await reply.hover()
  await reply.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '👍' }).click()
  await expect(chip(reply, '👍')).toBeVisible()
  await first.hover()
  await first.getByTestId('react-button').last().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '🙏' }).click()
  await expect(chip(first, '🙏')).toBeVisible()
  await window.waitForTimeout(3000)
  expect(coordinatorTurns()).toBe(turns)

  // A non-emoji and an unknown message are refused in words
  const refusal = (entryId: string, emoji: string) => window.evaluate(async ({ entryId, emoji }) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { toggleReaction(w: string, p: string, e: string, emoji: string): Promise<unknown> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    try { await api.threads.toggleReaction(workspace!.id, 'shop', entryId, emoji); return null } catch (error) { return error instanceof Error ? error.message : String(error) }
  }, { entryId, emoji })
  expect(await refusal('msg_missing', '👍')).toContain('no longer in the chat')

  // Deleting the person's message takes its reactions with it, and it takes no new one
  await first.hover()
  await first.getByRole('button', { name: 'Delete your message' }).click()
  await window.getByTestId('chat-delete-confirm-yes').click()
  await expect(chips(entries.locator('[data-chat-kind="user"]').first())).toHaveCount(0)
  await expect(entries.locator('[data-chat-kind="user"]').first().getByTestId('react-button')).toHaveCount(0)

  // The reply keeps its reaction, which the next wake shows
  await input.fill('Please fix the checkout total')
  await input.press('Enter')
  await expect.poll(() => llm.requests.some(r => offeredToolName(r.body, /start_thread$/) && lastUserText(r.body).includes('you: On it. [reactions: the person 👍]'))).toBe(true)
  const second = entries.locator('[data-chat-kind="user"]').filter({ hasText: 'Please fix the checkout total' })
  await expect(chip(second, '👀')).toBeVisible({ timeout: 30_000 })
  expect(await refusal(await second.getAttribute('data-entry-id') ?? 'none', 'great')).toBeTruthy()

  // Edited: the coordinator's old reaction comes off, the person's stays, and the new words get theirs
  await second.hover()
  await second.getByTestId('react-button').last().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '🙏' }).click()
  await expect(chip(second, '🙏')).toBeVisible()
  // The first message's reaction fails, and its call is tried again for a while: those requests do not count here
  const asked = () => reactionRequests().filter(r => !reactionTarget(r.body).includes('The coordinator reaction fails here')).length
  const askedBefore = asked()
  await second.hover()
  await second.getByTestId('chat-message-edit').click()
  await window.getByTestId('chat-edit-input').fill('What is the plan for today?')
  await window.getByTestId('chat-edit-input').press('Enter')
  const edited = entries.locator('[data-chat-kind="user"]').filter({ hasText: 'What is the plan for today?' })
  await expect(edited).toBeVisible()
  await expect.poll(() => reactionRequests().some(r => reactionTarget(r.body).includes('What is the plan for today?'))).toBe(true)
  expect(asked()).toBe(askedBefore + 1)
  await window.waitForTimeout(1500)
  await expect(chip(edited, '👀')).toHaveCount(0)
  await expect(chip(edited, '🙏')).toBeVisible()
  await edited.hover()
  await edited.getByTestId('chat-message-edit').click()
  await window.getByTestId('chat-edit-input').fill('Now fix the checkout tax')
  await window.getByTestId('chat-edit-input').press('Enter')
  const reEdited = entries.locator('[data-chat-kind="user"]').filter({ hasText: 'Now fix the checkout tax' })
  await expect(chip(reEdited, '👀')).toBeVisible({ timeout: 30_000 })
  await expect(chip(reEdited, '👀')).toHaveAttribute('data-by-agent', 'true')
  await expect(chips(reEdited)).toHaveCount(2)

  expect(pageErrors).toEqual([])
})
