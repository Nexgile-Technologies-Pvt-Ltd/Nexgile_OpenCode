/**
 * THR-24 (issue #165): the Threads commands, Continue This Chat as a Project, Pause / Resume and
 * the daily cap. (Move This Chat to a Thread is THR-11's: project-thread-review.e2e.ts.)
 *
 * - The command palette lists every Threads command under "Workstreams"; they are gone while Threads
 *   is turned off.
 * - **Continue This Chat as a Project** makes a project named after the chat, with the chat's
 *   folder; its coordinator reads the chat's transcript.
 * - **Pause** stops the project and **Resume** (on the banner) starts it again.
 * - With the daily cap reached, a new thread is refused with the reason, in the project chat.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, sendPrompt, transcriptMessage } from './support/setup'
import { startThreadsWithoutAsking } from './support/project-page'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let llm: FakeLlmServer
/** What the coordinator read from the continued chat. */
let continuedEvents: string[] = []
/** Tool results the coordinator saw (the daily cap's refusal). */
let coordinatorToolResults: string[] = []

function coordinator(body: any, startThread: string): FakeTurn {
  const text = lastUserText(body)
  if (lastMessageRole(body) === 'tool') {
    const results = toolResultTexts(body)
    coordinatorToolResults.push(...results)
    if (results.at(-1)?.includes('Setup recommendations card')) return { content: 'That chat added a login page; tests are left to do.' }
    return { content: results.some(r => r.includes('daily cap')) ? 'The daily cap stops a new thread today.' : 'Started a thread for the tests.' }
  }
  if (text.includes('setup_updated')) return { content: 'NO_REPLY' }
  if (text.includes('continues the chat')) {
    continuedEvents.push(text)
    // THR-24: Setup recommendations for picking up the chat's work; nothing starts until Update setup.
    const recommend = offeredToolName(body, /recommend_setup$/)
    if (recommend) {
      return { toolCalls: [{ name: recommend, arguments: { items: [
        { kind: 'thread', label: 'Add the login tests', title: 'Add the login tests', task: 'Add tests for the login page.' },
        { kind: 'run_command', label: 'Run the dev server', command: 'npm run dev -- --port $PORT' },
      ] } }] }
    }
    return { content: 'That chat added a login page; tests are left to do.' }
  }
  const at = text.lastIndexOf('<event source="person"')
  if (at >= 0 && text.slice(at).includes('Start a thread')) {
    const more = text.slice(at).includes('more tests')
    return { toolCalls: [{ name: startThread, arguments: { title: more ? 'Add more tests' : 'Add tests', task: more ? 'Add more tests for the login page.' : 'Add tests for the login page.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function chat(body: any): FakeTurn | undefined {
  const text = lastUserText(body)
  if (offeredToolName(body, /report_to_project$/)) return { content: 'Tests added.' }
  if (text.includes('Add a login page')) return { content: 'Login page added.' }
  return undefined
}

test.beforeEach(async () => {
  continuedEvents = []
  coordinatorToolResults = []
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      // Title generation and other side queries carry no tools: the chat is called "Login page".
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return { content: 'Login page' }
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      return chat(body)
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

const palette = (window: Page) => window.getByTestId('command-palette')
const commands = (window: Page) => palette(window).getByRole('listbox', { name: 'Commands' })

async function runCommand(window: Page, search: string, id: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type(search)
  const row = commands(window).locator(`[data-action-id="${id}"]`)
  await expect(row).toBeVisible()
  await row.click()
}

const THREADS_COMMANDS = [
  'threads.open', 'threads.newProject', 'threads.pause', 'threads.resume', 'threads.openWide', 'threads.backToSidebar',
  'threads.continueChatAsProject', 'threads.openChat', 'threads.openThreads', 'threads.openOverview',
  // THR-11's
  'threads.moveChatToThread',
]

test('Threads commands: Continue a chat as a project, Pause / Resume, and the daily cap (THR-24)', async ({ launch, profile }) => {
  test.setTimeout(300_000)

  // The folder the chat works in.
  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'app.txt'), 'hi\n')

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: folder }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  // A chat in that folder.
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  await sendPrompt(window, 'Add a login page')
  await expect(transcriptMessage(window, 'Login page added.')).toBeVisible({ timeout: 90_000 })
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 30_000 })

  // ── The palette lists every Threads command under "Workstreams" ──
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type('workstreams')
  for (const id of THREADS_COMMANDS) {
    await expect(commands(window).locator(`[data-action-id="${id}"]`)).toHaveCount(1)
    await expect(commands(window).locator(`[data-action-id="${id}"]`)).toContainText('Workstreams')
  }
  await screenshot(window, 'thr24-1-palette')
  await window.keyboard.press('Escape')

  // ── The chat's own menu has Continue as project… too ──
  await window.locator('[data-session-id]').first().click({ button: 'right' })
  await window.getByRole('menuitem', { name: 'Continue as workstream…' }).click()
  await expect(window.getByTestId('chat-to-project-dialog')).toBeVisible()
  await expect(window.getByTestId('chat-to-project-dialog').getByTestId('chat-to-project-option').first()).toContainText('New workstream: "Login page"')
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('chat-to-project-dialog')).toBeHidden()

  // ── Continue This Chat as a Project: a project named after the chat, with its folder ──
  await runCommand(window, 'continue this chat', 'threads.continueChatAsProject')
  const dialog = window.getByTestId('chat-to-project-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('chat-to-project-option').first()).toContainText('New workstream: "Login page", with this chat\'s folder')
  await screenshot(window, 'thr24-2-continue-dialog')
  await dialog.getByTestId('chat-to-project-confirm').click()
  await expect(window.getByRole('heading', { name: 'Login page' })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await expect(window.locator('[data-event="continued_from_chat"]')).toContainText('This workstream continues the chat "Login page".')
  const project = await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    return projects.map((p: any) => ({ name: p.config.name, folder: p.config.workingDirectory, slug: p.config.slug }))
  })
  expect(project).toEqual([{ name: 'Login page', folder, slug: expect.any(String) }])
  // Its coordinator read the chat, as data.
  await expect.poll(() => continuedEvents.length, { timeout: 60_000 }).toBeGreaterThan(0)
  expect(continuedEvents[0]).toContain('Person: Add a login page')
  expect(continuedEvents[0]).toContain('Assistant: Login page added.')
  await expect(window.getByTestId('project-chat')).toContainText('That chat added a login page; tests are left to do.', { timeout: 60_000 })
  // THR-24: its Setup recommendations, each switched on; nothing starts until Update setup.
  const setup = window.getByTestId('setup-card')
  await expect(setup).toBeVisible()
  await expect(setup).toContainText('Setup recommendations')
  await expect(setup.getByTestId('setup-card-switch')).toHaveCount(2)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  await screenshot(window, 'thr24-3-continued-project')
  await setup.getByRole('checkbox', { name: 'Add the login tests' }).uncheck()
  await setup.getByTestId('setup-card-update').click()
  await expect(setup.getByTestId('setup-card-updated')).toContainText('Updated setup: kept 1 of 2')
  await expect.poll(async () => window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const projects = await api.getProjects(workspace.id)
    return projects[0]?.config.environment?.runCommand
  })).toBe('npm run dev -- --port $PORT')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)

  // ── Pause / Resume ──
  await runCommand(window, 'workstreams pause', 'threads.pause')
  await expect(window.getByTestId('project-paused')).toBeVisible()
  await expect(window.locator('[data-event="paused"]')).toHaveCount(1)
  await expect(window.getByTestId('project-chat-input')).toBeDisabled()
  await screenshot(window, 'thr24-4-paused')
  await window.getByTestId('project-resume').click()
  await expect(window.getByTestId('project-paused')).toHaveCount(0)
  await expect(window.locator('[data-event="resumed"]')).toHaveCount(1)
  await expect(window.getByTestId('project-chat-input')).toBeEnabled()

  // ── The daily cap of 1: today's first thread starts, the next one is refused ──
  await startThreadsWithoutAsking(window)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ dailyCap: 1 })
  })
  const input = window.getByTestId('project-chat-input')
  await input.fill('Start a thread to add tests.')
  await input.press('Enter')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1, { timeout: 60_000 })
  await expect(window.getByTestId('project-chat')).toContainText('Started a thread for the tests.', { timeout: 60_000 })
  await input.fill('Start a thread to add more tests.')
  await input.press('Enter')
  await expect(window.locator('[data-event="daily_cap"]')).toContainText('Daily cap reached: no new thread starts until midnight (the cap is 1 a day).', { timeout: 60_000 })
  await expect.poll(() => coordinatorToolResults.join('\n'), { timeout: 60_000 }).toContain('The daily cap is reached: 1 new thread a day (Settings → Workstreams → Daily cap)')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1)
  await screenshot(window, 'thr24-5-daily-cap')

  // ── Threads off: its commands are gone ──
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: false })
  })
  await window.keyboard.press(`${MOD}+Shift+P`)
  await window.keyboard.type('workstreams')
  await expect(commands(window).locator('[data-action-id^="threads."]')).toHaveCount(0)
  await screenshot(window, 'thr24-6-threads-off')
  await window.keyboard.press('Escape')
  expect(pageErrors).toEqual([])
})
