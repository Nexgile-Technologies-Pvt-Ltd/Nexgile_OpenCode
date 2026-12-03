/**
 * A chat that started moves to another provider's model and keeps its conversation, as other tools
 * let a chat do. Two OpenAI-compatible fake providers, A and B (both on the Pi engine):
 * - a chat answered by A: its model menu lists B under "Other providers"; picking B's model adds
 *   "Switched to …"; the next message reaches B with the earlier question and A's answer in its
 *   request, and nothing of it reaches A;
 * - in a workstream, a started thread's chat moves the same way and the thread's profile follows;
 *   the coordinator set to B keeps its chat (the same coordinator session) and B gets its wake.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendMessage, setUpCustomEndpoint } from './support/custom-endpoint'
import { transcriptMessage } from './support/chat'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { startThreadsWithoutAsking } from './support/project-page'

const B_SLUG = 'pi-api-key-2'
const B_MODEL = 'model-b'
let llmA: FakeLlmServer | undefined
let llmB: FakeLlmServer | undefined

test.afterEach(async () => {
  await llmA?.close()
  await llmB?.close()
  llmA = undefined
  llmB = undefined
})

/** A second OpenAI-compatible endpoint, set up as onboarding's Custom + OpenAI Compatible does. */
async function addProviderB(window: Page, baseUrl: string) {
  const result = await window.evaluate(async ({ slug, baseUrl, model }) => {
    const api = (window as unknown as { electronAPI: { setupLlmConnection(setup: unknown): Promise<{ success: boolean; error?: string }> } }).electronAPI
    return api.setupLlmConnection({
      slug,
      credential: 'sk-e2e-provider-b',
      baseUrl,
      defaultModel: model,
      models: [model],
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions' },
    })
  }, { slug: B_SLUG, baseUrl, model: B_MODEL })
  expect(result, JSON.stringify(result)).toMatchObject({ success: true })
}

/** How the chat names B's model: as its connection lists it (useModelPickerState / the notice). */
function bModelName(configDir: string): { label: string; connectionName: string } {
  const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { llmConnections: Array<{ slug: string; name: string; models?: Array<string | { id: string; name?: string }> }> }
  const b = config.llmConnections.find(c => c.slug === B_SLUG)!
  const listed = (b.models ?? []).find(m => (typeof m === 'string' ? m : m.id) === B_MODEL)
  const label = listed === undefined || typeof listed === 'string' ? B_MODEL : (listed.name ?? listed.id)
  return { label, connectionName: b.name }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The chat's model chip (named by its model) inside `scope`. */
const modelChip = (scope: Page | Locator, model: string | RegExp) =>
  scope.getByRole('button', { name: typeof model === 'string' ? new RegExp(`^${escapeRe(model)}`) : model }).first()

/** Opens `chip`'s menu and picks B's model under Other providers. */
async function pickProviderB(window: Page, chip: Locator) {
  await chip.click()
  const others = window.getByTestId('model-menu-other-providers')
  await expect(others).toBeVisible()
  await others.getByTestId(`model-menu-provider-${B_SLUG}`).click()
  await window.getByRole('menuitem').filter({ hasText: new RegExp(`^(${escapeRe(B_MODEL)}|Model b)`, 'i') }).first().click()
}

/**
 * The chat turns `llm` got whose messages include `text`: the agent's requests, which offer its
 * tools (not the side calls, such as the next-message suggestion, which quote a few lines).
 */
const requestsWith = (llm: FakeLlmServer, text: string) => llm.requests.filter(r =>
  Array.isArray(r.body?.tools) && r.body.tools.length > 0 && JSON.stringify(r.body?.messages ?? []).includes(text))

test("an existing chat moves to another provider's model and keeps its conversation", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  llmA = await startFakeLlmServer({ reply: 'Reply from A.' })
  llmB = await startFakeLlmServer({ reply: 'Reply from B.' })
  const { window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llmA.baseUrl)
  await addProviderB(window, llmB.baseUrl)
  const { label, connectionName } = bModelName(profile.configDir)

  await sendMessage(window, 'First question about the calculator')
  await expect(transcriptMessage(window, 'Reply from A.')).toBeVisible({ timeout: 90_000 })

  // Its menu: its own models, then B under Other providers (a picture, with E2E_SCREENSHOT_DIR)
  if (process.env.E2E_SCREENSHOT_DIR) {
    await modelChip(window, 'fake-model').click()
    await window.getByTestId(`model-menu-provider-${B_SLUG}`).hover()
    await expect(window.getByRole('menuitem').filter({ hasText: new RegExp(`^(${escapeRe(B_MODEL)}|Model b)`, 'i') }).first()).toBeVisible()
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'chat-switch-provider-menu.png') })
    await window.keyboard.press('Escape')
    await window.keyboard.press('Escape')
    await expect(window.getByTestId('model-menu-other-providers')).toBeHidden()
  }
  // Picking B's model there switches this chat
  await pickProviderB(window, modelChip(window, 'fake-model'))
  await expect(window.getByText(`Switched to ${label} (${connectionName}).`)).toBeVisible({ timeout: 15_000 })
  await expect(modelChip(window, label)).toBeVisible()

  const aBefore = llmA.requests.length
  await sendMessage(window, 'Second question')
  await expect(transcriptMessage(window, 'Reply from B.')).toBeVisible({ timeout: 90_000 })

  // B got the whole conversation: the earlier question and A's answer, then the new question
  const toB = requestsWith(llmB, 'Second question').at(-1)
  expect(toB, 'B got the new message').toBeDefined()
  expect(toB!.body.model).toBe(B_MODEL)
  const history = JSON.stringify(toB!.body.messages)
  expect(history).toContain('First question about the calculator')
  expect(history).toContain('Reply from A.')
  expect(history.indexOf('First question about the calculator')).toBeLessThan(history.indexOf('Second question'))
  // Nothing of the new turn went to A
  expect(llmA.requests.slice(aBefore).some(r => JSON.stringify(r.body?.messages ?? []).includes('Second question'))).toBe(false)

  expect(pageErrors).toEqual([])
})

/** A: the coordinator starts one thread, which reports finished. */
function scriptA(body: any): FakeTurn | undefined {
  const startThread = offeredToolName(body, /start_thread$/)
  if (startThread) {
    if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
    const text = lastUserText(body)
    const at = text.lastIndexOf('<event source="person"')
    if (at >= 0 && text.slice(at).includes('Build the calculator API')) {
      return { toolCalls: [{ name: startThread, arguments: { title: 'Calculator API', task: 'API_TASK: build the calculator API and report.' } }] }
    }
    return { content: 'NO_REPLY' }
  }
  const report = offeredToolName(body, /report_to_project$/)
  if (report && allMessagesText(body).includes('API_TASK') && lastMessageRole(body) === 'user') {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'The API is ready.', did: 'Built it.' } }] }
  }
  if (report) return { content: 'Reported.' }
  return undefined
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

test("in a workstream, a started thread's chat and the coordinator move to another provider", async ({ launch, profile }) => {
  test.setTimeout(300_000)
  llmA = await startFakeLlmServer({ reply: 'Reply from A.', respond: scriptA })
  llmB = await startFakeLlmServer({ reply: 'Reply from B.' })
  const { app, window, pageErrors } = await launch()
  await setUpCustomEndpoint(window, llmA.baseUrl)
  await addProviderB(window, llmB.baseUrl)
  const { label, connectionName } = bModelName(profile.configDir)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'calculator')
  mkdirSync(folder, { recursive: true })
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  const dialog = window.getByRole('dialog')
  await answerOpenDialog(app, [folder])
  await dialog.getByRole('button', { name: /^Use an existing folder/ }).click()
  await dialog.getByRole('button', { name: 'Choose folder…' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByTestId('project-chat')).toBeVisible()
  await window.getByTestId('threads-untrusted-folder').getByRole('button', { name: 'Trust folder' }).click()
  await startThreadsWithoutAsking(window)

  const input = window.getByTestId('project-chat-input')
  await input.fill('Build the calculator API, please.')
  await input.press('Enter')
  const report = window.locator('[data-chat-kind="thread-report"]').filter({ hasText: 'The API is ready.' })
  await expect(report).toHaveAttribute('data-outcome', 'finished', { timeout: 90_000 })

  const threadsFile = async () => {
    const ws = await window.evaluate(async () => {
      const [workspace] = await (window as unknown as { electronAPI: any }).electronAPI.getWorkspaces()
      return workspace.rootPath as string
    })
    const slug = 'calculator'
    return JSON.parse(readFileSync(join(ws, 'projects', slug, 'threads', 'threads.json'), 'utf-8')) as { coordinatorSessionId?: string; threads: Array<{ title: string; profile?: { connection?: string; model?: string } }> }
  }

  // ── The started thread's chat moves to B; the thread's profile follows ──
  await window.locator('[data-chat-kind="thread-card"]').filter({ hasText: 'Calculator API' }).getByText('Calculator API', { exact: true }).first().click()
  const pane = window.getByTestId('thread-pane')
  const threadChat = pane.getByTestId('thread-chat')
  await expect(threadChat).toBeVisible({ timeout: 30_000 })
  await pickProviderB(window, modelChip(threadChat, 'fake-model'))
  await expect(threadChat.getByText(`Switched to ${label} (${connectionName}).`)).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => (await threadsFile()).threads.find(t => t.title === 'Calculator API')?.profile, { timeout: 15_000 })
    .toEqual({ connection: B_SLUG, model: B_MODEL })

  await threadChat.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Add a health route too')
  await threadChat.getByRole('button', { name: 'Send message' }).click()
  await expect.poll(() => requestsWith(llmB!, 'Add a health route too').length, { timeout: 90_000 }).toBeGreaterThan(0)
  // B got the thread's conversation: its task from the start
  expect(JSON.stringify(requestsWith(llmB, 'Add a health route too').at(-1)!.body.messages)).toContain('API_TASK')

  // ── The coordinator set to B keeps its own chat ──
  const coordinatorBefore = (await threadsFile()).coordinatorSessionId
  expect(coordinatorBefore).toBeTruthy()
  await window.getByTestId('project-chat-coordinator-model').click()
  await window.getByTestId(`model-menu-connection-${B_SLUG}`).click()
  await window.getByRole('menuitem').filter({ hasText: new RegExp(`^(${escapeRe(B_MODEL)}|Model b)`, 'i') }).first().click()
  await expect(window.getByTestId('project-chat-coordinator-model')).toContainText(label)
  await input.fill('How is it going?')
  await input.press('Enter')
  await expect.poll(() => requestsWith(llmB!, 'How is it going?').length, { timeout: 90_000 }).toBeGreaterThan(0)
  expect((await threadsFile()).coordinatorSessionId).toBe(coordinatorBefore)

  expect(pageErrors).toEqual([])
})
