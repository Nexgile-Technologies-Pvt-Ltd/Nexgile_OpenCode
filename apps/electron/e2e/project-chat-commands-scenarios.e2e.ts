/**
 * More ways of using the project chat's own `/` commands, and a thread's fixed mode:
 *
 * - The folder's command files sit with the chat's commands: one named like a built-in is not
 *   offered (the built-in runs), `/au` offers the folder's `/audit` first, and a command file
 *   still reaches the coordinator with its text.
 * - Words that are no command, or a command inside a sentence, go to the coordinator as written;
 *   a command typed in capitals runs; Tab completes a command that takes words.
 * - The server refuses a local command sent or edited in through the app's API.
 * - `/effort` changes the coordinator's effort from the box.
 * - A thread's agent that calls switch_mode is refused and stays in its mode.
 * - After a restart the goal threads are still there, the coordinator reads them, and the thread's pane
 *   still has no `/mode` commands; a normal chat still has them.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to save screenshots of each step.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer
/** What switch_mode answered the thread's agent. */
const switchResults: string[] = []

function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

const toolCalls = (body: any): string[] =>
  (body.messages ?? []).flatMap((m: any) => (m?.role === 'assistant' ? (m.tool_calls ?? []).map((c: any) => String(c?.function?.name ?? '')) : []))

test.beforeEach(async () => {
  switchResults.length = 0
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const start = offeredToolName(body, /start_thread$/)
      if (start) {
        const event = wokenFor(body)
        const first = lastMessageRole(body) === 'user'
        if (event.includes('Try a mode switch')) {
          return first
            ? { toolCalls: [{ name: start, arguments: { title: 'Try a mode switch', task: 'Switch to Chat mode, then report.' } }] }
            : { content: 'NO_REPLY' }
        }
        if (event.includes('<event source="person"')) return { content: 'Noted.' }
        return { content: 'NO_REPLY' }
      }
      const report = offeredToolName(body, /report_to_project$/)
      if (report) {
        // A /goal thread keeps working (its turn held open), so it stays open while the test looks at it
        if (JSON.stringify(body.messages ?? []).includes('<goal_condition>')) return { content: 'Working on the goal.', holdUntil: new Promise(() => {}) }
        const calls = toolCalls(body)
        if (calls.some(c => c.endsWith('report_to_project'))) return { content: 'Reported.' }
        const switchMode = offeredToolName(body, /switch_mode$/)
        if (switchMode && lastUserText(body).includes('Switch to Chat mode') && !calls.some(c => c.endsWith('switch_mode'))) {
          return { toolCalls: [{ name: switchMode, arguments: { mode_slug: 'chat', reason: 'Only answering' } }] }
        }
        if (lastMessageRole(body) === 'tool') {
          const last = [...(body.messages ?? [])].reverse().find((m: any) => m?.role === 'tool')
          const content = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
          if (calls.at(-1)?.endsWith('switch_mode')) switchResults.push(content)
        }
        return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Stayed in Code.', did: 'Tried switch_mode; it was refused.' } }] }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

const toast = (window: Page, text: string | RegExp) => window.locator('[data-sonner-toast]').filter({ hasText: text })

async function run(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

const coordinatorWakes = () => llm.requests
  .filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.some((t: any) => /start_thread$/.test(t?.function?.name ?? t?.name ?? '')))
  .map(r => lastUserText(r.body))

const api = (window: Page, fn: string, ...args: unknown[]) => window.evaluate(async ([name, rest]) => {
  const electron = (window as any).electronAPI
  const workspaces = await electron.getWorkspaces()
  try {
    return { ok: await name.split('.').reduce((o: any, k: string) => o[k], electron)(workspaces[0].id, ...(rest as unknown[])) }
  } catch (err) {
    return { error: String(err instanceof Error ? err.message : err) }
  }
}, [fn, args] as const)

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'))
  return String(config.workspaces[0].rootPath).replace(/^~(?=$|[\\/])/, home)
}

test('more ways of using the project chat commands, and a thread that tries to switch its mode', async ({ launch, profile }) => {
  test.setTimeout(360_000)
  let { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as any).electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(join(folder, '.nexgile', 'commands'), { recursive: true })
  writeFileSync(join(folder, 'README.md'), '# shop\n')
  writeFileSync(join(folder, '.nexgile', 'commands', 'audit.md'), '---\ndescription: Audit a part of the app\nargument-hint: <part>\n---\nAudit $ARGUMENTS for missing input checks.\n')
  writeFileSync(join(folder, '.nexgile', 'commands', 'memory.md'), '---\ndescription: A command file named like a built-in\n---\nThis must never be offered.\n')
  execFileSync('git', ['init', '-q', folder])
  execFileSync('git', ['-C', folder, 'add', '.'])
  execFileSync('git', ['-C', folder, '-c', 'user.email=a@b.c', '-c', 'user.name=a', 'commit', '-qm', 'init'])

  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  const folderBox = dialog.getByRole('textbox', { name: 'Folder', exact: true })
  if (!(await folderBox.inputValue())) await folderBox.fill(folder)
  const name = dialog.getByPlaceholder('Workstream name')
  if (!(await name.inputValue())) await name.fill('shop')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByTestId('threads-untrusted-folder')).toHaveCount(0)
  await startThreadsWithoutAsking(window)

  const input = window.getByTestId('project-chat-input')
  const menu = window.getByTestId('project-chat-commands')

  // ── 1. Command files with the chat's commands ──────────────────────────────────────────────
  await input.fill('/')
  await expect(menu.locator('[data-command-kind="file"][data-command="audit"]')).toBeVisible()
  // The file named like a built-in is not offered: /memory is the built-in only
  await expect(menu.locator('[data-command="memory"]')).toHaveCount(1)
  await expect(menu.locator('[data-command="memory"]')).toHaveAttribute('data-command-kind', 'project')
  await input.fill('/au')
  await expect(menu.locator('[role="option"]').first()).toHaveAttribute('data-command', 'audit')
  await expect(menu.locator('[data-command="pause"]')).toBeVisible()
  await shot(window, 's01-command-file-first')
  await input.press('Enter')
  await expect(input).toHaveValue('/audit ')
  await input.pressSequentially('the login form')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  const sent = window.locator('[data-chat-kind="user"]').filter({ hasText: '/audit the login form' })
  await expect(sent.getByTestId('chat-message-command')).toHaveText('Ran /audit')
  await expect.poll(() => coordinatorWakes().some(w => w.includes('Audit the login form for missing input checks.')), { timeout: 30_000 }).toBe(true)
  await shot(window, 's02-command-file-sent')
  // The built-in /memory runs, the file's text never reaches the coordinator
  await run(window, '/memory')
  await expect(window.getByTestId('project-settings-dialog').getByTestId('project-settings-page-memory')).toBeVisible()
  // Closed before the next message. On the macOS runner an Escape pressed as the dialog opened once left it open,
  // and the next message stayed in the box behind it (Tests run 48983713612): Escape again until it closes
  await expect(async () => {
    await window.keyboard.press('Escape')
    await expect(window.getByTestId('project-settings-dialog')).toBeHidden({ timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  expect(coordinatorWakes().some(w => w.includes('This must never be offered.'))).toBe(false)

  // ── 2. Words that are no command go to the coordinator as written ──────────────────────────
  await run(window, 'What does /goal do in this project?')
  await expect(window.locator('[data-chat-kind="user"]').filter({ hasText: 'What does /goal do in this project?' })).toBeVisible()
  await run(window, '/xyz please')
  await expect(window.locator('[data-chat-kind="user"]').filter({ hasText: '/xyz please' })).toBeVisible()
  await expect.poll(() => coordinatorWakes().some(w => w.includes('/xyz please')), { timeout: 30_000 }).toBe(true)
  await shot(window, 's03-plain-words-sent')

  // ── 3. Capitals, and Tab to complete ───────────────────────────────────────────────────────
  // `/GOAL <condition>` starts a goal thread, as `/goal` does
  await run(window, '/GOAL Ship version two')
  const goalCard = (title: string) => window.locator('[data-chat-kind="thread-card"]').filter({ hasText: title })
  await expect(goalCard('Goal: Ship version two')).toBeVisible({ timeout: 60_000 })
  await input.fill('/go')
  await input.press('Tab')
  await expect(input).toHaveValue('/goal ')
  await input.pressSequentially('Ship version two by Friday')
  await input.press('Enter')
  await expect(goalCard('Goal: Ship version two by Friday')).toBeVisible({ timeout: 60_000 })
  // Neither reached the coordinator: the threads are their answer
  expect(coordinatorWakes().some(w => w.includes('/GOAL Ship version two') || w.includes('/goal Ship version two by Friday'))).toBe(false)
  await run(window, '/Goal')
  await expect(toast(window, 'Goals')).toContainText('Goal: Ship version two by Friday')
  await shot(window, 's04-goal-capitals-and-tab')
  // Escape closes the menu and keeps what was typed
  await input.fill('/con')
  await expect(menu).toBeVisible()
  await input.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(input).toHaveValue('/con')
  await input.fill('')

  // ── 4. The server refuses a local command sent or edited in another way ────────────────────
  const refusedSend = await api(window, 'threads.sendMessage', 'shop', '/usage')
  expect(refusedSend).toMatchObject({ error: expect.stringContaining('runs in the app') })
  const question = await api(window, 'threads.getProject', 'shop') as { ok: { chat: Array<{ id: string; kind: string; text?: string }> } }
  const asked = question.ok.chat.find(e => e.kind === 'user_message' && e.text === 'What does /goal do in this project?')!
  const refusedEdit = await api(window, 'threads.editMessage', 'shop', asked.id, '/memory')
  expect(refusedEdit).toMatchObject({ error: expect.stringContaining('runs in the app') })

  // ── 5. /effort from the box ────────────────────────────────────────────────────────────────
  // The coordinator's chip is the chat's model picker: its effort (low by default) after the model,
  // the levels under "Extended reasoning depth", as in a chat
  const chip = window.getByTestId('project-chat-coordinator-model')
  await expect(chip).toContainText('Low')
  // The notice with the goals stands where this menu opens. It waits until the menu is closed: over it, the entry below it could not be pressed
  await run(window, '/goal')
  const goals = toast(window, 'Goals').first()
  await expect(goals).toHaveCSS('opacity', '1')
  await run(window, '/effort')
  await expect(goals).toHaveCSS('opacity', '0')
  await window.getByRole('menuitem', { name: /Extended reasoning depth/ }).click()
  await expect(window.getByRole('menuitem', { name: /^High/ })).toBeVisible()
  await shot(window, 's05-effort-open')
  await window.getByRole('menuitem', { name: /^High/ }).click()
  await expect(chip).toContainText('High')
  // Closed before the next message: a closing menu gives the keyboard back to its chip, and on the Windows runner
  // that came after the next message's Enter, which then stayed in the box (Tests run 49020576818, attempt 2)
  await expect(window.getByRole('menu')).toHaveCount(0)
  await expect(goals).toHaveCSS('opacity', '1')
  await shot(window, 's06-effort-changed')

  // ── 6. A thread's agent tries switch_mode ──────────────────────────────────────────────────
  await run(window, 'Try a mode switch, please.')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Try a mode switch' })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => switchResults.length, { timeout: 60_000 }).toBeGreaterThan(0)
  expect(switchResults[0]).toContain('switch_mode is refused here')
  const threadsPath = join(workspaceRoot(profile.configDir, profile.home), 'projects', 'shop', 'threads', 'threads.json')
  const thread = () => JSON.parse(readFileSync(threadsPath, 'utf-8')).threads.find((t: any) => t.title === 'Try a mode switch')
  const session = await window.evaluate(async (id) => (window as any).electronAPI.getSessionMessages(id), thread().sessionId)
  expect(session.modeSlug).toBe('code')
  expect(session.modeLocked).toBe(true)
  await card.locator('[data-thread-state]').click()
  const threadChat = window.getByTestId('thread-chat')
  await expect(threadChat).toBeVisible()
  await expect(threadChat.getByText('Tried switch_mode; it was refused.').or(threadChat.getByText('Stayed in Code.')).first()).toBeVisible({ timeout: 30_000 }).catch(() => {})
  await shot(window, 's07-thread-switch-refused')

  // ── 7. After a restart ─────────────────────────────────────────────────────────────────────
  expect(pageErrors).toEqual([])
  await app.close()
  ;({ app, window, pageErrors } = await launch())
  await window.getByRole('button', { name: 'shop', exact: true }).first().click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  const input2 = window.getByTestId('project-chat-input')
  await input2.fill('/goal')
  await input2.press('Enter')
  await expect(toast(window, 'Goals')).toContainText('Goal: Ship version two by Friday')
  await shot(window, 's08-goal-after-restart')
  // The coordinator reads it with the next message
  await input2.fill('Where are we?')
  await input2.press('Enter')
  await expect.poll(() => coordinatorWakes().some(w => w.includes('Where are we?') && w.includes('Ship version two by Friday')), { timeout: 30_000 }).toBe(true)
  // The thread's pane still has no /mode commands (there is no other way to switch a mode)
  await window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Try a mode switch' }).locator('[data-thread-state]').click()
  const pane = window.getByTestId('thread-chat')
  await expect(pane.locator('[contenteditable="true"]').first()).toBeVisible()
  await pane.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('/')
  const slash = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(slash).toBeVisible()
  await expect(slash.locator('[data-slash-command^="mode:"]')).toHaveCount(0)
  await shot(window, 's09-thread-pane-after-restart')
  await window.keyboard.press('Escape')

  // ── 8. A normal chat keeps its /mode commands ──────────────────────────────────────────────
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('/')
  const chatMenu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(chatMenu.locator('[data-slash-command="mode:code"]')).toContainText('/code')
  await shot(window, 's10-normal-chat-keeps-modes')
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})
