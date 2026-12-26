/**
 * More edge cases of emoji reactions, in the real app with a scripted model (reactions-edges.e2e.ts
 * covers the model's answers, refusals, toggles at once, a full message and the picker's basics):
 *
 * - The agent's reaction landing after the person deleted the chat does not bring the chat back
 *   (on disk, nor after a restart).
 * - A message sent while a reply runs gets the agent's reaction on its own bubble.
 * - A reaction taken back after a restart stays gone after the next one.
 * - The picker opened from the first message (near the window's top) and zoomed in stays inside
 *   the window and clear of the title row; the arrow keys keep their column across sections; an
 *   emoji typed into the search; the React button shows when reached with the keyboard.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { sendPrompt } from './support/chat'

const REACTION_PROMPT = 'Your reaction:'
/** The title row's height on Windows (shared/window-chrome.ts TITLE_BAR_HEIGHT) */
const TITLE_ROW = 48

function reactionTarget(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf("The user's new message:")
  return at < 0 ? '' : text.slice(at)
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'Here you go.',
    respond: (body) => {
      const text = lastUserText(body)
      if (text.includes(REACTION_PROMPT)) {
        const target = reactionTarget(body)
        if (/slow reaction/.test(target)) return { content: '🐢', delayMs: 8000 }
        if (/queued thanks/.test(target)) return { content: '🎉' }
        if (/keep this one/.test(target)) return { content: '👍' }
        return { content: 'NONE' }
      }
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
const chip = (scope: Locator, emoji: string) => scope.locator(`[data-testid="reaction-chip"][data-emoji="${emoji}"]`)

type Api = {
  getSessions(): Promise<Array<{ id: string; hidden?: boolean; lastMessageAt?: number }>>
  getSessionMessages(id: string): Promise<{ messages: Array<{ id: string; role: string; content: string; reactions?: Array<{ emoji: string; by: string }> }> } | null>
  getWorkspaces(): Promise<Array<{ id: string; rootPath: string }>>
  deleteSession(id: string): Promise<void>
}

/** The newest visible chat's id, its folder on disk, and its messages as the server keeps them. */
async function latestChat(window: Page) {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const sessions = (await api.getSessions()).filter(s => !s.hidden)
    const latest = sessions.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))[0]!
    const [workspace] = await api.getWorkspaces()
    const session = await api.getSessionMessages(latest.id)
    return { id: latest.id, root: workspace!.rootPath, messages: session?.messages ?? [] }
  })
}

async function sessionIds(window: Page): Promise<string[]> {
  return window.evaluate(async () => (await (window as unknown as { electronAPI: Api }).electronAPI.getSessions()).map(s => s.id))
}

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

test('a reaction that lands after its chat was deleted does not bring the chat back', async ({ launch }) => {
  test.setTimeout(180_000)
  let running = await launch()
  await completeOnboardingWithFakeLlm(running.window, llm)

  await sendPrompt(running.window, 'slow reaction: I will delete this chat')
  await expect(running.window.getByText('Here you go.').last()).toBeVisible()
  // The model has the reaction prompt; its answer comes 8 s later
  await expect.poll(() => reactionRequests().length).toBe(1)
  const chat = await latestChat(running.window)
  const folder = join(chat.root, 'sessions', chat.id)
  await expect.poll(() => existsSync(folder), { message: 'the chat is saved first' }).toBe(true)

  await running.window.evaluate(id => (window as unknown as { electronAPI: Api }).electronAPI.deleteSession(id), chat.id)
  await expect.poll(() => existsSync(folder), { message: 'deleting removes its folder' }).toBe(false)
  expect(await sessionIds(running.window)).not.toContain(chat.id)

  // Past the reaction's answer and the save queue's delay
  await running.window.waitForTimeout(12_000)
  // What became of the reaction (the app's log)
  console.log('[reaction log]', running.mainLog.join('').match(/\[reaction\][^\n]*/g) ?? 'none')
  expect(existsSync(folder), 'the late reaction did not write the deleted chat back to disk').toBe(false)

  // …nor does it come back after a restart (no chat is open then, so wait for the app's sessions)
  await running.app.close()
  running = await launch()
  const ids = async () => { try { return await sessionIds(running.window) } catch { return null } }
  await expect.poll(ids, { timeout: 30_000 }).not.toBeNull()
  expect(await ids(), 'the deleted chat stays deleted after a restart').not.toContain(chat.id)
  expect(running.pageErrors).toEqual([])
})

test('a message sent while a reply runs gets its reaction on its own bubble, and a reaction taken back after a restart stays gone', async ({ launch }) => {
  test.setTimeout(240_000)
  let running = await launch()
  let { window } = running
  await completeOnboardingWithFakeLlm(window, llm)

  // A slow reply runs; the person sends another message meanwhile
  await sendPrompt(window, 'slow turn please')
  await expect(window.getByRole('button', { name: /^Stop/ }).first()).toBeVisible()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('queued thanks: and one more thing')
  await window.keyboard.press('Enter')
  await expect(window.getByText('A slow reply.')).toBeVisible({ timeout: 30_000 })
  const queued = personMessage(window, 'queued thanks: and one more thing')
  await expect(chip(queued, '🎉')).toBeVisible({ timeout: 30_000 })
  await expect(chip(personMessage(window, 'slow turn please'), '🎉')).toHaveCount(0)
  // Saved on that message, not on another
  await expect.poll(async () => (await latestChat(window)).messages
    .filter(m => m.reactions?.some(r => r.emoji === '🎉')).map(m => m.content)).toEqual(['queued thanks: and one more thing'])

  // The person reacts to a reply, restarts, takes it back (the chat's messages are not loaded yet)
  await sendPrompt(window, 'keep this one')
  await expect(chip(personMessage(window, 'keep this one'), '👍')).toBeVisible({ timeout: 20_000 })
  const answer = window.locator('.group\\/answer').last()
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('quick-reaction').filter({ hasText: '🎉' }).click()
  await expect(chip(answer, '🎉')).toBeVisible()
  const { id } = await latestChat(window)
  await running.app.close()

  running = await launch()
  window = running.window
  const takenBack = await window.evaluate(async ({ id }) => {
    const api = (window as unknown as { electronAPI: Api & { sessionCommand(id: string, c: unknown): Promise<unknown> } }).electronAPI
    const session = await api.getSessionMessages(id)
    const reply = session!.messages.filter(m => m.role === 'assistant' && m.reactions?.some(r => r.emoji === '🎉' && r.by === 'person')).at(-1)!
    await api.sessionCommand(id, { type: 'toggleReaction', messageId: reply.id, emoji: '🎉' })
    return reply.id
  }, { id })
  await running.app.close()

  running = await launch()
  window = running.window
  const after = await window.evaluate(async ({ id }) => (await (window as unknown as { electronAPI: Api }).electronAPI.getSessionMessages(id))!.messages, { id })
  expect(after.find(m => m.id === takenBack)?.reactions ?? []).toEqual([])
  // The agent's reaction on the person's message is still there
  expect(after.find(m => m.content === 'keep this one')?.reactions).toEqual([expect.objectContaining({ emoji: '👍', by: 'agent' })])
  expect(running.pageErrors).toEqual([])
})

test('Enter pressed before the emoji are loaded picks the best match as soon as they are', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, 'typed faster than the emoji load')
  await expect(window.getByText('Here you go.').last()).toBeVisible()
  // The emoji come with the first picker, in a file of their own: hold it back
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as { heldEmoji: (() => void)[] }
    g.heldEmoji = []
    BrowserWindow.getAllWindows()[0]!.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      if (/\/assets\/data-[^/]+\.js$/.test(details.url)) g.heldEmoji.push(() => callback({}))
      else callback({})
    })
  })
  const held = () => app.evaluate(() => (globalThis as unknown as { heldEmoji: unknown[] }).heldEmoji.length)
  const mine = personMessage(window, 'typed faster than the emoji load')
  await mine.hover()
  await mine.getByTestId('react-button').click()
  await expect.poll(held).toBeGreaterThan(0)
  const search = window.getByTestId('emoji-search')
  // A word that is typed on after Enter is not the one Enter was for
  await search.fill('rock')
  await search.press('Enter')
  await search.fill('star')
  await search.press('Enter')
  await expect(window.getByTestId('emoji-picker')).toBeVisible()
  await app.evaluate(() => { for (const give of (globalThis as unknown as { heldEmoji: (() => void)[] }).heldEmoji) give() })
  await expect(mine.locator('[data-testid="reaction-chip"][data-emoji="⭐"]')).toBeVisible()
  await expect(mine.getByTestId('reaction-chip')).toHaveCount(1)
  await expect(window.getByTestId('emoji-picker')).toBeHidden()
  expect(pageErrors).toEqual([])
})

test('the picker stays in the window and clear of the title row, also zoomed in, and works from the keyboard', async ({ launch }) => {
  test.setTimeout(180_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await sendPrompt(window, 'near the top: first message')
  await expect(window.getByText('Here you go.').last()).toBeVisible()
  // Zoomed in, the Session details panel (open by default, 6aa5a55) is drawn on top of the
  // conversation at its right edge, over the person's React button; this test is about the picker,
  // so close it (the choice holds for every chat)
  await window.getByRole('button', { name: 'Session details', exact: true }).click()
  await expect(window.locator('[data-session-details]')).toHaveCount(0)
  const picker = window.getByTestId('emoji-picker')
  const box = async () => (await window.getByTestId('react-popover').boundingBox())!
  const viewport = () => window.evaluate(() => ({ width: innerWidth, height: innerHeight }))

  // From the first message, at the top of the chat: the picker opens where it fits, below the title row
  for (const zoom of [1, 1.5]) {
    await app.evaluate(({ BrowserWindow }, factor) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(factor), zoom)
    await window.waitForTimeout(500)
    const first = personMessage(window, 'near the top: first message')
    await first.scrollIntoViewIfNeeded()
    await first.hover()
    await first.getByTestId('react-button').click()
    await expect(picker).toBeVisible()
    await window.waitForTimeout(300)
    const b = await box()
    const v = await viewport()
    expect(b.y, `picker below the title row at ${zoom * 100}%`).toBeGreaterThanOrEqual(TITLE_ROW)
    expect(b.y + b.height, `picker inside the window at ${zoom * 100}%`).toBeLessThanOrEqual(v.height)
    expect(b.x, `picker inside the window at ${zoom * 100}%`).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width, `picker inside the window at ${zoom * 100}%`).toBeLessThanOrEqual(v.width)
    // What gives way is the grid: the search and the section buttons are whole
    await expect(window.getByTestId('emoji-search')).toBeInViewport({ ratio: 1 })
    const sectionButtons = (await picker.getByRole('button', { name: 'Flags' }).boundingBox())!
    expect(sectionButtons.y + sectionButtons.height, `the section buttons are whole at ${zoom * 100}%`).toBeLessThanOrEqual(v.height)
    await shot(window, `reactions-picker-top-${zoom * 100}`)
    await window.keyboard.press('Escape')
    await expect(picker).toBeHidden()
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(1))

  // Two picks make a "Recently used" row of two; the arrow keys then go down a column
  const answer = window.locator('.group\\/answer').last()
  for (const name of ['rocket', 'fire']) {
    await answer.hover()
    await answer.getByTestId('react-button').first().click()
    await window.getByTestId('emoji-search').fill(name)
    await window.getByTestId('emoji-search').press('Enter')
    await expect(picker).toBeHidden()
  }
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await expect(picker.getByText('Recently used')).toBeVisible()
  await window.getByTestId('emoji-search').press('ArrowDown')
  const focused = () => window.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const r = el.getBoundingClientRect()
    return { index: Number(el.dataset.emojiIndex), emoji: el.dataset.emoji, left: Math.round(r.left) }
  })
  const top = await focused()
  expect(top.index).toBe(0)
  await window.keyboard.press('ArrowDown')
  const below = await focused()
  expect(below.left, `ArrowDown from the first recent emoji keeps its column (landed on ${below.emoji}, index ${below.index})`).toBe(top.left)
  expect(below.emoji).toBe('😀')
  // …and Up comes back to it
  await window.keyboard.press('ArrowUp')
  expect((await focused()).index).toBe(0)
  await shot(window, 'reactions-picker-keyboard')
  await window.keyboard.press('Escape')

  // An emoji typed (or pasted) into the search finds itself, and Enter reacts with it
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await window.getByTestId('emoji-search').fill('🎉')
  await expect(picker.locator('[data-emoji="🎉"]'), 'an emoji typed into the search is found').toBeVisible()
  await window.getByTestId('emoji-search').press('Enter')
  await expect(picker).toBeHidden()
  await expect(chip(answer, '🎉')).toBeVisible()

  // The flags: shown as flags, not letters (Windows' own emoji font has none; the app brings one)
  await answer.hover()
  await answer.getByTestId('react-button').first().click()
  await picker.getByRole('button', { name: 'Flags' }).click()
  const flags = await window.evaluate(async () => {
    await document.fonts.load('40px "Twemoji Country Flags"', '🇮🇳')
    const face = [...document.fonts].find(f => f.family.replace(/["']/g, '') === 'Twemoji Country Flags')
    // A colour glyph ignores the fill colour; letters take it
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 60
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const draw = (fill: string) => {
      ctx.clearRect(0, 0, 120, 60)
      ctx.fillStyle = fill
      ctx.textBaseline = 'top'
      ctx.font = `40px ${getComputedStyle(document.body).fontFamily}`
      ctx.fillText('🇮🇳', 0, 0)
      return ctx.getImageData(0, 0, 120, 60).data
    }
    const black = draw('#000')
    const white = draw('#fff')
    let inked = 0
    let same = true
    for (let i = 0; i < black.length; i += 4) {
      if (black[i + 3]! > 0) inked++
      if (black[i] !== white[i] || black[i + 1] !== white[i + 1] || black[i + 2] !== white[i + 2]) same = false
    }
    return { status: face?.status ?? 'none', bodyFont: getComputedStyle(document.body).fontFamily, inked, same }
  })
  // The app adds its flags face only where the system draws no flags (Windows). With a colour emoji font of the
  // system's (macOS, Linux with Noto Color Emoji) the face is left out and the system's flags show (index.css)
  if (process.platform === 'win32') expect(flags.status, 'the bundled flags font loaded').toBe('loaded')
  else expect(['loaded', 'none'], 'the bundled flags font loaded, or left out for the system\'s flags').toContain(flags.status)
  expect(flags.bodyFont).toContain('Twemoji Country Flags')
  expect(flags.inked, 'the flag drew something').toBeGreaterThan(100)
  expect(flags.same, 'the flag is a colour glyph, not letters').toBe(true)
  await window.waitForTimeout(300)
  await shot(window, 'reactions-picker-flags')
  // A flag reaction's chip shows the flag
  await picker.locator('[data-emoji="🇮🇳"]').click()
  await expect(chip(answer, '🇮🇳')).toBeVisible()
  await answer.scrollIntoViewIfNeeded()
  await shot(window, 'reactions-flag-chip')

  // Reached with the keyboard, the React button shows
  const reactButton = answer.getByTestId('react-button').first()
  await window.mouse.move(0, 0)
  await reactButton.focus()
  await expect.poll(() => reactButton.evaluate(el => {
    let node: HTMLElement | null = el as HTMLElement
    let opacity = 1
    while (node) { opacity *= Number(getComputedStyle(node).opacity); node = node.parentElement }
    return opacity
  }), { message: 'the focused React button is visible' }).toBeGreaterThan(0.9)

  expect(pageErrors).toEqual([])
})
