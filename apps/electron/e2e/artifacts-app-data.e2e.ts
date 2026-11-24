/**
 * App artifacts keep data (ART-70, #312), with a scripted model on the Pi backend.
 *
 * The fixture to-do app (`fixtures/artifacts/app-todo.tsx`) imports `useRows`, `useDownload`,
 * `useProjectFiles` and `useCapabilityError` from `@nexgile/artifact`, so its built page declares
 * `downloads db files` with no meta written by hand.
 *
 * - Opening it asks nothing and draws the row the agent put in first with `write_rows`.
 * - The first add asks once; after Allow the row is drawn (by the hook's `db.watch`), written by the
 *   person; the next add asks nothing. A row the agent writes reaches the open app at once.
 * - Don't allow (Permissions) is said in the app (`useCapabilityError` → `not_granted`), and nothing
 *   is written or asked.
 * - `useDownload` offers a CSV of the rows through a Save dialog.
 * - `useProjectFiles` lists the chat's folder without `.env` or `keys/`.
 * - The rows survive a restart. `pageErrors` stays empty.
 *
 * Needs the app viewer of ART-68 (#310). Set ART70_SHOTS to a folder to keep screenshots.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from './support/fake-llm-server'
import { formatViolations, scanAccessibility } from './support/axe'
import { ARTIFACT_FIXTURES_DIR, setAppTheme } from './support/artifacts'

type Api = Record<string, (...args: any[]) => Promise<any>>

const TODO_APP = readFileSync(join(ARTIFACT_FIXTURES_DIR, 'app-todo.tsx'), 'utf-8')

let llm: FakeLlmServer | undefined
/** The app's id once the agent made it (the scripted calls after that name it). */
let appId = ''

const T = (name: string) => `mcp__session__${name}`
const call = (name: string, args: Record<string, unknown>): FakeToolCall[] => [{ name: T(name), arguments: args }]

function turn(text: string): FakeToolCall[] | undefined {
  if (text.includes('ART70_MAKE')) return call('create_artifact', { type: 'app', name: 'Shopping to-do app', description: 'To-dos that stay between visits.', icon: 'list', content: TODO_APP })
  if (text.includes('ART70_SEED')) return call('write_rows', { id: appId, ops: [{ set: { collection: 'todos', id: 'seed-1', data: { title: 'Water the plants', done: false } } }] })
  if (text.includes('ART70_AGENT_ROW')) return call('write_rows', { id: appId, ops: [{ add: { collection: 'todos', data: { title: 'Book the dentist', done: false } } }] })
  return undefined
}

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done.' }
  if (last?.role !== 'user') return undefined
  const calls = turn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

/** Sends a prompt and returns the tool result the model got for it. */
async function scripted(window: Page, server: FakeLlmServer, prompt: string, expected: string | RegExp): Promise<string> {
  const before = server.requests.length
  const result = () => {
    const withResults = server.requests.slice(before).filter(r => {
      const messages: any[] = Array.isArray(r.body?.messages) ? r.body.messages : []
      return messages[messages.length - 1]?.role === 'tool'
    })
    return toolResultTexts(withResults[withResults.length - 1]?.body).at(-1) ?? ''
  }
  await sendPrompt(window, prompt)
  await expect.poll(result, { timeout: 90_000 }).toMatch(expected)
  return result()
}

const question = (window: Page) => window.getByTestId('artifact-capability-question')

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.ART70_SHOTS
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function answerSaveDialog(app: ElectronApplication, target: string | null): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = (async () => (target ? { canceled: false, filePath: target } : { canceled: true, filePath: undefined })) as unknown as typeof dialog.showSaveDialog
  }, target)
}

async function open(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id)
}

async function versions(window: Page, ws: string, id: string): Promise<number[]> {
  return window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map((v: { n: number }) => v.n)
  }, { ws, id })
}

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
  appId = ''
})

test('ART-70: a to-do app keeps rows after one consent, shows the agent\'s rows, offers a CSV, lists files without secrets, and keeps rows across a restart', async ({ launch, profile }) => {
  test.setTimeout(420_000)
  const project = join(profile.home, 'todo-project')
  mkdirSync(join(project, 'keys'), { recursive: true })
  writeFileSync(join(project, '.env'), 'TOKEN=only-for-the-server\n')
  writeFileSync(join(project, 'keys', 'deploy.txt'), 'not for apps\n')
  writeFileSync(join(project, 'README.md'), '# To-do project\n')
  const saved = join(profile.home, 'saved')
  mkdirSync(saved, { recursive: true })

  llm = await startFakeLlmServer({ reply: 'Hello from the fake model.', respond: responder })
  const server = llm
  let running = await launch()
  let window = running.window
  await setUpFakeModel(window, server)

  // The workspace's chats work in the project folder
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)
  const ws = await window.evaluate(async () => (await (globalThis as unknown as { electronAPI: Api }).electronAPI.getWindowWorkspace()) as string)

  // The agent makes the app, then puts its first row in with write_rows (never the app on load)
  const created = JSON.parse(await scripted(window, server, 'Make me a to-do app ART70_MAKE', /"version": 1/))
  appId = created.id
  const id = appId
  await scripted(window, server, 'Add a first to-do ART70_SEED', /"rev": 1/)

  // It opens beside the chat; its built page declares what its hooks need
  const sidePanel = window.getByTestId('artifact-side-panel')
  await expect(sidePanel).toBeVisible({ timeout: 30_000 })
  await expect(sidePanel.locator('[data-artifact-html]')).toHaveAttribute('data-capabilities', 'downloads db files')
  const todo = () => window.frameLocator('[data-testid="artifact-side-panel"] [data-artifact-html] iframe')

  // Opening asks nothing and draws the agent's row
  await expect(todo().locator('#todos li')).toHaveText(['Water the plants'], { timeout: 20_000 })
  await expect(todo().locator('#todos li').first()).toHaveAttribute('data-by', 'agent')
  await expect(question(window)).toHaveCount(0)

  // The first add asks once; after Allow the hook draws the row, written by the person
  await todo().locator('#title').fill('Buy milk')
  await todo().locator('#add').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'db')
  await expect(question(window)).toContainText('Shopping to-do app')
  const violations = await scanAccessibility(window, '[data-testid="artifact-capability-question"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art70-question-light')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(todo().locator('#todos li')).toHaveText(['Water the plants', 'Buy milk'])
  await expect(todo().locator('#todos li').last()).toHaveAttribute('data-by', 'user')
  await expect(todo().locator('#title')).toHaveValue('')
  // Asked once: the next add is not asked
  await todo().locator('#title').fill('Post the letter')
  await todo().locator('#add').click()
  await expect(todo().locator('#todos li')).toHaveCount(3)
  await expect(question(window)).toHaveCount(0)

  // A row the agent writes reaches the open app at once; rows make no version
  await scripted(window, server, 'Add the dentist ART70_AGENT_ROW', /"rev": 4/)
  await expect(todo().locator('#todos li')).toHaveText(['Water the plants', 'Buy milk', 'Post the letter', 'Book the dentist'], { timeout: 2_000 })
  await expect(todo().locator('#todos li').last()).toHaveAttribute('data-by', 'agent')
  expect(await versions(window, ws, id)).toEqual([1])

  // A CSV of the rows through a Save dialog (asked once)
  await answerSaveDialog(running.app, join(saved, 'todos.csv'))
  await todo().locator('#csv').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'downloads')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect
    .poll(() => {
      try {
        return readFileSync(join(saved, 'todos.csv'), 'utf-8')
      } catch {
        return ''
      }
    })
    .toBe('title,done\nWater the plants,false\nBuy milk,false\nPost the letter,false\nBook the dentist,false')

  // The project's files: asked once, no .env, nothing under keys/
  await todo().locator('#files').click()
  await expect(question(window)).toHaveAttribute('data-capability', 'files')
  await question(window).getByTestId('artifact-capability-allow').click()
  await expect(todo().locator('#listing')).toBeVisible()
  const listing = (await todo().locator('#listing').textContent())!.split(',')
  expect(listing).toContain('README.md')
  expect(listing.filter(path => path.includes('.env') || path.startsWith('keys'))).toEqual([])
  await expect(question(window)).toHaveCount(0)

  // In the full view, Don't allow in Permissions: the app says saving is off and writes nothing
  await open(window, id)
  const page = () => window.frameLocator('[data-artifact-html] iframe')
  await expect(page().locator('#todos li')).toHaveCount(4, { timeout: 20_000 })
  await window.getByRole('tab', { name: 'Permissions' }).click()
  const permissions = window.getByTestId('artifact-permissions')
  for (const capability of ['db', 'downloads', 'files']) await expect(permissions.locator(`[data-capability="${capability}"]`)).toHaveAttribute('data-state', 'allowed')
  await permissions.locator('[data-capability="db"]').getByTestId('artifact-permission-deny').click()
  await expect(permissions.locator('[data-capability="db"]')).toHaveAttribute('data-state', 'denied')
  await setAppTheme(running.app, window, 'dark')
  await shot(window, 'art70-permissions-dark')
  await window.getByRole('tab', { name: 'Preview' }).click()
  await expect(page().locator('#todos li')).toHaveCount(4, { timeout: 20_000 })
  await page().locator('#title').fill('Not kept')
  await page().locator('#add').click()
  await expect(page().locator('#refusal')).toHaveAttribute('data-code', 'not_granted')
  await expect(page().locator('#refusal')).toContainText('Allow it in the Permissions tab')
  await expect(question(window)).toHaveCount(0)
  await expect(page().locator('#todos li')).toHaveCount(4)
  await shot(window, 'art70-todo-dark')
  await setAppTheme(running.app, window, 'light')
  await shot(window, 'art70-todo-light')
  expect(running.pageErrors).toEqual([])

  // The rows survive a restart
  await running.app.close()
  running = await launch()
  window = running.window
  await expect(window.locator('[data-tutorial="new-chat-button"]').first()).toBeVisible({ timeout: 60_000 })
  await open(window, id)
  const reopened = () => window.frameLocator('[data-artifact-html] iframe')
  await expect(reopened().locator('#todos li')).toHaveText(['Water the plants', 'Buy milk', 'Post the letter', 'Book the dentist'], { timeout: 20_000 })
  await expect(question(window)).toHaveCount(0)
  expect(running.pageErrors).toEqual([])
})
