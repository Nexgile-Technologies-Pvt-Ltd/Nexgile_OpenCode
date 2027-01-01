/**
 * The project chat's own `/` commands, and a project's threads keeping the mode their project
 * chose.
 *
 * - `/` lists the project chat's commands (`/btw`, `/goal`, `/batch`, `/context`, `/model`, …)
 *   before the folder's command files.
 * - `/goal` alone shows the project's Goal line and its open goal threads; `/goal <condition>`
 *   starts a thread that works until the condition is met (its card under the message), and
 *   `/goal clear` with no goal thread open says so; `/batch` with nothing after it asks for words,
 *   and with a change goes to the coordinator, which posts a plan of threads.
 * - Every other command opens its part of the project or the app: a section of the project's
 *   Settings, the Threads / Library / Scheduled tasks panel, the coordinator's profile or effort,
 *   Rename, the coordinator's context, Pause, Send feedback, the app's Plugins.
 * - None of those reaches the coordinator.
 * - A thread's pane shows no `/mode` commands (the only way to switch a mode), and the session
 *   refuses a switch.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to save screenshots of each step.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { closeWithEscape, completeOnboardingWithFakeLlm } from './support/setup'
import { startThreadsWithoutAsking } from './support/project-page'

let llm: FakeLlmServer

/** The person's message the wake is for (the text after its last person event), if any. */
function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

const PLAN = [
  { key: 'api', title: 'Items API', task: 'Add the /items endpoints.', done_when: ['GET /items returns 200'] },
  { key: 'ui', title: 'Items UI', task: 'Build the items screens.', waits_for: ['api'] },
  { key: 'docs', title: 'Items docs', task: 'Document the items feature.' },
]

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const start = offeredToolName(body, /start_thread$/)
      if (start) {
        // The coordinator
        const plan = offeredToolName(body, /plan_threads$/)!
        const event = wokenFor(body)
        const first = lastMessageRole(body) === 'user'
        if (event.includes('/batch Build the items feature')) {
          return first
            ? { toolCalls: [{ name: plan, arguments: { operation: 'post', summary: 'The items feature, side by side.', threads: PLAN } }] }
            : { content: 'The plan is ready to edit and Start.' }
        }
        if (event.includes('Explain the code')) {
          return first
            ? { toolCalls: [{ name: start, arguments: { title: 'Explain the code', task: 'Explain what the README says.', mode: 'chat' } }] }
            : { content: 'NO_REPLY' }
        }
        return { content: 'NO_REPLY' }
      }
      const report = offeredToolName(body, /report_to_project$/)
      if (report) {
        // A /goal thread keeps working (its turn held open), so it stays open while the test looks at it
        if (JSON.stringify(body.messages ?? []).includes('<goal_condition>')) return { content: 'Working on the goal.', holdUntil: new Promise(() => {}) }
        // A thread: it reports once, then ends its turn
        const calls = (body.messages ?? []).flatMap((m: any) => (m?.role === 'assistant' ? m.tool_calls ?? [] : []))
        if (calls.some((c: any) => String(c?.function?.name ?? '').endsWith('report_to_project'))) return { content: 'Reported.' }
        return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'It is a shop.', did: 'Read README.md.' } }] }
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

/** Types a command into the project chat and presses Enter (a command with no words runs from the menu). */
async function run(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

async function projectGoal(window: Page): Promise<string | undefined> {
  return window.evaluate(async () => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    const project = await api.getProject(workspaces[0].id, 'shop')
    return project?.config?.goal
  })
}

async function setProjectGoal(window: Page, goal: string): Promise<void> {
  await window.evaluate(async (text) => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    await api.updateProject(workspaces[0].id, 'shop', { goal: text })
  }, goal)
}

/** What the coordinator was sent: the person's messages it was woken for. */
const coordinatorWakes = () => llm.requests
  .filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.some((t: any) => /start_thread$/.test(t?.function?.name ?? t?.name ?? '')))
  .map(r => lastUserText(r.body))

test('the project chat runs its own / commands, and threads keep their mode', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(() => (window as any).electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))

  const folder = join(profile.home, 'code', 'shop')
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', folder])
  writeFileSync(join(folder, 'README.md'), '# shop\n')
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

  // A goal that is a number is worked on in a workspace in the cloud only (AUT-7): nothing here speaks of it
  await expect(window.getByTestId('project-goal-button')).toHaveCount(0)
  expect(await window.evaluate(async () => {
    const api = (window as any).electronAPI
    return api.threads.getGoal((await api.getWorkspaces())[0].id, 'shop')
  })).toBeNull()

  const input = window.getByTestId('project-chat-input')
  const menu = window.getByTestId('project-chat-commands')

  // ── The menu: the chat's own commands first ────────────────────────────────────────────────
  await input.fill('/')
  await expect(menu).toBeVisible()
  const listed = await menu.locator('[data-command-kind="project"]').evaluateAll(rows => rows.map(r => r.getAttribute('data-command')))
  expect(listed).toEqual([
    'btw', 'goal', 'batch', 'context', 'model', 'effort', 'instructions', 'memory', 'usage', 'config', 'environment',
    'mcp', 'skills', 'approvals', 'notifications', 'threads', 'library', 'schedule', 'rename', 'pause', 'plugin', 'feedback',
  ])
  await expect(menu.locator('[data-command="goal"]')).toContainText('Start a thread that works until a condition is met')
  await expect(menu.locator('[data-command="batch"]')).toContainText('<change>')
  await shot(window, '01-menu')
  // The keys: up from the first row goes to the last (a command file, when the folder or the
  // person has any; else /feedback), kept in view
  await input.press('ArrowUp')
  const last = menu.locator('[role="option"]').last()
  await expect(last).toHaveAttribute('aria-selected', 'true')
  await expect(last).toBeInViewport()
  await shot(window, '01b-menu-last-row')
  await input.press('Escape')
  await expect(menu).toHaveCount(0)
  await input.fill('')
  await input.fill('/go')
  await expect(menu.locator('[role="option"]')).toHaveCount(1)
  await shot(window, '02-menu-filtered')
  // Tab on /goal (it takes words) types it, ready for them
  await input.press('Tab')
  await expect(input).toHaveValue('/goal ')
  await expect(menu).toHaveCount(0)

  // ── /goal ──────────────────────────────────────────────────────────────────────────────────
  // Alone, with no Goal line and no goal thread: says how to start one
  await run(window, '/goal')
  await expect(toast(window, 'No goal yet')).toContainText('Type /goal and a condition')
  await run(window, '/goal clear')
  await expect(toast(window, 'No goal thread is open')).toBeVisible()
  // The Goal line (Project settings) is what /goal shows, and what the coordinator reads
  await setProjectGoal(window, 'Ship the items feature')
  await expect.poll(() => projectGoal(window)).toBe('Ship the items feature')
  await run(window, '/goal')
  await expect(toast(window, 'Goals')).toContainText('Workstream goal: Ship the items feature')
  await shot(window, '03-goal-shown')
  // (`/goal <condition>` starts a goal thread: at the end, so its card leaves the steps below alone)

  // ── /batch with nothing after it: asks for words, sends nothing ────────────────────────────
  await input.fill('/batch')
  await input.press('Enter') // picks it from the menu: types "/batch "
  await expect(input).toHaveValue('/batch ')
  await input.press('Enter')
  await expect(toast(window, 'Write what to do after /batch')).toBeVisible()
  await input.fill('')

  // ── Settings sections ──────────────────────────────────────────────────────────────────────
  const settings = window.getByTestId('project-settings-dialog')
  const sections: Array<[string, string]> = [
    ['instructions', 'memory'], ['memory', 'memory'], ['usage', 'usage'], ['config', 'general'], ['environment', 'environment'],
    ['mcp', 'tools'], ['skills', 'tools'], ['approvals', 'approvals'], ['notifications', 'notifications'],
  ]
  for (const [command, section] of sections) {
    await run(window, `/${command}`)
    await expect(settings).toBeVisible()
    await expect(settings.getByTestId(`project-settings-page-${section}`)).toBeVisible()
    if (command === 'mcp' || command === 'instructions') await shot(window, `04-settings-${command}`)
    await closeWithEscape(window, settings)
  }
  // Picked with the mouse runs too
  await input.fill('/usa')
  await menu.locator('[data-command="usage"]').click()
  await expect(settings.getByTestId('project-settings-page-usage')).toBeVisible()
  await expect(input).toHaveValue('')
  await window.keyboard.press('Escape')

  // ── Panels ─────────────────────────────────────────────────────────────────────────────────
  for (const [command, panel] of [['threads', 'threads-panel'], ['library', 'library-panel'], ['schedule', 'schedules-panel']] as const) {
    await run(window, `/${command}`)
    await expect(window.getByTestId(panel)).toBeVisible()
    await shot(window, `05-panel-${command}`)
  }
  await window.getByTestId('project-panel-close').click()

  // ── The coordinator's profile and effort ───────────────────────────────────────────────────
  await run(window, '/model')
  await expect(window.getByRole('menu')).toBeVisible()
  await shot(window, '06-model')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toHaveCount(0)
  await run(window, '/effort')
  await expect(window.getByRole('menu')).toBeVisible()
  await shot(window, '07-effort')
  await closeWithEscape(window, window.getByRole('menu'))

  // ── Rename, context, feedback ──────────────────────────────────────────────────────────────
  await run(window, '/rename')
  const rename = window.getByRole('dialog').filter({ hasText: 'Rename workstream' })
  await expect(rename).toBeVisible()
  await expect(rename.getByRole('textbox')).toHaveValue('shop')
  await shot(window, '08-rename')
  await closeWithEscape(window, rename)

  await run(window, '/context')
  await expect(toast(window, "Coordinator's context")).toContainText('the coordinator starts afresh with its next answer')
  await shot(window, '09-context')

  await run(window, '/feedback')
  const feedback = window.getByRole('dialog').filter({ hasText: 'Send feedback' })
  await expect(feedback).toBeVisible()
  // Escape reaches the dialog once it has the focus; pressed before that, the chat's box takes it
  await expect(feedback.getByRole('textbox', { name: 'Your feedback' })).toBeFocused()
  await shot(window, '10-feedback')
  // Once in a while on windows-latest the first Escape left the dialog open for good (Tests run 48772606866, passed
  // on its retry): press it again, as a person would
  await expect(async () => {
    await window.keyboard.press('Escape')
    await expect(feedback).toHaveCount(0, { timeout: 3_000 })
  }).toPass({ timeout: 20_000 })

  // ── Pause ──────────────────────────────────────────────────────────────────────────────────
  await run(window, '/pause')
  await expect(window.getByTestId('project-paused')).toBeVisible()
  await expect(input).toBeDisabled()
  await shot(window, '11-paused')
  await window.getByTestId('project-paused').getByTestId('project-resume').click()
  await expect(window.getByTestId('project-paused')).toHaveCount(0)
  await expect(input).toBeEnabled()

  // None of these reached the coordinator: it has not been woken yet
  expect(coordinatorWakes()).toEqual([])

  // ── /batch with a change: the coordinator posts a plan of threads ──────────────────────────
  await run(window, '/batch Build the items feature: the API, its screens and the docs')
  const plan = window.getByTestId('plan-card')
  await expect(plan).toBeVisible({ timeout: 60_000 })
  await expect(plan).toContainText('Items API')
  await expect(plan).toContainText('Items UI')
  await expect(plan).toContainText('Items docs')
  // Nothing starts until the person starts the plan
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  const batchWake = coordinatorWakes().find(text => text.includes('/batch Build the items feature'))!
  expect(batchWake).toContain('The person ran the /batch command')
  expect(batchWake).toContain('plan_threads (operation "post")')
  // It reads the project's Goal line
  expect(batchWake).toContain('Ship the items feature')
  await shot(window, '12-batch-plan')

  // /context now reports the coordinator's use
  await run(window, '/context')
  await expect(toast(window, "Coordinator's context").filter({ hasText: 'tokens' })).toBeVisible()
  await shot(window, '12b-context-after-a-turn')

  // No local command ever reached it
  for (const text of coordinatorWakes()) {
    for (const command of ['/goal', '/memory', '/usage', '/context', '/model', '/rename', '/pause', '/feedback']) {
      expect(text).not.toContain(`${command} `)
      expect(text).not.toMatch(new RegExp(`${command}$`, 'm'))
    }
  }

  // ── A thread keeps the mode its project chose ──────────────────────────────────────────────
  await run(window, 'Explain the code, please.')
  const card = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Explain the code' })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await card.locator('[data-thread-state]').click()
  const threadChat = window.getByTestId('thread-chat')
  await expect(threadChat).toBeVisible()
  await expect(threadChat.locator('[contenteditable="true"]').first()).toBeVisible()
  // Its `/` menu has the chat's commands but no modes
  await threadChat.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('/')
  const slash = window.getByRole('listbox', { name: /command/i })
  await expect(slash).toBeVisible()
  await expect(slash.getByRole('option', { name: 'Compact Context' })).toBeVisible()
  await expect(slash.getByText('Modes', { exact: true })).toHaveCount(0)
  await expect(slash.locator('[data-slash-command^="mode:"]')).toHaveCount(0)
  await shot(window, '13-thread-pane-no-modes')
  await window.keyboard.press('Escape')
  // And the session refuses a switch from anywhere
  const refusal = await window.evaluate(async () => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    const state = await api.threads.getProject(workspaces[0].id, 'shop')
    const thread = state.threads.find((t: any) => t.title === 'Explain the code')
    try {
      await api.sessionCommand(thread.sessionId, { type: 'setMode', modeSlug: 'code' })
      return 'switched'
    } catch (err) {
      return String(err instanceof Error ? err.message : err)
    }
  })
  expect(refusal).toContain("This is a project's thread")

  // ── /goal <condition> starts a thread on it, its card under the message ───────────────────
  await run(window, '/goal README.md says what the shop sells')
  const goalCard = window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Goal: README.md says what the shop sells' })
  await expect(goalCard).toBeVisible({ timeout: 60_000 })
  await run(window, '/goal')
  await expect(toast(window, 'Goal: README.md says what the shop sells')).toContainText('Workstream goal: Ship the items feature')
  await shot(window, '13b-goal-thread')

  // ── /plugin opens the app's Plugins ────────────────────────────────────────────────────────
  // (it leaves the project for the app's Settings, so the box goes with it)
  await input.fill('/plugin')
  await input.press('Enter')
  await expect(window.getByRole('heading', { name: 'Plugins' }).first()).toBeVisible()
  await shot(window, '14-plugins')

  expect(pageErrors).toEqual([])
})
