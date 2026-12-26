/**
 * The shared end-to-end harness for artifacts (ART-11, #244). Every artifacts e2e test uses
 * these helpers, so tests written in parallel by different lanes seed, script, open and check
 * artifacts the same way.
 *
 * - Fixtures: `artifactFixture(name)` gives one artifact of each type (doc, code, html, svg,
 *   mermaid, slides, design, sheet, data, whiteboard), a page with a data store and a page that
 *   breaks the page contract, from `e2e/fixtures/artifacts/`.
 * - Seeding: `seedArtifact` makes one through the artifacts RPC, from a chat, a project chat
 *   (a session bound to a project) or a project's coordinator, so the server records the place
 *   from the session (ART-08). A thread, scheduled or automation place has no RPC on purpose
 *   (provenance never comes from input), so those are written into the store directly: the one
 *   place in the harness that writes the record itself (`seedArtifactOnDisk`).
 * - Scripting: `ArtifactScript` scripts `create_artifact`, `update_artifact`, `read_artifact` and
 *   `list_artifacts` calls on a trigger word for the fake model and keeps the results the agent got.
 * - Opening: `openArtifactPage` (the full viewer), `openArtifactsHome` (the gallery, ART-27),
 *   `openPageByName` (a page in its own view), `openArtifactInPanel` (from its card in the chat, ART-22).
 * - Checking: `readVersionFromDisk`, `stubNextSave` + `readExport` (magic bytes, then parsed),
 *   `modelSaw` (the system prompt and tool list the model got), `blockNetwork` + `expectOnlyModelRequests`,
 *   `makeFixtureFolder` + `expectCleanGit`, and `expectLightAndDark` (toHaveScreenshot in both themes).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync, strFromU8 } from 'fflate'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from '@playwright/test'
import type { ArtifactConfig, ArtifactPlace, ArtifactType, ArtifactVersion } from '@nexgile/core/types'
import { artifactPaths, createArtifact as writeArtifactRecord } from '@nexgile/shared/artifacts/store'
import { messageText, type FakeLlmServer, type FakeResponder, type FakeToolCall, type RecordedRequest } from './fake-llm-server'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI

// ─── Fixtures ────────────────────────────────────────────────────────────────

export const ARTIFACT_FIXTURES_DIR = fileURLToPath(new URL('../fixtures/artifacts/', import.meta.url))

export interface ArtifactFixture {
  type: ArtifactType
  name: string
  description: string
  icon: string
  language?: string
  /** The file in `fixtures/artifacts/`. */
  file: string
  content: string
}

const FIXTURES = {
  doc: { type: 'doc', name: 'Launch plan', description: 'A one-page plan for the beta launch.', icon: 'rocket', file: 'doc.md' },
  code: { type: 'code', name: 'Paginate helper', description: 'Splits a list into pages of a given size.', icon: 'code', language: 'typescript', file: 'code.ts' },
  html: { type: 'html', name: 'Release checklist', description: 'What to tick before the beta ships.', icon: 'list', file: 'page.html' },
  svg: { type: 'svg', name: 'Harbor logo', description: 'A round logo with a wave.', icon: 'image', file: 'logo.svg' },
  mermaid: { type: 'mermaid', name: 'Sign-in flow', description: 'How the app decides what to show after opening.', icon: 'flow', file: 'flow.mmd' },
  slides: { type: 'slides', name: 'Beta launch deck', description: 'Three slides on what ships on Friday.', icon: 'presentation', file: 'deck.json' },
  design: { type: 'design', name: 'Sign-in screen', description: 'A phone sign-in screen.', icon: 'phone', file: 'design.json' },
  sheet: { type: 'sheet', name: 'Trip budget', description: 'Flights and hotel with a total.', icon: 'table', file: 'sheet.json' },
  data: { type: 'data', name: 'Build health', description: 'Build time over the last three runs.', icon: 'chart', file: 'data.json' },
  whiteboard: { type: 'whiteboard', name: 'Checkout retro', description: 'What went well and what to change.', icon: 'board', file: 'whiteboard.json' },
  /** A page that reads its numbers from the page data store (craft-pages/v1 bridge). */
  'page-data-store': { type: 'html', name: 'Sign-up counter', description: 'Today\'s sign-ups from the data store.', icon: 'chart', file: 'page-data-store.html' },
  /** A page that breaks the page contract: no doctype or viewport, network, raw colours, a 1200px box, alert. */
  'page-breaks-contract': { type: 'html', name: 'Broken page', description: 'A page that breaks the page contract on purpose.', icon: 'warning', file: 'page-breaks-contract.html' },
} as const satisfies Record<string, Omit<ArtifactFixture, 'content'>>

export type ArtifactFixtureName = keyof typeof FIXTURES

/** One fixture of each type, in ARTIFACT_TYPES order. */
/**
 * The long tasks (each over 50 ms, the Long Tasks API's own line) that fail a scroll test. Linux and Windows: every
 * one. GitHub's macOS runner (a virtual machine without a GPU) shows single 50 to 200 ms tasks from run to run on the
 * same code (the 500-item gallery: 56 ms, then none, then 197 and 165 ms in runs 48623266650 and 48704482588), so
 * there only one past 250 ms fails, which drawing everything at once (seconds) still is.
 */
export const tooLongTasks = (durations: number[]): number[] =>
  durations.filter(ms => ms > (process.platform === 'darwin' ? 250 : 50))

export const TYPE_FIXTURES = ['doc', 'code', 'html', 'svg', 'mermaid', 'slides', 'design', 'sheet', 'data', 'whiteboard'] as const satisfies readonly ArtifactFixtureName[]

export function artifactFixture(name: ArtifactFixtureName): ArtifactFixture {
  const meta: Omit<ArtifactFixture, 'content'> = FIXTURES[name]
  return { ...meta, content: readFileSync(join(ARTIFACT_FIXTURES_DIR, meta.file), 'utf8') }
}

// ─── The workspace ───────────────────────────────────────────────────────────

export interface WorkspaceRef {
  id: string
  /** The workspace's folder (artifacts live in `<rootPath>/artifacts/<id>/`). */
  rootPath: string
}

export async function currentWorkspace(window: Page): Promise<WorkspaceRef> {
  return window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace!.id, rootPath: workspace!.rootPath }
  })
}

// ─── Seeding ─────────────────────────────────────────────────────────────────

/**
 * Where a seeded artifact comes from:
 * - `none`: the person made it in the app (no session; owner the person);
 * - `chat`: a chat (place `chat`);
 * - `project`: a chat of a project (place `chat` with the project);
 * - `project-chat`: a project's coordinator (place `project-chat`);
 * - `thread`, `scheduled`, `automation`: written into the store with that provenance.
 */
export type SeedPlace = 'none' | 'chat' | 'project' | 'project-chat' | 'thread' | 'scheduled' | 'automation'

export interface SeedOptions {
  place?: SeedPlace
  /** Overrides of the fixture's fields. */
  name?: string
  description?: string
  content?: string
  /** For `project` and `project-chat` (a project is made when absent), and `thread`. */
  projectId?: string
  /** For `thread`. */
  threadId?: string
  /** For `chat`, `project`: a session to make it from instead of a new one. */
  sessionId?: string
}

export interface SeededArtifact {
  config: ArtifactConfig
  /** The session it was made from, if any. */
  sessionId?: string
  projectId?: string
}

/** A project made through RPC; returns its id. */
export async function createProjectViaRpc(window: Page, ws: WorkspaceRef, name: string, workingDirectory?: string): Promise<string> {
  return window.evaluate(async ({ ws, name, workingDirectory }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const project = await api.createProject(ws, { name, ...(workingDirectory ? { workingDirectory } : {}) })
    return project.id
  }, { ws: ws.id, name, workingDirectory })
}

/** A session made through RPC (`projectId` binds it; `coordinator` makes it the project's coordinator). */
export async function createSessionViaRpc(window: Page, ws: WorkspaceRef, options: { projectId?: string; coordinator?: boolean; name?: string; workingDirectory?: string } = {}): Promise<string> {
  return window.evaluate(async ({ ws, options }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const session = await api.createSession(ws, {
      name: options.name ?? 'Seeded chat',
      workingDirectory: options.workingDirectory ?? 'none',
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.coordinator ? { modeSlug: 'coordinator', modeLocked: true, hidden: true } : {}),
    })
    return session.id
  }, { ws: ws.id, options })
}

/** Makes an artifact from `fixture` (or any content) in the given place. */
export async function seedArtifact(window: Page, ws: WorkspaceRef, fixture: ArtifactFixtureName | ArtifactFixture, options: SeedOptions = {}): Promise<SeededArtifact> {
  const base = typeof fixture === 'string' ? artifactFixture(fixture) : fixture
  const input = {
    type: base.type,
    name: options.name ?? base.name,
    description: options.description ?? base.description,
    icon: base.icon,
    content: options.content ?? base.content,
    ...(base.language ? { language: base.language } : {}),
  }
  const place = options.place ?? 'none'
  if (place === 'thread' || place === 'scheduled' || place === 'automation') {
    return seedArtifactOnDisk(window, ws, input, place, options)
  }
  let projectId = options.projectId
  let sessionId = options.sessionId
  if ((place === 'project' || place === 'project-chat') && !projectId) projectId = await createProjectViaRpc(window, ws, 'Seeded project')
  if (place !== 'none' && !sessionId) sessionId = await createSessionViaRpc(window, ws, { projectId, coordinator: place === 'project-chat' })
  const config = await window.evaluate(async ({ ws, input, sessionId }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.createArtifact(ws, { ...input, ...(sessionId ? { sessionId } : {}) } as never)
  }, { ws: ws.id, input, sessionId })
  return { config, ...(sessionId ? { sessionId } : {}), ...(projectId ? { projectId } : {}) }
}

/**
 * Writes an artifact record with a thread, scheduled or automation provenance straight into the
 * store, then has the app announce it (a pin change through RPC), so open lists show it. ART-08
 * gives no caller a way to set provenance, which is why this is the one write the harness does
 * itself; tests that need the real path run a thread or a scheduled task with `ArtifactScript`.
 */
export async function seedArtifactOnDisk(
  window: Page,
  ws: WorkspaceRef,
  input: { type: ArtifactType; name: string; description: string; icon: string; content: string; language?: string },
  place: Extract<ArtifactPlace, 'thread' | 'scheduled' | 'automation'>,
  options: Pick<SeedOptions, 'projectId' | 'threadId' | 'sessionId'> = {},
): Promise<SeededArtifact> {
  const sessionId = options.sessionId ?? `seeded-${place}-session`
  const projectId = options.projectId ?? (place === 'thread' ? 'seeded-project' : undefined)
  const threadId = place === 'thread' ? options.threadId ?? 'seeded-thread' : undefined
  const provenance = {
    sessionId,
    turnId: 'seeded-turn',
    place,
    createdBy: 'agent' as const,
    ...(projectId ? { projectId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(place !== 'thread' ? { runId: `seeded-${place}-run` } : {}),
  }
  const owner = place === 'thread'
    ? { kind: 'thread' as const, projectId: projectId!, threadId: threadId!, sessionId }
    : { kind: 'session' as const, sessionId }
  const { config } = await writeArtifactRecord(ws.rootPath, { ...input, provenance, owner })
  await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    await api.pinArtifact(ws, id, false)
  }, { ws: ws.id, id: config.id })
  return { config, sessionId, ...(projectId ? { projectId } : {}) }
}

/** Every artifact of the workspace, through RPC. */
export async function listArtifactsViaRpc(window: Page, ws: WorkspaceRef): Promise<ArtifactConfig[]> {
  return window.evaluate(async (ws) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return api.listArtifacts(ws)
  }, ws.id)
}

/** Waits until the workspace has an artifact `match` accepts, and returns it. */
export async function waitForArtifact(window: Page, ws: WorkspaceRef, match: (artifact: ArtifactConfig) => boolean, timeout = 60_000): Promise<ArtifactConfig> {
  let found: ArtifactConfig | undefined
  await expect.poll(async () => {
    found = (await listArtifactsViaRpc(window, ws)).find(match)
    return !!found
  }, { timeout, message: 'waiting for the artifact to be made' }).toBe(true)
  return found!
}

// ─── Reading versions from disk ──────────────────────────────────────────────

export interface VersionOnDisk {
  meta: ArtifactVersion
  content: string
  /** The folder holding `content` and `version.json`. */
  dir: string
}

/** Version `n` (the current one when absent) as stored, read without the app. */
export function readVersionFromDisk(ws: WorkspaceRef, id: string, n?: number): VersionOnDisk {
  const paths = artifactPaths(ws.rootPath, id)
  const config = JSON.parse(readFileSync(paths.config, 'utf8')) as ArtifactConfig
  const version = paths.version(n ?? config.currentVersion)
  return {
    meta: JSON.parse(readFileSync(version.meta, 'utf8')) as ArtifactVersion,
    content: readFileSync(version.content, 'utf8'),
    dir: version.dir,
  }
}

/** The version numbers stored for an artifact, from its versions folder. */
export function versionsOnDisk(ws: WorkspaceRef, id: string): number[] {
  return readdirSync(artifactPaths(ws.rootPath, id).versions).filter(name => /^\d{4}$/.test(name)).map(Number).sort((a, b) => a - b)
}

// ─── Scripted tool calls ─────────────────────────────────────────────────────

/** The fake model's name for a session tool on the Pi backend. */
export const sessionTool = (name: string) => `mcp__session__${name}`

/** A tool call whose arguments may be worked out when the model makes it (an id made earlier). */
export type ScriptedCall = FakeToolCall | (() => FakeToolCall)

export interface CreateArtifactArgs {
  type: ArtifactType
  name?: string
  description?: string
  icon?: string
  content?: string
  src?: string
  language?: string
}

export const createArtifactCall = (args: CreateArtifactArgs): FakeToolCall => ({ name: sessionTool('create_artifact'), arguments: { ...args } })

/** `create_artifact` with a fixture's fields. */
export function createFixtureCall(name: ArtifactFixtureName, overrides: Partial<CreateArtifactArgs> = {}): FakeToolCall {
  const fixture = artifactFixture(name)
  return createArtifactCall({
    type: fixture.type,
    name: fixture.name,
    description: fixture.description,
    icon: fixture.icon,
    content: fixture.content,
    ...(fixture.language ? { language: fixture.language } : {}),
    ...overrides,
  })
}

export const updateArtifactCall = (
  id: string,
  base: number,
  change: { content: string } | { edits: Array<{ old: string; new: string }> },
  changeNote: string,
): FakeToolCall => ({ name: sessionTool('update_artifact'), arguments: { id, base, ...change, changeNote } })

export const readArtifactCall = (id: string, version?: number): FakeToolCall => ({
  name: sessionTool('read_artifact'),
  arguments: { id, ...(version ? { version } : {}) },
})

export const listArtifactsCall = (filters: { projectId?: string; threadId?: string; type?: ArtifactType; query?: string } = {}): FakeToolCall => ({
  name: sessionTool('list_artifacts'),
  arguments: { ...filters },
})

export interface ScriptedResult {
  /** The trigger word whose turn made the call. */
  trigger: string
  /** The tool's name as the model called it. */
  tool: string
  /** The text the agent got back. */
  text: string
  /** The text parsed as JSON when it is (create/update results), else undefined. */
  json?: any
}

/**
 * Scripted turns for the fake model: a person's message containing a trigger makes that trigger's
 * calls; once their results come back the model answers `reply`. The results are kept, so a test
 * reads the id `create_artifact` returned and scripts the update with it.
 *
 * ```ts
 * const script = new ArtifactScript()
 *   .on('MAKE_PLAN', createFixtureCall('doc'))
 *   .on('SHORTER', () => updateArtifactCall(script.lastId(), 1, { edits: [...] }, 'Shorter'))
 * llm = await startFakeLlmServer({ reply: 'OK', respond: script.responder })
 * ```
 */
export class ArtifactScript {
  readonly results: ScriptedResult[] = []
  private readonly triggers: Array<{ trigger: string; calls: ScriptedCall[] }> = []
  private pending: string | undefined

  constructor(private readonly reply = 'Done with the artifact.') {}

  on(trigger: string, ...calls: ScriptedCall[]): this {
    this.triggers.push({ trigger, calls })
    return this
  }

  /** The id the latest create_artifact (or update_artifact) result named. */
  lastId(): string {
    const result = [...this.results].reverse().find(r => typeof r.json?.id === 'string')
    if (!result) throw new Error('No create_artifact or update_artifact result has an id yet.')
    return result.json.id as string
  }

  /** The results of one tool, oldest first. */
  resultsOf(tool: string): ScriptedResult[] {
    return this.results.filter(r => r.tool === tool || r.tool === sessionTool(tool))
  }

  readonly responder: FakeResponder = (body: any) => {
    // Only the agent's own requests carry tools (titles and side questions do not).
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
    const last = messages[messages.length - 1]
    if (last?.role === 'tool') {
      this.recordResults(messages)
      return { content: this.reply }
    }
    if (last?.role !== 'user') return undefined
    const text = messageText(last)
    const match = this.triggers.find(t => text.includes(t.trigger))
    if (!match) return undefined
    this.pending = match.trigger
    return { toolCalls: match.calls.map(call => (typeof call === 'function' ? call() : call)) }
  }

  private recordResults(messages: any[]): void {
    let start = messages.length
    while (start > 0 && messages[start - 1]?.role === 'tool') start--
    const assistant = messages[start - 1]
    const names = new Map<string, string>()
    for (const call of Array.isArray(assistant?.tool_calls) ? assistant.tool_calls : []) names.set(call?.id, call?.function?.name ?? '')
    const trigger = this.pending ?? ''
    for (const message of messages.slice(start)) {
      const text = messageText(message)
      // The same request is sent again when the agent retries; keep each result once.
      if (this.results.some(r => r.text === text && r.trigger === trigger)) continue
      let json: any
      try {
        json = JSON.parse(text)
      } catch {
        json = undefined
      }
      this.results.push({ trigger, tool: names.get(message.tool_call_id) ?? '', text, ...(json !== undefined ? { json } : {}) })
    }
  }
}

// ─── What the model saw ──────────────────────────────────────────────────────

export interface ModelView {
  request: RecordedRequest
  systemPrompt: string
  toolNames: string[]
}

/** Every tool name a chat request offered. */
export function toolNamesOf(body: any): string[] {
  const tools: any[] = Array.isArray(body?.tools) ? body.tools : []
  return tools.map(t => t?.function?.name ?? t?.name).filter((name): name is string => typeof name === 'string')
}

/** The system prompt and tool list of the agent's first request for the turn whose message contains `marker`. */
export async function modelSaw(llm: FakeLlmServer, marker: string, timeout = 60_000): Promise<ModelView> {
  const find = () => llm.requests.find(r => r.method === 'POST' && toolNamesOf(r.body).length > 0 && JSON.stringify(r.body?.messages ?? []).includes(marker))
  await expect.poll(() => !!find(), { timeout, message: `waiting for the model request with ${marker}` }).toBe(true)
  const request = find()!
  const messages: any[] = Array.isArray(request.body?.messages) ? request.body.messages : []
  const systemPrompt = messages.filter(m => m?.role === 'system' || m?.role === 'developer').map(m => messageText(m)).join('\n')
  return { request, systemPrompt, toolNames: toolNamesOf(request.body) }
}

// ─── Opening ─────────────────────────────────────────────────────────────────

/** Moves the app to a route with its in-window navigation event (lib/navigate.ts). */
/**
 * Waits until a window that just opened has put back the place it reopens at. The app does that once the sessions
 * have loaded, and a page opened before then is replaced by it: on GitHub's macOS runner that is seconds after the
 * window shows (the gallery opened, then the last chat replaced it: artifacts-policy-managed and
 * artifacts-navigation, Tests run 48704482588). The restore leaves its mark in `history.state`.
 */
export async function waitForRestoredPlace(window: Page): Promise<void> {
  await expect.poll(() => window.evaluate(() => typeof (history.state as { seq?: unknown } | null)?.seq === 'number'), { timeout: 60_000 }).toBe(true)
}

export async function navigateTo(window: Page, route: string): Promise<void> {
  await window.evaluate((route) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true }))
  }, route)
}

/** Opens an artifact in the full page viewer (at `version` when given) and waits for it. */
export async function openArtifactPage(window: Page, id: string, version?: number): Promise<Locator> {
  await navigateTo(window, version ? `artifacts/${id}/v/${version}` : `artifacts/${id}`)
  const view = window.getByTestId('artifact-view')
  await expect(view).toHaveAttribute('data-artifact-id', id)
  if (version) await expect(view.getByTestId('artifact-version-label')).toHaveText(new RegExp(`^v${version} of \\d+$`))
  return view
}

/**
 * Opens a page (an html artifact since ART-10) in its own page view, by name. The Pages home is
 * the Artifacts gallery since ART-27 (#260), whose cards open the artifact viewer instead.
 */
export async function openPageByName(window: Page, name: string): Promise<void> {
  const slug = await window.evaluate(async (name) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const pages = await api.getPages(workspace!.id)
    return pages.find(page => page.config.name === name)?.config.slug
  }, name)
  if (!slug) throw new Error(`No page named "${name}"`)
  await navigateTo(window, `pages/page/${slug}`)
  await expect(window.getByRole('button', { name: 'Back to creations', exact: true }).first()).toBeVisible()
}

/** Opens the Artifacts gallery (ART-27 #260) and returns its root. */
export async function openArtifactsHome(window: Page): Promise<Locator> {
  await navigateTo(window, 'artifacts')
  const home = window.getByTestId('artifacts-gallery')
  await expect(home).toBeVisible()
  return home
}

/** The card for version `version` of an artifact in the open chat. */
export const artifactCard = (window: Page, id: string, version?: number) =>
  window.locator(`[data-testid="artifact-card"][data-artifact-id="${id}"]${version ? `[data-artifact-version="${version}"]` : ''}`).last()

/** Opens an artifact beside the chat from its card (ART-22) and returns the panel. */
export async function openArtifactInPanel(window: Page, id: string, version?: number): Promise<Locator> {
  const panel = window.getByTestId('artifact-side-panel')
  const card = artifactCard(window, id, version)
  await expect(card).toBeVisible({ timeout: 60_000 })
  if (!(await panel.isVisible()) || (await panel.getAttribute('data-artifact-id')) !== id) {
    await card.getByRole('button', { name: /^Open / }).first().click()
  }
  await expect(panel).toHaveAttribute('data-artifact-id', id)
  return panel
}

/**
 * Presses a tool of a creation's header, such as Copy or Download. A header without room for it has it in its ⋯ menu: how
 * much room there is depends on the kind of creation, its permissions and the width of the panel.
 */
export async function pressArtifactTool(window: Page, view: Locator, name: string): Promise<void> {
  const header = view.locator('[data-panel-header]')
  const button = header.getByRole('button', { name, exact: true })
  const more = header.getByRole('button', { name: 'More', exact: true })
  await expect(button.or(more).first()).toBeVisible()
  if (await button.isVisible()) return button.click()
  await more.click()
  await window.getByRole('menuitem', { name, exact: true }).click()
}

// ─── Exported files ──────────────────────────────────────────────────────────

/**
 * Answers the app's next Save dialogs with a path in `folder` (the name the app offered), so an
 * export or Download writes there. Returns the folder; use `waitForSavedFile` to get the file.
 */
export async function stubNextSave(app: ElectronApplication, folder: string): Promise<string> {
  mkdirSync(folder, { recursive: true })
  await app.evaluate(({ dialog }, folder) => {
    const sep = process.platform === 'win32' ? '\\' : '/'
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      const options = (args.length > 1 ? args[1] : args[0]) as { defaultPath?: string } | undefined
      const offered = (options?.defaultPath ?? 'download').split(/[\\/]/).pop() || 'download'
      return { canceled: false, filePath: `${folder}${sep}${offered}` }
    }) as typeof dialog.showSaveDialog
  }, folder)
  return folder
}

/** The first file in `folder` ending with `extension`, once it is written and no longer growing. */
export async function waitForSavedFile(folder: string, extension: string, timeout = 30_000): Promise<string> {
  let found = ''
  let lastSize = -1
  await expect.poll(() => {
    const name = existsSync(folder) ? readdirSync(folder).find(file => file.toLowerCase().endsWith(extension.toLowerCase())) : undefined
    if (!name) return false
    found = join(folder, name)
    const size = statSync(found).size
    const settled = size > 0 && size === lastSize
    lastSize = size
    return settled
  }, { timeout, intervals: [250], message: `waiting for a ${extension} file in ${folder}` }).toBe(true)
  return found
}

export type ExportKind = 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'zip' | 'png' | 'svg' | 'html' | 'csv' | 'json' | 'md' | 'txt'

export interface ExportedFile {
  kind: ExportKind
  bytes: Buffer
  /** pdf: pages; docx/pptx/xlsx/zip: entry names; png: width and height; csv: rows; json: the value; text kinds: the text. */
  pages?: number
  entries?: string[]
  /** Text of an entry of a zip-based file (OOXML parts). */
  entry?: (name: string) => string
  width?: number
  height?: number
  rows?: string[][]
  json?: unknown
  text?: string
}

const MAGIC: Partial<Record<ExportKind, number[]>> = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // %PDF-
  docx: [0x50, 0x4b, 0x03, 0x04],
  pptx: [0x50, 0x4b, 0x03, 0x04],
  xlsx: [0x50, 0x4b, 0x03, 0x04],
  zip: [0x50, 0x4b, 0x03, 0x04],
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
}

/** The part an OOXML file of each kind must have. */
const OOXML_MAIN: Partial<Record<ExportKind, string>> = {
  docx: 'word/document.xml',
  pptx: 'ppt/presentation.xml',
  xlsx: 'xl/workbook.xml',
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/**
 * Reads an exported file: fails unless its first bytes are those of `kind`, then parses it
 * (PDF pages, OOXML parts, PNG size, CSV rows, JSON, text).
 */
export function readExport(path: string, kind: ExportKind): ExportedFile {
  const bytes = readFileSync(path)
  const magic = MAGIC[kind]
  if (magic) {
    const head = [...bytes.subarray(0, magic.length)]
    expect(head, `${path} does not start with the ${kind} signature`).toEqual(magic)
  }
  const result: ExportedFile = { kind, bytes }
  switch (kind) {
    case 'pdf': {
      const text = bytes.toString('latin1')
      result.pages = (text.match(/\/Type\s*\/Page(?!s)/g) ?? []).length
      expect(result.pages, `${path} has no pages`).toBeGreaterThan(0)
      break
    }
    case 'docx':
    case 'pptx':
    case 'xlsx':
    case 'zip': {
      const files = unzipSync(new Uint8Array(bytes))
      result.entries = Object.keys(files)
      result.entry = (name: string) => {
        const file = files[name]
        if (!file) throw new Error(`${path} has no ${name}`)
        return strFromU8(file)
      }
      const main = OOXML_MAIN[kind]
      if (main) {
        expect(result.entries, `${path} is not a ${kind}`).toContain('[Content_Types].xml')
        expect(result.entries, `${path} is not a ${kind}`).toContain(main)
      }
      break
    }
    case 'png':
      result.width = bytes.readUInt32BE(16)
      result.height = bytes.readUInt32BE(20)
      break
    case 'svg': {
      const text = bytes.toString('utf8')
      expect(text, `${path} is not an SVG`).toMatch(/<svg[\s>]/)
      result.text = text
      break
    }
    case 'html': {
      const text = bytes.toString('utf8')
      expect(text.trimStart().slice(0, 15).toLowerCase(), `${path} is not an HTML document`).toBe('<!doctype html>')
      result.text = text
      break
    }
    case 'csv':
      result.text = bytes.toString('utf8').replace(/^﻿/, '')
      result.rows = parseCsv(result.text)
      break
    case 'json':
      result.text = bytes.toString('utf8')
      result.json = JSON.parse(result.text)
      break
    default:
      result.text = bytes.toString('utf8')
  }
  return result
}

// ─── Network ─────────────────────────────────────────────────────────────────

export interface NetworkLog {
  /** Every http(s)/ws(s) address a window, frame or the main process asked for, in order. */
  requests: () => Promise<Array<{ url: string; from: 'renderer' | 'main'; blocked: boolean }>>
}

const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1)$/i

/** Whether an address leaves this machine. */
export function isOutsideAddress(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (!/^(https?|wss?|ftp):$/.test(parsed.protocol)) return false
  return !LOOPBACK.test(parsed.hostname)
}

/**
 * Blocks every request that leaves this machine for the rest of the test and records them: the
 * windows' and frames' requests in every session (and sessions made later), and the main process's
 * own `fetch`. Requests to this machine (the app's own server, the fake model) go through.
 * The agent's subprocesses are not covered; their only requests are to the model, which the fake
 * server records (`llm.requests`).
 */
export async function blockNetwork(app: ElectronApplication): Promise<NetworkLog> {
  await app.evaluate(({ app: electronApp, session, webContents }) => {
    const g = globalThis as unknown as { __e2eNetwork?: { log: Array<{ url: string; from: 'renderer' | 'main'; blocked: boolean }>; seen: WeakSet<object> } }
    if (g.__e2eNetwork) return
    const state = { log: [] as Array<{ url: string; from: 'renderer' | 'main'; blocked: boolean }>, seen: new WeakSet<object>() }
    g.__e2eNetwork = state
    const outside = (url: string) => {
      try {
        const parsed = new URL(url)
        if (!/^(https?|wss?|ftp):$/.test(parsed.protocol)) return false
        return !/^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|::1)$/i.test(parsed.hostname)
      } catch {
        return false
      }
    }
    const watch = (ses: Electron.Session) => {
      if (state.seen.has(ses)) return
      state.seen.add(ses)
      ses.webRequest.onBeforeRequest((details, callback) => {
        const blocked = outside(details.url)
        if (/^(https?|wss?|ftp):/.test(details.url)) state.log.push({ url: details.url, from: 'renderer', blocked })
        callback({ cancel: blocked })
      })
    }
    watch(session.defaultSession)
    for (const contents of webContents.getAllWebContents()) watch(contents.session)
    electronApp.on('session-created', watch)
    const realFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const blocked = outside(url)
      state.log.push({ url, from: 'main', blocked })
      if (blocked) throw new TypeError(`fetch blocked by the e2e network block: ${url}`)
      return realFetch(input, init)
    }) as typeof fetch
  })
  return {
    requests: () => app.evaluate(() => [...((globalThis as unknown as { __e2eNetwork?: { log: Array<{ url: string; from: 'renderer' | 'main'; blocked: boolean }> } }).__e2eNetwork?.log ?? [])]),
  }
}

/**
 * Fails when anything but the model was asked for: no request may leave this machine, and the
 * fake model must have had at least one request (the test did reach it).
 */
export async function expectOnlyModelRequests(log: NetworkLog, llm?: FakeLlmServer): Promise<void> {
  const outside = (await log.requests()).filter(r => isOutsideAddress(r.url))
  expect(outside.map(r => `${r.from}: ${r.url}`), 'requests that left this machine').toEqual([])
  if (llm) expect(llm.requests.length, 'the model got no request').toBeGreaterThan(0)
}

// ─── A fixture folder in git ─────────────────────────────────────────────────

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' })
}

/** A git repository with one commit (a README and `src/index.ts`), for checks that nothing writes into it. */
export function makeFixtureFolder(folder: string): string {
  mkdirSync(join(folder, 'src'), { recursive: true })
  writeFileSync(join(folder, 'README.md'), '# Fixture app\n\nA small folder the artifacts tests point the app at.\n')
  writeFileSync(join(folder, 'src', 'index.ts'), 'export const greeting = \'hello\'\n')
  git(folder, 'init', '-q', '-b', 'main')
  git(folder, 'add', '-A')
  git(folder, 'commit', '-q', '-m', 'Fixture')
  return folder
}

/**
 * Makes `folder` the working folder new chats start in (the workspace's default), so a test's
 * chat works in the fixture folder. Call before starting the chat; the chat asks to trust it.
 */
export function useFolderForNewChats(configDir: string, folder: string): void {
  const workspacesDir = join(configDir, 'workspaces')
  for (const slug of readdirSync(workspacesDir)) {
    const file = join(workspacesDir, slug, '.nexgile', 'config.json')
    if (!existsSync(file)) continue
    const config = JSON.parse(readFileSync(file, 'utf8'))
    config.defaults = { ...(config.defaults ?? {}), workingDirectory: folder }
    writeFileSync(file, JSON.stringify(config, null, 2))
  }
}

/** `git status --porcelain` in `folder`, as lines (ignored files are not listed). */
export function gitStatus(folder: string): string[] {
  return git(folder, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean)
}

/** Fails when anything in `folder` changed since its last commit (files the test chose to write may be allowed). */
export function expectCleanGit(folder: string, allowed: readonly string[] = []): void {
  const changed = gitStatus(folder).filter(line => !allowed.some(path => line.slice(3).replace(/\\/g, '/') === path))
  expect(changed, `git status --porcelain in ${folder}`).toEqual([])
}

// ─── Light and dark screenshots ──────────────────────────────────────────────

export type AppTheme = 'light' | 'dark'

/** Puts the app in `theme` (the OS theme it follows) and waits for the window to draw it. */
export async function setAppTheme(app: ElectronApplication, window: Page, theme: AppTheme): Promise<void> {
  await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, theme)
  if (theme === 'dark') await expect(window.locator('html')).toHaveClass(/\bdark\b/)
  else await expect(window.locator('html')).not.toHaveClass(/\bdark\b/)
  await window.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

/**
 * Compares `target` with its Linux baseline `name` (next to the test, `-linux.png`). Windows and macOS draw text
 * and edges differently, so their pictures are attached to the test instead, as artifacts-templates.e2e.ts does:
 * a baseline per system could only be made on CI, and every visual change would leave those runs red until
 * someone committed them (DSK-06, 10 Dec 2026). The rest of the test runs everywhere.
 */
export async function expectScreenshot(
  target: Locator,
  name: string,
  options: { maxDiffPixelRatio?: number; mask?: Locator[]; caret?: 'hide' | 'initial' } = {},
): Promise<void> {
  const shot = { animations: 'disabled' as const, ...(options.caret ? { caret: options.caret } : {}), ...(options.mask ? { mask: options.mask } : {}) }
  if (process.platform === 'linux') {
    await expect(target).toHaveScreenshot(name, { ...shot, maxDiffPixelRatio: options.maxDiffPixelRatio ?? 0.01 })
  } else {
    await test.info().attach(name, { body: await target.screenshot(shot), contentType: 'image/png' })
  }
}

/**
 * Compares `target` with its baselines in light and dark (`<name>-light.png`, `<name>-dark.png`
 * next to the test, on Linux: `expectScreenshot`), and keeps copies in E2E_SCREENSHOT_DIR when set.
 * The app is left in light. Mask anything that changes from run to run (a date, a "1s ago").
 */
export async function expectLightAndDark(
  app: ElectronApplication,
  window: Page,
  target: Locator,
  name: string,
  options: { maxDiffPixelRatio?: number; settleMs?: number; mask?: Locator[] } = {},
): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    if (options.settleMs) await window.waitForTimeout(options.settleMs)
    await expectScreenshot(target, `${name}-${theme}.png`, { caret: 'hide', maxDiffPixelRatio: options.maxDiffPixelRatio, mask: options.mask })
    const dir = process.env.E2E_SCREENSHOT_DIR
    if (dir) await window.screenshot({ path: join(dir, `${name}-${theme}.png`) })
  }
  await setAppTheme(app, window, 'light')
}
