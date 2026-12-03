/**
 * A thread's terminal and browser in its pane on the project page.
 *
 * The thread's agent writes a long plan, starts a dev server (its terminal opens under the
 * thread's chat) and opens a page (its Browser opens at the right of its chat, the pane widening for both) while the person types in the
 * project chat. The page stays put: its header in view and no gap under it (a long transcript kept
 * the chat from giving way, so the terminal was pushed past the window, and focusing it scrolled
 * the whole page up). The agent's terminal does not take the keyboard; one the person picks does.
 * The thread's chat keeps room for its box (none of it under the Browser) and every terminal button stays in its column.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startSiteServer, type SiteServer } from './support/site-server'
import { startThreadsWithoutAsking } from './support/project-page'

const COMMAND = `node -e "console.log('devsrv-'+6*7);setInterval(()=>0,1e3)"`
/** A long first message: the thread's transcript is taller than its chat */
const PLAN = Array.from({ length: 40 }, (_, i) => `${i + 1}. Step ${i + 1} of the plan.`).join('\n')
const DONE_WHEN = ['The backend answers /health with ok', 'Seeded accounts can sign in', 'The ticket list loads', 'Comments save', 'The dashboard shows counts', 'Admin UI opens', 'Playwright E2E passes', 'The final report is written']
let llm: FakeLlmServer
let site: SiteServer
let docsPath = ''

function coordinator(body: any, startThread: string): FakeTurn {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Run the app')) {
    // Eight "Done when" lines: the pane's checks take their full share above the thread's chat
    return { toolCalls: [{ name: startThread, arguments: { title: 'Run the app', task: 'Start the dev server.', done_when: DONE_WHEN } }] }
  }
  return { content: 'NO_REPLY' }
}

/** The thread: starts the dev server, reads the browser guide, opens a page, then keeps checking for a while. */
function thread(body: any): FakeTurn {
  const dev = offeredToolName(body, /dev_server$/)!
  const tools = (body.messages ?? []).filter((m: any) => m.role === 'tool').length
  if (tools === 0) return { content: PLAN, toolCalls: [{ name: dev, arguments: { action: 'start', command: COMMAND } }], delayMs: 4_000 }
  if (tools === 1) return { toolCalls: [{ name: offeredToolName(body, /^read$/i)!, arguments: { path: docsPath } }] }
  if (tools === 2) return { toolCalls: [{ name: offeredToolName(body, /browser_tool$/)!, arguments: { command: ['navigate', `${site.allowedOrigin}/home`] } }], delayMs: 2_000 }
  if (tools < 8) return { toolCalls: [{ name: dev, arguments: { action: 'list' } }], delayMs: 3_000 }
  return { content: 'The dev server runs.', delayMs: 60_000 }
}

test.beforeEach(async () => {
  site = await startSiteServer()
  llm = await startFakeLlmServer({
    reply: 'ok',
    // A thread runs in Auto mode, whose reviewer checks each command: allow the ones the thread was asked to run
    autoModeReview: 'allow',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      if (offeredToolName(body, /report_to_project$/)) return thread(body)
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
  await site.close()
})

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

/** The project page as laid out: where it sits, whether anything scrolled that should not, and the pane's overflow. */
function layout(window: Page) {
  return window.evaluate(() => {
    const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect()
    const pane = document.querySelector<HTMLElement>('[data-testid="thread-pane"]')!
    // Boxes that clip (not scroll areas) and yet were scrolled: the page moved under its frame
    const moved = Array.from(document.querySelectorAll<HTMLElement>('*'))
      .filter(el => el.scrollTop > 0 && !['auto', 'scroll'].includes(getComputedStyle(el).overflowY))
      .map(el => `${el.tagName}.${String(el.className).slice(0, 60)} scrollTop=${el.scrollTop}`)
    const chat = document.querySelector('[data-testid="thread-chat"] [data-focus-zone="chat"]')
    const transcript = document.querySelector<HTMLElement>('[data-testid="thread-chat"] [data-slot="scroll-area-viewport"], [data-testid="thread-chat"] [data-radix-scroll-area-viewport]')
    // The chat box: its card, the text in it, and the browser's page (drawn over everything) at its right
    const card = document.querySelector('[data-testid="thread-chat"] .input-container')?.getBoundingClientRect()
    const text = document.querySelector('[data-testid="thread-chat"] [contenteditable="true"]')?.getBoundingClientRect()
    const page = document.querySelector('[data-testid="thread-chat"] [data-browser-dock]')?.getBoundingClientRect()
    return {
      transcriptOverflow: transcript ? transcript.scrollHeight - transcript.clientHeight : -1,
      workspaceTop: Math.round(box('[data-testid="project-workspace"]').top),
      paneOverflow: pane.scrollHeight - pane.clientHeight,
      moved,
      chatWidth: chat ? Math.round(chat.getBoundingClientRect().width) : 0,
      chatHeight: chat ? Math.round(chat.getBoundingClientRect().height) : 0,
      // Under the page (> 0 is hidden by it) and cut off at the card's top (> 0 is out of sight)
      boxUnderPage: card && page ? Math.round(card.right - page.left) : 999,
      textCutOff: card && text ? Math.round(card.top - text.top) : 999,
    }
  })
}

test('a thread\'s dev server and browser open in its pane without moving the project page or taking the keyboard', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  docsPath = join(profile.configDir, 'docs', 'browser-tools.md')
  const { app, window, pageErrors } = await launch()
  // A laptop-sized window: the pane's checks, chat and terminal share little height
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1560, 880) })
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as unknown as { electronAPI: { threads: { setSettings(patch: object): Promise<unknown> } } })
    .electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))

  // A project on a trusted git folder
  const folder = join(profile.home, 'code', 'shop')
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

  // The coordinator starts the thread; its card opens the pane beside the project chat
  const input = window.getByTestId('project-chat-input')
  await input.fill('Run the app, please.')
  await input.press('Enter')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Run the app' })
  await card.locator('[data-thread-state]').click({ timeout: 60_000 })
  const pane = window.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  await expect(pane.getByText('The final report is written')).toBeVisible()

  // The person types in the project chat while the thread starts its dev server
  await input.click()
  await window.keyboard.type('typing here')
  const threadChat = window.getByTestId('thread-chat')
  await expect(threadChat.getByRole('tab', { name: `Nexgile: ${COMMAND}` })).toHaveAttribute('aria-selected', 'true', { timeout: 90_000 })
  await expect(threadChat.locator('[data-terminal-view]')).toContainText('devsrv-42')

  // Then it opens a page: the thread's Browser opens beside its chat, and the thread keeps working
  await expect(threadChat.locator('[data-browser-dock]')).toHaveCount(1, { timeout: 60_000 })
  await expect.poll(() => llm.requests.filter(r => offeredToolName(r.body, /report_to_project$/)).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(7)

  // The agent's terminal did not take the keyboard: the person's words all went to the project chat
  await window.keyboard.type(' and more')
  await expect(input).toHaveValue('typing here and more')

  // The person writes the thread a long message: its transcript is now much taller than its chat
  const note = `Please also check ${'the sign-in page and the ticket list '.repeat(40)}before you report.`
  await threadChat.locator('[contenteditable="true"]').first().fill(note)
  await threadChat.locator('[contenteditable="true"]').first().press('Enter')
  await expect.poll(() => llm.requests.some(r => JSON.stringify(r.body).includes('before you report.')), { timeout: 60_000 }).toBe(true)

  // The page stayed put: header at the top, nothing scrolled under its frame, the pane within the window
  await expect(window.getByTestId('project-header-icon')).toBeInViewport({ ratio: 1 })
  const after = await layout(window)
  expect(after.workspaceTop).toBe(0)
  expect(after.moved).toEqual([])
  expect(after.paneOverflow).toBeLessThanOrEqual(0)
  // ... though the thread's transcript is much taller than its chat: the chat gave way, the terminal is all on screen
  expect(after.transcriptOverflow).toBeGreaterThan(200)
  await expect(threadChat.locator('[data-terminal]')).toBeInViewport({ ratio: 1 })
  // The pane widened for both: the Browser is at the right of the thread's chat, which keeps its width
  // and room for its box, none of it under the Browser's page or cut off; the project chat stays
  await expect(window.getByTestId('project-panel')).toHaveAttribute('data-thread-browser', 'beside')
  await expect(window.getByTestId('project-chat')).toBeVisible()
  expect(after.chatWidth).toBeGreaterThanOrEqual(280)
  expect(after.chatHeight).toBeGreaterThanOrEqual(200)
  expect(after.boxUnderPage).toBeLessThanOrEqual(0)
  expect(after.textCutOff).toBeLessThanOrEqual(0)

  // A tab the person picks takes the keyboard (the shell), and the page still does not move
  await threadChat.getByRole('tab', { name: 'Terminal', exact: true }).click()
  await expect(threadChat.locator('[data-terminal-view] textarea')).toBeFocused({ timeout: 15_000 })
  expect((await layout(window)).moved).toEqual([])

  // Every terminal button is in the thread's column, not under the Browser: Hide terminal hides it
  await threadChat.getByRole('button', { name: 'Hide terminal' }).click()
  await expect(threadChat.locator('[data-terminal-view]')).toHaveCount(0)
  expect((await layout(window)).moved).toEqual([])
  expect(pageErrors).toEqual([])
})
