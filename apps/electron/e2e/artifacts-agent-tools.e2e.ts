/**
 * Agent artifact tools (ART-13, #246), with a scripted model on the Pi backend.
 *
 * - In a chat: create_artifact stores v1 and returns { id, version, type, name }; with only a type
 *   it returns the type's guide and writes nothing; update_artifact with edits writes v2; a stale
 *   base returns stale_base with the latest content, and the retry with the right base succeeds;
 *   Plan mode can still make an artifact the person asked for; delete_artifact asks the person and
 *   deletes on "Delete it". The tool's message records { id, version, action } from the result.
 * - In a scheduled run: the same tools make an artifact (place "scheduled"), and a delete is
 *   refused because no one is there to confirm it.
 * - In a project thread: the thread makes an artifact recorded with its project and thread.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import {
  allMessagesText,
  lastMessageRole,
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  toolResultTexts,
  type FakeLlmServer,
  type FakeToolCall,
  type FakeTurn,
} from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'
import { pickMode } from './support/modes'
import { startThreadsWithoutAsking } from './support/project-page'

const REPLY = 'Hello from the fake model.'
const T = (name: string) => `mcp__session__${name}`
const ARTIFACT_TOOLS = ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'delete_artifact', 'write_artifact_data'].map(T)
const BRIEF = '# Project brief\n\nThe intro runs on for far too long and says very little.\n\nThe plan.'

let llm: FakeLlmServer
/** The brief's id once made (the scripted calls after that name it). */
let briefId = ''
/** The artifact the scheduled run tries to delete. */
let keepId = ''

const call = (name: string, args: Record<string, unknown>): FakeToolCall[] => [{ name: T(name), arguments: args }]

/** The chat's scripted turns: a trigger word in the person's message → the tool calls. */
function chatTurn(text: string): FakeToolCall[] | undefined {
  if (text.includes('ART_BRIEF')) return call('create_artifact', { type: 'doc', name: 'Project brief', description: 'A one-page project brief.', icon: 'file', content: BRIEF })
  if (text.includes('ART_GUIDE')) return call('create_artifact', { type: 'slides' })
  if (text.includes('ART_SHORTER')) return call('update_artifact', { id: briefId, base: 1, edits: [{ old: 'The intro runs on for far too long and says very little.', new: 'A short intro. It has two sentences.' }], changeNote: 'Two-sentence intro' })
  if (text.includes('ART_STALE')) return call('update_artifact', { id: briefId, base: 1, edits: [{ old: 'The plan.', new: 'The plan, in three steps.' }], changeNote: 'Plan detail' })
  if (text.includes('ART_RETRY')) return call('update_artifact', { id: briefId, base: 2, edits: [{ old: 'The plan.', new: 'The plan, in three steps.' }], changeNote: 'Plan detail' })
  if (text.includes('ART_PLAN')) return call('create_artifact', { type: 'doc', name: 'Rollout plan', description: 'The rollout plan the person asked for.', icon: 'list', content: '# Rollout\n\n1. Ship.' })
  if (text.includes('ART_DELETE')) return call('delete_artifact', { id: briefId })
  if (text.includes('ART_SCHEDULED')) return [
    { name: T('create_artifact'), arguments: { type: 'doc', name: 'Daily report', description: 'The daily report.', icon: 'calendar', content: '# Daily report' } },
    { name: T('delete_artifact'), arguments: { id: keepId } },
  ]
  return undefined
}

function chatResponder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  const last = messages[messages.length - 1]
  if (last?.role === 'tool') return { content: 'Done with the artifact.' }
  if (last?.role !== 'user') return undefined
  const calls = chatTurn(lastUserText(body))
  return calls ? { toolCalls: calls } : undefined
}

test.beforeEach(async () => {
  briefId = ''
  keepId = ''
  llm = await startFakeLlmServer({ reply: REPLY, respond: chatResponder, autoModeReview: 'allow' })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>>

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

/** The tool result the model got for the latest turn. */
const lastToolResult = () => {
  const withResults = llm.requests.filter(r => toolResultTexts(r.body).length > 0)
  return toolResultTexts(withResults[withResults.length - 1]?.body).at(-1) ?? ''
}

async function ask(window: Page, prompt: string, expected: string | RegExp): Promise<string> {
  const before = llm.requests.length
  await sendPrompt(window, prompt)
  await expect.poll(() => llm.requests.slice(before).some(r => toolResultTexts(r.body).length > 0), { timeout: 90_000 }).toBe(true)
  await expect.poll(lastToolResult, { timeout: 30_000 }).toMatch(expected)
  return lastToolResult()
}

test('in a chat the agent makes, guides, updates (with a stale base and a retry) and deletes an artifact (ART-13)', async ({ launch }) => {
  test.setTimeout(300_000)
  const running = await launch()
  const { window } = running
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Say hello please')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 90_000 })
  const workspace = await workspaceOf(window)

  // Both backends register the same tools; this is Pi's request.
  const offered = llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0).at(-1)!
  const names = (offered.body.tools as any[]).map(t => t?.function?.name ?? t?.name)
  expect(names).toEqual(expect.arrayContaining(ARTIFACT_TOOLS))

  // create_artifact stores v1 and returns { id, version, type, name }
  const created = JSON.parse(await ask(window, 'Make a one-page project brief as a document ART_BRIEF', /"version": 1/))
  expect(created).toMatchObject({ version: 1, type: 'doc', name: 'Project brief', action: 'created' })
  briefId = created.id
  const afterCreate = await listArtifacts(window, workspace.id)
  expect(afterCreate.map(a => [a.id, a.currentVersion, a.provenance.place])).toEqual([[briefId, 1, 'chat']])
  await expect(window.getByText('Done with the artifact.').first()).toBeVisible({ timeout: 30_000 })
  await screenshot(window, 'art13-1-create-artifact')

  // The tool's message records what it wrote, from the result
  const recorded = await window.evaluate(async (id) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const sessions = await api.getSessions()
    for (const s of sessions) {
      const full = await api.getSessionMessages(s.id)
      const hit = full?.messages?.find((m: any) => m.artifact?.id === id)
      if (hit) return hit.artifact
    }
    return null
  }, briefId)
  expect(recorded).toEqual({ id: briefId, version: 1, action: 'created', type: 'doc', name: 'Project brief' })

  // With only a type: the slides guide, and nothing is written
  const guide = await ask(window, 'What goes into a slides artifact? ART_GUIDE', /GUIDE FOR A SLIDES ARTIFACT/)
  expect(guide).toContain('Nothing is made yet')
  expect((await listArtifacts(window, workspace.id)).length).toBe(1)

  // Edits change only the matched text: v2
  expect(JSON.parse(await ask(window, 'Make the intro two sentences ART_SHORTER', /"version": 2/))).toMatchObject({ id: briefId, version: 2, action: 'updated' })
  const v2 = await window.evaluate(({ ws, id }) => (window as unknown as { electronAPI: Api }).electronAPI.getArtifactVersion(ws, id), { ws: workspace.id, id: briefId })
  expect(v2.content).toBe('# Project brief\n\nA short intro. It has two sentences.\n\nThe plan.')
  await screenshot(window, 'art13-2-update-artifact')

  // A stale base: stale_base with the latest content; the retry with base 2 writes v3
  const stale = await ask(window, 'Add detail to the plan ART_STALE', /stale_base/)
  expect(stale).toContain('A short intro. It has two sentences.')
  expect(stale).toContain('base 2')
  expect((await listArtifacts(window, workspace.id))[0].currentVersion).toBe(2)
  expect(JSON.parse(await ask(window, 'Try again ART_RETRY', /"version": 3/))).toMatchObject({ version: 3 })

  // Plan mode can still make an artifact the person asked for
  await pickMode(window, 'plan')
  const planned = JSON.parse(await ask(window, 'Write the rollout plan as a document ART_PLAN', /"version": 1/))
  expect(planned).toMatchObject({ name: 'Rollout plan', version: 1 })
  expect((await listArtifacts(window, workspace.id)).find(a => a.id === planned.id)?.provenance.mode).toBe('plan')

  // Delete asks the person; "Delete it" deletes the artifact and its versions
  await pickMode(window, 'code')
  await sendPrompt(window, 'Delete the brief ART_DELETE')
  const card = window.locator('[data-user-question-approval="true"]').filter({ visible: true })
  await expect(card).toBeVisible({ timeout: 60_000 })
  await expect(card.locator('[data-user-question-text]')).toContainText('Delete the artifact "Project brief" and all 3 of its versions?')
  await screenshot(window, 'art13-3-delete-confirm')
  await card.locator('[data-user-question-suggestion="0"]').click()
  await expect.poll(lastToolResult, { timeout: 60_000 }).toContain(`Deleted "Project brief" (${briefId})`)
  expect((await listArtifacts(window, workspace.id)).map(a => a.id)).toEqual([planned.id])

  expect(running.pageErrors).toEqual([])
})

test('a scheduled run makes an artifact but cannot delete one: no one is there to confirm (ART-13)', async ({ launch }) => {
  test.setTimeout(300_000)
  const first = await launch()
  await completeOnboardingWithFakeLlm(first.window, llm)
  const workspace = await workspaceOf(first.window)
  const kept = await first.window.evaluate((ws) => (window as unknown as { electronAPI: Api }).electronAPI.createArtifact(ws, {
    type: 'doc', name: 'Keep these notes', description: 'Notes the person keeps.', icon: 'file', content: '# Notes',
  }), workspace.id)
  keepId = kept.id
  await first.app.close()

  writeFileSync(join(workspace.rootPath, 'automations.json'), JSON.stringify({
    version: 2,
    automations: {
      SchedulerTick: [{ name: 'Daily report', cron: '* * * * *', permissionMode: 'allow-all', actions: [{ type: 'prompt', prompt: 'Write the daily report ART_SCHEDULED' }] }],
    },
  }, null, 2))

  const { window, pageErrors } = await launch()
  // The scheduler fires within a minute; the run makes its report and tries to delete the notes.
  await expect.poll(async () => (await listArtifacts(window, workspace.id)).find(a => a.name === 'Daily report')?.provenance.place, { timeout: 120_000, intervals: [2_000] }).toBe('scheduled')
  // The delete reaches the tool (Execute, so no permission mode stops it first) and is refused there.
  await expect.poll(() => llm.requests.some(r => toolResultTexts(r.body).some(t => t.includes('No one is here to confirm a delete'))), { timeout: 60_000 }).toBe(true)
  const after = await listArtifacts(window, workspace.id)
  expect(after.some(a => a.id === keepId)).toBe(true)
  expect(pageErrors).toEqual([])
})

// ── A project thread ──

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

function thread(body: any, report: string, create: string | undefined): FakeTurn | undefined {
  if (!allMessagesText(body).includes('"Launch notes"')) return undefined
  const tools = ((body.messages ?? []) as any[]).filter(m => m.role === 'tool').length
  if (lastMessageRole(body) === 'user' && create) {
    return { toolCalls: [{ name: create, arguments: { type: 'doc', name: 'Launch notes', description: 'Notes for the launch.', icon: 'rocket', content: '# Launch notes' } }] }
  }
  if (lastMessageRole(body) === 'tool' && tools === 1) {
    return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Drafted the launch notes.', did: 'Made the Launch notes artifact.' } }] }
  }
  return { content: 'Reported.' }
}

const answerOpenDialog = (app: ElectronApplication, paths: string[]) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths })) as typeof dialog.showOpenDialog
  }, paths)

test('a project thread makes an artifact recorded with its project and thread (ART-13)', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  await llm.close()
  llm = await startFakeLlmServer({
    reply: 'ok',
    respond: (body) => {
      const startThread = offeredToolName(body, /start_thread$/)
      if (startThread) return coordinator(body, startThread)
      const report = offeredToolName(body, /report_to_project$/)
      if (report) return thread(body, report, offeredToolName(body, /create_artifact$/))
      return undefined
    },
  })
  const { app, window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: any }).electronAPI
    await api.threads.setSettings({ enabled: true, exploreOnFirstOpen: false, maxAtOnce: 3 })
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  const workspace = await workspaceOf(window)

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

  await expect.poll(async () => (await listArtifacts(window, workspace.id)).find(a => a.name === 'Launch notes')?.provenance.place, { timeout: 120_000 }).toBe('thread')
  const notes = (await listArtifacts(window, workspace.id)).find(a => a.name === 'Launch notes')
  expect(notes.provenance.projectId).toBeTruthy()
  expect(notes.provenance.threadId).toBeTruthy()
  expect(notes.owner).toMatchObject({ kind: 'thread', projectId: notes.provenance.projectId, threadId: notes.provenance.threadId })
  await screenshot(window, 'art13-4-thread')
  expect(pageErrors).toEqual([])
})
