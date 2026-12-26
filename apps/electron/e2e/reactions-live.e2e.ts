/**
 * Emoji reactions against a real model (DeepSeek through `real-model-proxy`), in the real app:
 * the agent's reaction to each of the person's messages is what the model picks for that message
 * (or none), the person's reactions reach the model with their next message, and in a workstream
 * the Coordinator reacts and reads the person's reactions. Writes what happened to
 * REACTIONS_OUT/results.json and screenshots. Not part of CI: needs DEEPSEEK_API_KEY.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { allMessagesText, lastUserText } from './support/fake-llm-server'
import { sendPrompt } from './support/chat'
import { startLive, turnEnds } from './support/live-model'
import { currentWorkspace } from './support/artifacts'
import { normalizeReactionEmoji } from '@nexgile/shared/reactions'

const OUT = process.env.REACTIONS_OUT ?? join(tmpdir(), 'reactions-out')
const REACTION_PROMPT = 'Your reaction:'

/** Varied messages: thanks, good news, a bug report, a plain question, frustration, sad news, a task, a go-ahead. */
const MESSAGES = [
  'Thanks so much, the login fix works perfectly now!',
  'We just shipped version 2.0 to all our customers today!',
  'The checkout page crashes when the cart is empty. Can you look into it?',
  'What is the capital of Australia?',
  'This is the third time the build broke today, I am really frustrated.',
  'My dog passed away this morning, so I will be slow on replies today.',
  'Write a one-line haiku about TypeScript.',
  'Yes, go ahead.',
]

const personMessage = (window: Page, text: string) =>
  window.locator('.group\\/user-message').filter({ has: window.getByText(text, { exact: true }) }).first()
const chipsOf = (scope: Locator) => scope.locator('[data-testid="reaction-chip"]')

/**
 * A bug report can make the agent ask the person a question (it has no folder here), which
 * replaces the composer: answer it in words so the chat goes on.
 */
/**
 * Waits for the turn to end, answering the agent's questions on the way: its one-question card
 * gets the person's own words, a form of several (Submit answers) is dismissed.
 */
async function settle(window: Page): Promise<void> {
  const deadline = Date.now() + 540_000
  while (Date.now() < deadline) {
    const form = window.getByRole('button', { name: 'Submit answers', exact: true })
    const own = window.getByRole('textbox', { name: 'Type your own answer' })
    const send = window.getByRole('button', { name: 'Send', exact: true })
    if (await form.isVisible().catch(() => false)) {
      await window.getByRole('button', { name: 'Dismiss', exact: true }).click().catch(() => {})
    } else if (await own.isVisible().catch(() => false) && await send.isVisible().catch(() => false)) {
      await own.fill('No folder for this one, just answer here in the chat.')
      await send.click().catch(() => {})
    }
    try {
      await turnEnds(window, 30_000)
      if (!(await form.isVisible().catch(() => false)) && !(await own.isVisible().catch(() => false))) return
    } catch { /* still working: look again */ }
  }
  throw new Error('the turn did not end within 540 s')
}

async function agentEmojiOn(scope: Locator, timeout = 30_000): Promise<string | null> {
  const agentChip = scope.locator('[data-testid="reaction-chip"][data-by-agent="true"]')
  try {
    await expect(agentChip.first()).toBeVisible({ timeout })
    return await agentChip.first().getAttribute('data-emoji')
  } catch {
    return null
  }
}

test('live: the agent reacts as the model decides, and the person\'s reactions reach it', async ({ launch }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(1_200_000)
  mkdirSync(OUT, { recursive: true })
  const { window, pageErrors, proxy } = await startLive(launch)
  const results: Record<string, unknown>[] = []
  const reactionAnswers = () => proxy.requests.filter(r => lastUserText(r.body).includes(REACTION_PROMPT))

  for (const message of MESSAGES) {
    const asked = reactionAnswers().length
    const started = Date.now()
    await sendPrompt(window, message)
    await settle(window)
    const turnSeconds = Math.round((Date.now() - started) / 1000)
    await expect.poll(() => reactionAnswers().length, { timeout: 60_000 }).toBe(asked + 1)
    const bubble = personMessage(window, message)
    const emoji = await agentEmojiOn(bubble, 20_000)
    const chips = await chipsOf(bubble).count()
    // Never more than one reaction of the agent's, and only ever one real emoji
    expect(chips).toBeLessThanOrEqual(1)
    if (emoji) expect(normalizeReactionEmoji(emoji)).toBe(emoji)
    results.push({ message, agentReaction: emoji ?? 'none', turnSeconds })
  }
  await window.screenshot({ path: join(OUT, 'chat-agent-reactions.png') })

  // A command gets no reaction (and asks the model nothing)
  const before = reactionAnswers().length
  await sendPrompt(window, '/help')
  await window.waitForTimeout(4000)
  expect(reactionAnswers().length).toBe(before)

  // The person reacts to the agent's last reply; the model hears of it with the next message
  const answer = window.locator('.group\\/answer').last()
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('heart')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(answer.locator('[data-testid="reaction-chip"][data-emoji="❤️"]')).toBeVisible()
  await window.screenshot({ path: join(OUT, 'chat-person-reaction.png') })
  const next = 'Can you summarise what we talked about in one sentence?'
  await sendPrompt(window, next)
  await turnEnds(window)
  const turn = proxy.requests.find(r => Array.isArray(r.body?.tools) && allMessagesText(r.body).includes(next) && allMessagesText(r.body).includes('reacted with emoji'))
  expect(turn, 'the turn request carries the reaction note').toBeTruthy()
  const reply = (await window.locator('.group\\/answer').last().innerText()).slice(0, 600)
  results.push({ personReaction: '❤️', noteSent: allMessagesText(turn!.body).match(/Since your last turn[\s\S]*?<\/system-reminder>/)?.[0] ?? null, replyAfter: reply })

  writeFileSync(join(OUT, 'results.json'), `${JSON.stringify({ chat: results }, null, 2)}\n`)
  expect(pageErrors).toEqual([])
})

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n\nA small online shop.\n`)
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

/**
 * The coordinator's answers to its wakes so far, from its hidden chat's file: its final words of
 * each turn (`NO_REPLY` when it chose to post nothing), so a missing reply can be told apart from
 * a turn that never ended.
 */
function coordinatorAnswers(root: string, slug: string): string[] {
  const index = join(root, 'projects', slug, 'threads', 'threads.json')
  if (!existsSync(index)) return []
  const id = (JSON.parse(readFileSync(index, 'utf8')) as { coordinatorSessionId?: string }).coordinatorSessionId
  const file = id ? join(root, 'sessions', id, 'session.jsonl') : ''
  if (!file || !existsSync(file)) return []
  const lines = readFileSync(file, 'utf8').split('\n').slice(1).filter(Boolean)
  const messages = lines.map(line => { try { return JSON.parse(line) } catch { return null } }).filter(Boolean) as { type?: string; content?: string; isIntermediate?: boolean }[]
  const answers: string[] = []
  let last: string | null = null
  for (const m of messages) {
    if (m.type === 'user') { if (last !== null) answers.push(last); last = '' }
    else if (m.type === 'assistant' && !m.isIntermediate && typeof m.content === 'string') last = m.content
  }
  if (last) answers.push(last)
  return answers
}

test('live: the Coordinator reacts in a workstream chat and reads the person\'s reactions', async ({ launch, profile }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(900_000)
  mkdirSync(OUT, { recursive: true })
  const { app, window, pageErrors, proxy } = await startLive(launch)
  await createProjectWithFolder(app, window, repo(profile.home, 'shop'), 'shop')
  const input = window.getByTestId('project-chat-input')
  const entries = window.getByTestId('project-chat-entries')

  const first = 'Thanks for setting this up! What is in this project folder?'
  await input.fill(first)
  await input.press('Enter')
  const mine = entries.locator('[data-chat-kind="user"]').filter({ hasText: first })
  const reply = entries.locator('[data-chat-kind="coordinator"]').first()
  await expect(reply).toBeVisible({ timeout: 300_000 })
  const coordinatorEmoji = await agentEmojiOn(mine, 30_000)
  if (coordinatorEmoji) expect(normalizeReactionEmoji(coordinatorEmoji)).toBe(coordinatorEmoji)

  await reply.hover()
  await reply.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '👍' }).click()
  await expect(reply.locator('[data-testid="reaction-chip"][data-emoji="👍"]')).toBeVisible()
  await window.screenshot({ path: join(OUT, 'workstream.png') })

  const second = 'Great. Which file should I read first?'
  await input.fill(second)
  await input.press('Enter')
  await expect.poll(() => proxy.requests.some(r => lastUserText(r.body).includes(second) && lastUserText(r.body).includes('[reactions: the person 👍]')), { timeout: 300_000 }).toBe(true)
  // Its second turn ends with a reply in the chat, or with NO_REPLY (it judged it had nothing to
  // add): either is the coordinator's choice; a turn that never ends fails here
  const { rootPath } = await currentWorkspace(window)
  await expect.poll(async () => (await entries.locator('[data-chat-kind="coordinator"]').count()) >= 2 || coordinatorAnswers(rootPath, 'shop').length >= 2, { timeout: 300_000 }).toBe(true)
  const secondEmoji = await agentEmojiOn(entries.locator('[data-chat-kind="user"]').filter({ hasText: second }), 5_000)
  const secondReply = (await entries.locator('[data-chat-kind="coordinator"]').count()) >= 2
    ? (await entries.locator('[data-chat-kind="coordinator"]').nth(1).innerText()).slice(0, 400)
    : `(no post) ${coordinatorAnswers(rootPath, 'shop')[1]?.slice(0, 400)}`
  await window.screenshot({ path: join(OUT, 'workstream-after.png') })

  writeFileSync(join(OUT, 'workstream.json'), `${JSON.stringify({
    coordinatorReaction: coordinatorEmoji ?? 'none',
    reply: (await reply.innerText()).slice(0, 400),
    personReaction: '👍',
    coordinatorReactionToSecond: secondEmoji ?? 'none',
    secondReply,
  }, null, 2)}\n`)
  expect(pageErrors).toEqual([])
})

test('live: a reaction on a thread\'s first message names the words its bubble shows', async ({ launch, profile }) => {
  test.skip(!process.env.DEEPSEEK_API_KEY, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(900_000)
  mkdirSync(OUT, { recursive: true })
  const { app, window, pageErrors, proxy } = await startLive(launch)
  const folder = repo(profile.home, 'ws-react')
  for (const args of [['config', 'user.email', 'dev@example.com'], ['config', 'user.name', 'Dev'], ['add', '.'], ['commit', '-qm', 'init']]) execFileSync('git', ['-C', folder, ...args])
  await createProjectWithFolder(app, window, folder, 'ws-react')
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  // A finished thread stays open (not resolved by itself), so the person can write to it
  const ws = await currentWorkspace(window)
  await window.evaluate(async ({ ws }) => {
    await (window as unknown as { electronAPI: any }).electronAPI.threads.updateProjectSettings(ws, 'ws-react', { autoResolve: false })
  }, { ws: ws.id })

  const ask = 'Please start a thread now that reads README.md and tells me its first line.'
  await window.getByTestId('project-chat-input').fill(ask)
  await window.getByTestId('project-chat-input').press('Enter')
  const card = window.locator('[data-chat-kind="thread-card"]').first()
  // A project set to propose first suggests the thread: the person starts it
  const start = window.getByRole('button', { name: /^Start “/ }).first()
  await expect.poll(async () => {
    if (await start.isVisible().catch(() => false)) await start.click().catch(() => {})
    return card.isVisible()
  }, { timeout: 300_000, intervals: [2000] }).toBe(true)
  const state = () => card.locator('[data-thread-state]').first().getAttribute('data-thread-state').catch(() => null)
  await expect.poll(async () => !!(await state()) && !/^(working|queued)$/.test((await state())!), { timeout: 600_000 }).toBe(true)

  // The pane's first bubble shows the person's words; they react to it with ⭐
  await card.getByTestId('thread-card-open').click()
  const pane = window.getByTestId('thread-pane')
  const bubble = pane.locator('.group\\/user-message').first()
  await expect(bubble).toContainText(ask, { timeout: 60_000 })
  await bubble.hover()
  await bubble.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('star')
  await window.getByTestId('emoji-search').press('Enter')
  await expect(bubble.locator('[data-testid="reaction-chip"][data-emoji="⭐"]')).toBeVisible()
  await window.screenshot({ path: join(OUT, 'thread-first-message.png') })

  const next = 'Thanks. Which message of mine did I just react to, and with what?'
  // The thread's own box while it is open; its chat's box once it is resolved
  if (await pane.getByTestId('thread-pane-input').isVisible().catch(() => false)) {
    await pane.getByTestId('thread-pane-input').fill(next)
    await pane.getByTestId('thread-pane-input').press('Enter')
  } else {
    await pane.locator('[contenteditable="true"]').first().click()
    await window.keyboard.insertText(next)
    await window.keyboard.press('Enter')
  }
  const told = () => proxy.requests.find(r => allMessagesText(r.body).includes(next) && /Since your last turn the user reacted/.test(allMessagesText(r.body)))
  await expect.poll(() => !!told(), { timeout: 300_000 }).toBe(true)
  const note = allMessagesText(told()!.body).match(/Since your last turn the user reacted[\s\S]*?<\/system-reminder>/)![0]
  expect(note).toContain(`⭐ on their own message "${ask}"`)
  expect(note).not.toContain('You are a thread')
  await expect.poll(async () => (await pane.locator('.group\\/answer').count()) >= 2, { timeout: 300_000 }).toBe(true)
  await expect.poll(async () => (await state()) !== 'working', { timeout: 300_000 }).toBe(true)
  const replyAfter = (await pane.locator('.group\\/answer').last().innerText()).slice(0, 600)
  await window.screenshot({ path: join(OUT, 'thread-first-message-after.png') })
  writeFileSync(join(OUT, 'thread.json'), `${JSON.stringify({ personReaction: '⭐', noteSent: note, replyAfter }, null, 2)}\n`)
  expect(pageErrors).toEqual([])
})
