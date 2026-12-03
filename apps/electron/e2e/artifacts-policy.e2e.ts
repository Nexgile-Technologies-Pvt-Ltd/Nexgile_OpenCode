/**
 * When the agent makes an artifact without being asked (ART-14, #247), with a scripted model.
 *
 * - Chat, Create artifacts automatically on (the default): the system prompt carries the
 *   "when to make one" table. "Write me a launch plan for our team" makes one doc artifact and a
 *   one-line reply with its card; "what does this function return?" makes none; "give me this as
 *   a .docx" delivers a Word file and no artifact; "make it shorter" sent with the open artifact
 *   carries its id and version, and updates that artifact.
 * - With Create artifacts automatically off the prompt keeps only "make one when asked"; with
 *   artifacts off the prompt says there are none, and a create is refused.
 * - In a project: the coordinator's prompt points to artifacts, the thread's prompt asks it to
 *   name them in its report, and the report's artifacts reach the coordinator by id.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { startThreadsWithoutAsking } from './support/project-page'
import {
  allMessagesText,
  lastMessageRole,
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  systemPromptText,
  toolResultTexts,
  type FakeLlmServer,
  type FakeTurn,
} from './support/fake-llm-server'

const FIXTURES = fileURLToPath(new URL('../../../packages/server-core/src/services/__fixtures__/office/', import.meta.url))
const TABLE = '| Situation | What to do |'
const PLAN = '# Launch plan\n\nWeek one we tell the team, and the intro runs on far too long before the dates.\n\n## Dates\n\n- Beta: 1 Dec\n- Launch: 15 Dec'

let llm: FakeLlmServer
/** Where the scripted .docx lands. */
let docxPath = ''

/** The chat's scripted turns: the person's words → what the model does. */
function chatResponder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const last = lastMessageRole(body)
  const text = lastUserText(body)
  const results = toolResultTexts(body)
  if (last === 'tool') {
    if (text.includes('launch plan for our team')) return { content: 'Launch plan is ready.' }
    if (text.includes('as a .docx')) return { content: `Here it is: [launch-plan.docx](${docxPath}).` }
    if (text.includes('make it shorter')) return { content: 'Launch plan is shorter now.' }
    if (text.includes('ARTIFACTS_OFF')) return { content: results.at(-1)?.includes('turned off') ? 'Artifacts are off.' : 'Made it.' }
    return { content: 'Done.' }
  }
  if (last !== 'user') return undefined
  const T = (name: string) => offeredToolName(body, new RegExp(`${name}$`))!
  if (text.includes('launch plan for our team')) {
    return { toolCalls: [{ name: T('create_artifact'), arguments: { type: 'doc', name: 'Launch plan', description: 'The launch plan for the team.', icon: 'rocket', content: PLAN } }] }
  }
  if (text.includes('what does this function return')) return { content: 'It returns the sum of its two arguments.' }
  if (text.includes('as a .docx')) {
    const shell = offeredToolName(body, /^bash$/i)!
    return { toolCalls: [{ name: shell, arguments: { command: `cp "${join(FIXTURES, 'report.docx').replace(/\\/g, '/')}" "${docxPath}" && echo "Document created: ${docxPath}"` } }] }
  }
  if (text.includes('make it shorter')) {
    // The open artifact's id and version come with the message.
    const open = /<open_artifact id="([^"]+)" version="(\d+)"/.exec(text)
    if (!open) return { content: 'Which artifact?' }
    return { toolCalls: [{ name: T('update_artifact'), arguments: { id: open[1], base: Number(open[2]), edits: [{ old: 'Week one we tell the team, and the intro runs on far too long before the dates.', new: 'We tell the team in week one.' }], changeNote: 'Shorter intro' } }] }
  }
  if (text.includes('ARTIFACTS_OFF')) {
    // ART-37: with artifacts off no artifact tool is offered at all
    const create = offeredToolName(body, /create_artifact$/)
    if (!create) return { content: 'Artifacts are off.' }
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Should not exist', description: 'Refused.', icon: 'file', content: '# No' } }] }
  }
  return undefined
}

test.beforeEach(async ({ profile }) => {
  const work = join(profile.home, 'policy-work').replace(/\\/g, '/')
  mkdirSync(work, { recursive: true })
  docxPath = `${work}/launch-plan.docx`
  llm = await startFakeLlmServer({ reply: 'ok', respond: chatResponder })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>> & { threads: Record<string, (...args: any[]) => Promise<any>> }

async function workspaceOf(window: Page): Promise<{ id: string; rootPath: string }> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace.id, rootPath: workspace.rootPath }
  })
}

const listArtifacts = (window: Page, workspaceId: string) =>
  window.evaluate((id) => (window as unknown as { electronAPI: Api }).electronAPI.listArtifacts(id), workspaceId) as Promise<any[]>

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** The requests of the turn that answered `prompt` (its first request has it as the last user text). */
const turnRequests = (prompt: string) => llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length && lastUserText(r.body).includes(prompt))
/** The tool results the turn that answered `prompt` produced (not the ones of earlier turns in its history). */
const newToolResults = (prompt: string) => {
  const requests = turnRequests(prompt)
  if (!requests.length) return []
  const before = toolResultTexts(requests[0]!.body).length
  return toolResultTexts(requests[requests.length - 1]!.body).slice(before)
}
const createCalls = (prompt: string) => newToolResults(prompt).filter(t => t.includes('"action":"created"') || t.includes('"action": "created"'))

async function setArtifactsSettings(configDir: string, artifacts: { enabled?: boolean; autoCreate?: boolean }): Promise<void> {
  const path = join(configDir, 'config.json')
  const config = JSON.parse(readFileSync(path, 'utf-8'))
  config.artifacts = artifacts
  writeFileSync(path, JSON.stringify(config, null, 2))
}

test('in a chat: a plan for the team becomes an artifact, a question does not, a .docx is a file, and "make it shorter" updates the open one (ART-14)', async ({ launch }) => {
  test.setTimeout(300_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  const workspace = await workspaceOf(window)
  await startNewSession(window)

  // "write me a launch plan for our team" → one doc artifact and a one-line reply with its card
  const planPrompt = 'write me a launch plan for our team'
  await sendPrompt(window, planPrompt)
  await expect(window.getByText('Launch plan is ready.').first()).toBeVisible({ timeout: 60_000 })
  const system = systemPromptText(turnRequests(planPrompt)[0]!.body)
  expect(system).toContain('## Artifacts')
  expect(system).toContain(TABLE)
  expect(system).not.toContain('## Pages')
  expect(createCalls(planPrompt)).toHaveLength(1)
  const artifacts = await listArtifacts(window, workspace.id)
  expect(artifacts).toHaveLength(1)
  expect(artifacts[0]).toMatchObject({ type: 'doc', name: 'Launch plan', currentVersion: 1 })
  const planId: string = artifacts[0].id
  await expect(window.getByTestId('artifact-card').filter({ hasText: 'Launch plan' })).toHaveCount(1)
  await screenshot(window, 'art14-1-launch-plan')

  // "what does this function return?" → an answer, no artifact and no card
  const question = 'what does this function return?'
  await sendPrompt(window, question)
  await expect(window.getByText('It returns the sum of its two arguments.').first()).toBeVisible({ timeout: 60_000 })
  expect(newToolResults(question)).toEqual([])
  expect(await listArtifacts(window, workspace.id)).toHaveLength(1)
  await expect(window.getByTestId('artifact-card')).toHaveCount(1)

  // "give me this as a .docx" → a Word file under the answer, no artifact
  const docx = 'give me this as a .docx'
  await sendPrompt(window, docx)
  await expect(window.getByTestId('office-file-card').filter({ hasText: 'launch-plan.docx' })).toBeVisible({ timeout: 60_000 })
  expect(createCalls(docx)).toEqual([])
  expect(await listArtifacts(window, workspace.id)).toHaveLength(1)
  await screenshot(window, 'art14-2-docx')

  // "make it shorter" with Launch plan open beside the chat: its id and version go with the message
  const shorter = 'make it shorter'
  await window.evaluate(async ({ text, id }) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const sessions = await api.getSessions()
    const session = [...sessions].sort((a: any, b: any) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))[0]
    await api.sendMessage(session.id, text, undefined, undefined, { openArtifact: { id, version: 1, name: 'Launch plan' } })
  }, { text: shorter, id: planId })
  await expect(window.getByText('Launch plan is shorter now.').first()).toBeVisible({ timeout: 60_000 })
  const asked = lastUserText(turnRequests(shorter)[0]!.body)
  expect(asked).toContain(`<open_artifact id="${planId}" version="1" name="Launch plan" />`)
  const after = await listArtifacts(window, workspace.id)
  expect(after).toHaveLength(1)
  expect(after[0]).toMatchObject({ id: planId, currentVersion: 2 })
  // Its card under this turn shows the new version.
  await expect(window.getByTestId('artifact-card')).toHaveCount(2, { timeout: 15_000 })
  await window.getByTestId('artifact-card').last().scrollIntoViewIfNeeded()
  await screenshot(window, 'art14-3-shorter')
  expect(pageErrors).toEqual([])
})

test('the prompt follows the settings: only on request with auto-create off, none with artifacts off (ART-14)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  let running = await launch()
  await setUpFakeModel(running.window, llm)
  const workspace = await workspaceOf(running.window)
  await running.app.close()

  // Create artifacts automatically: off
  await setArtifactsSettings(profile.configDir, { autoCreate: false })
  running = await launch()
  await startNewSession(running.window)
  await sendPrompt(running.window, 'hello AUTO_OFF')
  await expect.poll(() => turnRequests('AUTO_OFF').length, { timeout: 60_000 }).toBeGreaterThan(0)
  const onRequest = systemPromptText(turnRequests('AUTO_OFF')[0]!.body)
  expect(onRequest).toContain('## Artifacts')
  expect(onRequest).toContain('Make an artifact only when the person asks for one')
  expect(onRequest).not.toContain(TABLE)
  await running.app.close()

  // Artifacts: off. The prompt says so, and a create is refused.
  await setArtifactsSettings(profile.configDir, { enabled: false })
  running = await launch()
  await startNewSession(running.window)
  await sendPrompt(running.window, 'make a doc ARTIFACTS_OFF')
  await expect(running.window.getByText('Artifacts are off.').first()).toBeVisible({ timeout: 60_000 })
  const off = systemPromptText(turnRequests('ARTIFACTS_OFF')[0]!.body)
  expect(off).toContain('Artifacts are turned off in this app')
  expect(off).not.toContain(TABLE)
  expect(off).not.toContain('Make an artifact only when')
  // ART-37: and no artifact or page tool is offered
  expect(offeredToolName(turnRequests('ARTIFACTS_OFF')[0]!.body, /_artifacts?$|_artifact_data$|_pages?$|_rows$/)).toBeUndefined()
  expect(await listArtifacts(running.window, workspace.id)).toEqual([])
})

// ── A project: coordinator and thread ──

function coordinator(body: any, startThread: string): FakeTurn | undefined {
  if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
  const text = lastUserText(body)
  const at = text.lastIndexOf('<event source="person"')
  const event = at < 0 ? '' : text.slice(at)
  if (event.includes('Draft the launch notes')) {
    return { toolCalls: [{ name: startThread, arguments: { title: 'Launch notes', task: 'Draft the launch notes as a document artifact.' } }] }
  }
  return { content: 'NO_REPLY' }
}

function thread(body: any, report: string, create: string): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Launch notes"')) return undefined
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  if (lastMessageRole(body) === 'user') {
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Launch notes', description: 'Notes for the launch.', icon: 'rocket', content: '# Launch notes' } }] }
  }
  if (lastMessageRole(body) === 'tool' && tools === 1) {
    const made = JSON.parse(toolResultTexts(body)[0] ?? '{}') as { id?: string }
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Drafted the launch notes.', did: 'Made the Launch notes artifact.', artifacts: [made.id, 'no-such-thing'] } }] }
  }
  return { content: 'Reported.' }
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

test('in a project: the thread names its artifacts in its report and the coordinator gets them by id (ART-14)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  await llm.close()
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      const create = offeredToolName(body, /create_artifact$/)
      if (report && create) return thread(body, report, create)
      return undefined
    },
  })
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })

  const folder = join(profile.home, 'code', 'launch')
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
  await input.fill('Draft the launch notes, please.')
  await input.press('Enter')

  // The thread's report reaches the coordinator with its artifacts by id; an unknown id is left out.
  const wakeWithArtifacts = () => llm.requests.find(r => offeredToolName(r.body, /start_thread$/) && /Artifacts: "Launch notes" \(id launch-notes[-a-z0-9]*, version 1\)/.test(lastUserText(r.body)))
  await expect.poll(() => !!wakeWithArtifacts(), { timeout: 150_000 }).toBe(true)
  expect(lastUserText(wakeWithArtifacts()!.body)).not.toContain('no-such-thing')
  const reportResult = llm.requests.flatMap(r => toolResultTexts(r.body)).find(t => t.startsWith('Report recorded'))
  expect(reportResult).toContain('No artifact has the id "no-such-thing"')

  // Each one's prompt says what it does with artifacts.
  const coordinatorPrompt = systemPromptText(wakeWithArtifacts()!.body)
  expect(coordinatorPrompt).toContain('Point the person to an artifact by its name')
  expect(coordinatorPrompt).not.toContain(TABLE)
  const threadRequest = llm.requests.find(r => offeredToolName(r.body, /report_to_project$/))!
  expect(systemPromptText(threadRequest.body)).toContain("`report_to_project`'s `artifacts`")
  await screenshot(window, 'art14-4-project')
  expect(pageErrors).toEqual([])
})
