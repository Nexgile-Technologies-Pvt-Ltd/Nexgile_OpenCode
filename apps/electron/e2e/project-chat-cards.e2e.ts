/**
 * THR-08 (issue #149): Suggested threads, the Plan card and Decision cards in the project chat.
 *
 * - With Start threads = Propose first, a request shows the Suggested threads card and nothing
 *   starts until a row is started.
 * - A 5-thread request shows a Plan card with "Waits for"; Edit takes a thread off, Start starts it.
 * - Choosing a Decision option is shown on the card with its time and sent to the thread.
 *
 * The coordinator is the fake model: it calls propose_threads, plan_threads and ask_person.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to save screenshots of each step.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer

/** The person's message the wake is for (the text after its last person event), if any. */
function wokenFor(body: any): string {
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  return at < 0 ? '' : text.slice(at)
}

const FIVE = [
  { key: 'api', title: 'Items API', task: 'Add the /items endpoints.', done_when: ['GET /items returns 200'] },
  { key: 'ui', title: 'Items UI', task: 'Build the items screens.', waits_for: ['api'] },
  { key: 'docs', title: 'Items docs', task: 'Document the items feature.', waits_for: ['api', 'ui'] },
  { key: 'ci', title: 'CI job', task: 'Add a CI job for the items tests.' },
  { key: 'lint', title: 'Lint', task: 'Fix the lint warnings.' },
]

test.beforeEach(async () => {
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const propose = offeredToolName(body, /propose_threads$/)
      if (!propose) return undefined // not the coordinator
      const plan = offeredToolName(body, /plan_threads$/)!
      const ask = offeredToolName(body, /ask_person$/)!
      const start = offeredToolName(body, /start_thread$/)!
      const event = wokenFor(body)
      const first = lastMessageRole(body) === 'user'
      if (lastUserText(body).includes('kind="card_decided"')) return { content: 'Going with Excel.' }
      if (event.includes('Add login and password reset')) {
        return first
          ? { toolCalls: [{ name: propose, arguments: { operation: 'post', threads: [{ key: 'login', title: 'Login page', task: 'Build the login page.' }, { key: 'reset', title: 'Password reset', task: 'Add password reset by email.' }] } }] }
          : { content: 'Two threads are ready to start.' }
      }
      if (event.includes('Build the items feature')) {
        return first
          ? { toolCalls: [{ name: plan, arguments: { operation: 'post', summary: 'The items feature, end to end.', threads: FIVE } }] }
          : { content: 'The plan is ready to edit and Start.' }
      }
      if (event.includes('Add a CSV or Excel export')) {
        return first
          ? { toolCalls: [{ name: start, arguments: { title: 'Export', task: 'Add an export of the items.' } }] }
          : { content: 'NO_REPLY' }
      }
      if (event.includes('Ask me which format')) {
        const threadId = /id=(thr_[^\s]+) title="Export"/.exec(lastUserText(body))?.[1]
        return first
          ? { toolCalls: [{ name: ask, arguments: {
              question: 'CSV or Excel for the export?',
              context: 'The export thread needs the format.',
              options: [{ label: 'CSV', consequence: 'Plain text that opens anywhere.' }, { label: 'Excel', consequence: 'Formatted sheets with one tab per list.' }],
              recommended: 0,
              ...(threadId ? { thread_id: threadId } : {}),
            } }] }
          : { content: 'I asked you on a card.' }
      }
      return undefined
    },
  })
})

test.afterEach(async () => {
  await llm.close()
})

async function shot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await target.screenshot({ path: join(dir, `${name}.png`) })
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

function repo(home: string, name: string): string {
  const dir = join(home, 'code', name)
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
  return dir
}

function workspaceRoot(configDir: string, home: string): string {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }
  return config.workspaces[0]!.rootPath.replace(/^~(?=$|[\\/])/, home)
}

function threadsOf(root: string): Array<{ title: string; task: string; waitsFor: string[] }> {
  const dir = join(root, 'projects')
  const slug = readdirSync(dir).find(s => s.startsWith('shop'))!
  try {
    return JSON.parse(readFileSync(join(dir, slug, 'threads', 'threads.json'), 'utf-8')).threads
  } catch {
    return []
  }
}

async function openShop(app: ElectronApplication, window: Page, folder: string, startPolicy: 'start' | 'propose'): Promise<void> {
  await window.evaluate(() => (window as any).electronAPI.threads.setSettings({ exploreOnFirstOpen: false }))
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'shop' })).toBeVisible()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.evaluate(async (policy) => {
    const api = (window as any).electronAPI
    const workspaces = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspaces[0].id, 'shop', { startPolicy: policy })
  }, startPolicy)
}

async function send(window: Page, text: string): Promise<void> {
  const input = window.getByTestId('project-chat-input')
  await input.fill(text)
  await input.press('Enter')
  await expect(input).toHaveValue('')
}

test('Propose first: the Suggested threads card starts nothing until a row is started (THR-08)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openShop(app, window, repo(profile.home, 'shop'), 'propose')
  const root = workspaceRoot(profile.configDir, profile.home)

  await send(window, 'Add login and password reset')
  const card = window.getByTestId('suggested-threads-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('Suggested threads')
  await expect(card).toContainText('Login page')
  await expect(card).toContainText('Build the login page.')
  await expect(window.locator('[data-chat-kind="coordinator"]')).toContainText('Two threads are ready to start.')
  // Nothing started.
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  expect(threadsOf(root)).toEqual([])
  await shot(card, 'thr08-1-suggested')

  // The row's arrow starts that thread; the row then says Started.
  await card.getByRole('button', { name: 'Start “Login page”' }).click()
  await expect(card.locator('[data-suggestion-key="login"]')).toContainText('Started')
  await expect(card.getByRole('button', { name: 'Start “Login page”' })).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toContainText('Login page')
  expect(threadsOf(root).map(t => t.title)).toEqual(['Login page'])
  // Start all starts the one left.
  await card.getByRole('button', { name: 'Start all' }).click()
  await expect(card.locator('[data-suggestion-key="reset"]')).toContainText('Started')
  await expect(card.getByRole('button', { name: 'Start all' })).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(2)
  await shot(window.getByTestId('project-chat-entries'), 'thr08-2-suggested-started')
  expect(pageErrors).toEqual([])
})

test('a 5-thread request shows a Plan card with Waits for; Edit, then Start (THR-08)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openShop(app, window, repo(profile.home, 'shop'), 'start')
  const root = workspaceRoot(profile.configDir, profile.home)

  await send(window, 'Build the items feature: API, UI, docs, CI and lint')
  const plan = window.getByTestId('plan-card')
  await expect(plan).toBeVisible()
  await expect(plan).toContainText('The items feature, end to end.')
  await expect(plan.locator('[data-plan-key]')).toHaveCount(5)
  await expect(plan.locator('[data-plan-key="ui"]')).toContainText('Waits for “Items API”')
  await expect(plan.locator('[data-plan-key="docs"]')).toContainText('Waits for “Items API”, “Items UI”')
  await expect(plan.locator('[data-plan-key="api"]')).toContainText('GET /items returns 200')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(0)
  await shot(plan, 'thr08-3-plan')

  // Edit: take Lint off the plan, then Done editing.
  await plan.getByRole('button', { name: 'Edit' }).click()
  await plan.getByRole('button', { name: 'Remove “Lint” from the plan' }).click()
  await plan.getByRole('button', { name: 'Done editing' }).click()
  await expect(plan.locator('[data-plan-key]')).toHaveCount(4)

  await plan.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(plan.getByTestId('plan-started')).toContainText('Started 4 threads')
  await expect(plan.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0)
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(4)
  const threads = threadsOf(root)
  expect(threads.map(t => t.title)).toEqual(['Items API', 'Items UI', 'Items docs', 'CI job'])
  expect(threads[2]!.waitsFor).toHaveLength(2)
  await shot(window.getByTestId('project-chat-entries'), 'thr08-4-plan-started')
  expect(pageErrors).toEqual([])
})

test('choosing a Decision option is shown with its time and sent to the thread (THR-08)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await openShop(app, window, repo(profile.home, 'shop'), 'start')
  const root = workspaceRoot(profile.configDir, profile.home)

  await send(window, 'Add a CSV or Excel export')
  await expect(window.locator('[data-chat-kind="thread-card"]')).toHaveCount(1)
  await send(window, 'Ask me which format to use')
  const card = window.getByTestId('decision-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('CSV or Excel for the export?')
  await expect(card).toContainText('Asked for thread “Export”')
  await expect(card.locator('[data-option-index="0"]')).toContainText('Recommended')
  await expect(card.locator('[data-option-index="1"]')).not.toContainText('Recommended')
  await shot(card, 'thr08-5-decision')

  await card.locator('[data-option-index="1"]').click()
  const chosen = card.getByTestId('decision-chosen')
  await expect(chosen).toContainText('You chose “Excel”')
  await expect(chosen).toContainText('It was sent to “Export” too.')
  // Its time, as the person's language writes it.
  await expect(chosen).toContainText(/\d{1,2}:\d{2}/)
  await expect(card.locator('[data-option-index="1"]')).toHaveAttribute('aria-pressed', 'true')
  await expect(card.locator('[data-option-index="0"]')).toBeDisabled()
  // The coordinator heard it and goes on from there.
  await expect(window.locator('[data-chat-kind="coordinator"]').last()).toContainText('Going with Excel.')
  // The thread got the choice: a Queued thread finds it in its task, a running one as its next message.
  await expect.poll(() => {
    const thread = threadsOf(root).find(t => t.title === 'Export')
    const inTask = thread?.task.includes('"Excel". Formatted sheets with one tab per list.') ?? false
    const asMessage = llm.requests.some(r => !offeredToolName(r.body, /propose_threads$/) && lastUserText(r.body).includes('"Excel". Formatted sheets with one tab per list.'))
    return inTask || asMessage
  }).toBe(true)
  await shot(card, 'thr08-6-decision-chosen')
  expect(pageErrors).toEqual([])
})
