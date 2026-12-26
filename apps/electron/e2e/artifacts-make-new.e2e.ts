/**
 * ART-29 (#262): "Make something new", end to end, with a scripted model.
 *
 * - The gallery's row: tiles Docs, Slides, Sheets, Design, Data and Whiteboard (Beta), buttons with
 *   accessible names whose keyboard order is the visual order; baselines in light and dark. The row
 *   folds, and stays folded after a reload. The + menu offers the same list.
 * - Each tile's Start opens a chat with the typed prompt; the agent's request carries the
 *   quickstart note, and its first tool call is `create_artifact` with only that type (the guide
 *   comes back), then the artifact; its card shows in the chat.
 * - Blank: a doc opens in edit mode and saves what is typed; the other types open in the viewer
 *   and draw (sheet and board empty; deck, design and dashboard from a starter).
 * - From a project's Artifacts tab, and from the gallery filtered to one project, Start makes the
 *   chat in that project.
 *
 * - With DEEPSEEK_API_KEY, a real model: the Slides tile's Start reads the slides guide first and
 *   makes a deck.
 *
 * Baselines (Linux) are in `artifacts-make-new.e2e.ts-snapshots/`.
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { enterWithoutConnection } from './support/setup'
import { openProjectPanel } from './support/project-page'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { DEEPSEEK_MODEL, startRealModelProxy } from './support/real-model-proxy'
import { formatViolations, scanAccessibility } from './support/axe'
import {
  allMessagesText,
  lastMessageRole,
  messageText,
  startFakeLlmServer,
  type FakeLlmServer,
  type FakeResponder,
  type RecordedRequest,
} from './support/fake-llm-server'
import {
  artifactCard,
  createFixtureCall,
  createProjectViaRpc,
  currentWorkspace,
  expectLightAndDark,
  listArtifactsViaRpc,
  navigateTo,
  openArtifactsHome,
  readVersionFromDisk,
  sessionTool,
  waitForArtifact,
  type WorkspaceRef,
} from './support/artifacts'

const TYPES = ['doc', 'slides', 'sheet', 'design', 'data', 'whiteboard'] as const
type MakeType = (typeof TYPES)[number]
const TILE_NAMES = ['Docs', 'Slides', 'Sheets', 'Design', 'Data', 'Whiteboard Beta']
const REPLY = 'Made it for you.'
const QUICKSTART = /<artifact_quickstart type="(\w+)" \/>/

let llm: FakeLlmServer | undefined

const SHOTS = process.env.E2E_SCREENSHOT_DIR
async function shot(window: Page, name: string) {
  if (SHOTS) await window.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** The name each Start's artifact gets: the prompt says which. */
const madeName = (type: MakeType) => `Started ${type} artifact`

/**
 * The model a tile's Start meets: a turn that carries the quickstart note first calls
 * `create_artifact { type }` (the guide), then makes the fixture of that type, then answers.
 */
const responder: FakeResponder = body => {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const match = QUICKSTART.exec(allMessagesText(body))
  if (!match) return undefined
  const type = match[1] as MakeType
  const messages: any[] = Array.isArray(body.messages) ? body.messages : []
  const toolResults = messages.filter(m => m?.role === 'tool').length
  const role = lastMessageRole(body)
  if (role === 'user') return { toolCalls: [{ name: sessionTool('create_artifact'), arguments: { type } }] }
  if (role === 'tool' && toolResults === 1) return { toolCalls: [createFixtureCall(type, { name: madeName(type) })] }
  return { content: REPLY }
}

/** The agent's requests of the chat whose first message is `prompt`, in order. */
const turnRequests = (prompt: string): RecordedRequest[] =>
  (llm?.requests ?? []).filter(r => r.method === 'POST' && Array.isArray(r.body?.tools) && r.body.tools.length > 0 && allMessagesText(r.body).includes(prompt))

/** The tool calls the model made in a chat, in order, read from what the agent sent back. */
function toolCallsOf(prompt: string): Array<{ name: string; args: any; result: string }> {
  const last = turnRequests(prompt).at(-1)
  const messages: any[] = Array.isArray(last?.body?.messages) ? last!.body.messages : []
  const calls: Array<{ name: string; args: any; result: string }> = []
  for (const message of messages) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      const result = messages.find(m => m?.role === 'tool' && m.tool_call_id === call.id)
      calls.push({ name: call.function?.name, args: JSON.parse(call.function?.arguments || '{}'), result: messageText(result) })
    }
  }
  return calls
}

const row = (window: Page) => window.getByTestId('artifacts-make-new')
const dialog = (window: Page) => window.getByTestId('artifacts-make-new-dialog')

async function sessionsViaRpc(window: Page, ws: WorkspaceRef): Promise<Array<{ id: string; name?: string; projectId?: string }>> {
  return window.evaluate(async (ws) => (await (window as any).electronAPI.getSessions()) as Array<{ id: string; name?: string; projectId?: string }>, ws.id)
}

/** Picks a tile, types what it is about and presses Start; returns when the chat shows the message. */
async function startFromTile(window: Page, scope: ReturnType<Page['getByTestId']>, type: MakeType, prompt: string) {
  await scope.getByTestId(`artifacts-make-new-${type}`).click()
  await expect(dialog(window)).toHaveAttribute('data-type', type)
  await expect(dialog(window).getByTestId('artifacts-make-new-start')).toBeDisabled()
  await dialog(window).getByTestId('artifacts-make-new-prompt').fill(prompt)
  await dialog(window).getByTestId('artifacts-make-new-start').click()
  await expect(dialog(window)).toHaveCount(0)
  await expect(transcriptMessage(window, prompt)).toBeVisible({ timeout: 30_000 })
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.', respond: responder })
})

test.afterEach(async () => {
  await llm?.close()
  llm = undefined
})

test('ART-29: the row\'s tiles, Start for every type (quickstart first), the + menu, fold and keyboard order', async ({ launch }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 860) })
  await setUpFakeModel(window, llm!)
  const ws = await currentWorkspace(window)
  const home = await openArtifactsHome(window)

  // ── The row: six named buttons, in order, and the keyboard follows the same order ──
  const tiles = row(window).getByTestId('artifacts-make-new-tiles').getByRole('button')
  await expect(tiles).toHaveCount(6)
  for (const [i, name] of TILE_NAMES.entries()) await expect(tiles.nth(i)).toHaveAccessibleName(name)
  await tiles.first().focus()
  const order: string[] = []
  for (let i = 0; i < TYPES.length; i++) {
    order.push(await window.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.outerHTML.slice(0, 160) ?? ''))
    await window.keyboard.press('Tab')
  }
  expect(order).toEqual(TYPES.map(type => `artifacts-make-new-${type}`))
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expectLightAndDark(app, window, row(window), 'art29-make-new-row')
  // Six tiles beside each other only where every name has its place
  for (const width of [1330, 1380, 1430, 1560, 1280]) {
    await app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0]!.setSize(w, 860) }, width)
    await expect.poll(() => window.evaluate(() => innerWidth)).toBe(width)
    const cut = await row(window).getByTestId('artifacts-make-new-tiles').getByRole('button')
      .evaluateAll(tiles => tiles.filter(tile => [...tile.querySelectorAll('.truncate')].some(name => name.scrollWidth > name.clientWidth)).map(tile => tile.textContent))
    expect(cut, `names cut at ${width}`).toEqual([])
  }
  await shot(window, 'art29-1-row')

  // ── Fold, kept after a reload; unfold ──
  const toggle = row(window).getByTestId('artifacts-make-new-toggle')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(row(window).getByTestId('artifacts-make-new-tiles')).toHaveCount(0)
  await window.reload()
  await openArtifactsHome(window)
  await expect(row(window).getByTestId('artifacts-make-new-toggle')).toHaveAttribute('aria-expanded', 'false')
  await row(window).getByTestId('artifacts-make-new-toggle').click()
  await expect(row(window).getByTestId('artifacts-make-new-tiles')).toBeVisible()

  // ── The sheet: three examples for the type; one fills the box ──
  await row(window).getByTestId('artifacts-make-new-slides').click()
  const examples = dialog(window).getByTestId('artifacts-make-new-example')
  await expect(examples).toHaveCount(3)
  await expect(examples.first()).toHaveText('A 5-slide intro to our product')
  await expect(dialog(window).getByRole('heading', { name: 'New slides' })).toBeVisible()
  await examples.nth(1).click()
  await expect(dialog(window).getByTestId('artifacts-make-new-prompt')).toHaveValue('A quarterly review of what the team shipped')
  await expect(dialog(window).getByTestId('artifacts-make-new-prompt')).toBeFocused()
  const violations = await scanAccessibility(window, '[data-testid="artifacts-make-new-dialog"]')
  expect(violations, formatViolations(violations)).toEqual([])
  await shot(window, 'art29-2-sheet')
  await window.keyboard.press('Escape')
  await expect(dialog(window)).toHaveCount(0)

  // ── Start, for every type: the chat sends the prompt with the type; quickstart, then the artifact ──
  for (const type of TYPES) {
    await openArtifactsHome(window)
    const prompt = type === 'slides' ? 'a 5-slide intro to our product' : `Something about ${type} for the e2e`
    await startFromTile(window, home, type, prompt)
    const made = await waitForArtifact(window, ws, a => a.name === madeName(type))
    expect(made.type).toBe(type)
    await expect(artifactCard(window, made.id)).toBeVisible({ timeout: 30_000 })
    await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 30_000 })
    if (type === 'slides') await shot(window, 'art29-3-slides-chat')

    // The first request carried the note; the first call was the quickstart, which made nothing
    const first = turnRequests(prompt)[0]!
    expect(lastMessageRole(first.body)).toBe('user')
    expect(allMessagesText(first.body)).toContain(`<artifact_quickstart type="${type}" />`)
    const calls = toolCallsOf(prompt)
    expect(calls.map(c => c.name)).toEqual([sessionTool('create_artifact'), sessionTool('create_artifact')])
    expect(calls[0]!.args).toEqual({ type })
    expect(calls[0]!.result).toContain(`GUIDE FOR A`)
    expect(calls[0]!.result).toContain('Nothing is made yet.')
    expect(calls[1]!.args.type).toBe(type)
  }
  // One artifact per Start: the quickstarts made none
  expect((await listArtifactsViaRpc(window, ws)).map(a => a.type).sort()).toEqual([...TYPES].sort())

  // ── The + menu offers the same list and opens the same sheet ──
  await openArtifactsHome(window)
  await home.getByTestId('artifacts-gallery-new').click()
  const items = window.getByRole('menuitem')
  await expect(items).toHaveCount(6)
  expect((await items.allTextContents()).map(text => text.trim())).toEqual(['Docs', 'Slides', 'Sheets', 'Design', 'Data', 'WhiteboardBeta'])
  await window.getByTestId('artifacts-gallery-new-sheet').click()
  await expect(dialog(window)).toHaveAttribute('data-type', 'sheet')
  await window.keyboard.press('Escape')

  expect(pageErrors).toEqual([])
})

test('ART-29: with Whiteboard turned off in Settings → Artifacts, its tile and its + menu entry are gone', async ({ launch }) => {
  test.setTimeout(120_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 860) })
  await enterWithoutConnection(window)

  // Types allowed → Whiteboard off (ART-35)
  await openSettingsPage(window, 'Creations')
  await window.getByRole('dialog').getByRole('switch', { name: /^Whiteboard/ }).click()
  await expect(window.getByTestId('artifacts-type-whiteboard')).toHaveAttribute('data-checked', 'false')
  await closeSettings(window)

  const home = await openArtifactsHome(window)
  const tiles = row(window).getByTestId('artifacts-make-new-tiles').getByRole('button')
  await expect(tiles).toHaveCount(5)
  await expect(home.getByTestId('artifacts-make-new-whiteboard')).toHaveCount(0)
  await home.getByTestId('artifacts-gallery-new').click()
  const items = window.getByRole('menuitem')
  await expect(items).toHaveCount(5)
  expect((await items.allTextContents()).map(text => text.trim())).toEqual(['Docs', 'Slides', 'Sheets', 'Design', 'Data'])
  await window.keyboard.press('Escape')
  await shot(window, 'art29-whiteboard-off')

  // On again: the tile is back
  await openSettingsPage(window, 'Creations')
  await window.getByRole('dialog').getByRole('switch', { name: /^Whiteboard/ }).click()
  await expect(window.getByTestId('artifacts-type-whiteboard')).toHaveAttribute('data-checked', 'true')
  await closeSettings(window)
  await openArtifactsHome(window)
  await expect(row(window).getByTestId('artifacts-make-new-whiteboard')).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('ART-29: Blank makes an empty doc in edit mode, and an empty or starter artifact of every other type', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 860) })
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const home = await openArtifactsHome(window)

  // Doc: empty, open in edit mode with the keyboard in it; what is typed saves as version 2 with Ctrl+S
  await home.getByTestId('artifacts-make-new-doc').click()
  await dialog(window).getByTestId('artifacts-make-new-blank').click()
  const view = window.getByTestId('artifact-view')
  const doc = await waitForArtifact(window, ws, a => a.type === 'doc')
  expect(doc.name).toBe('Untitled doc')
  expect(readVersionFromDisk(ws, doc.id).content).toBe('')
  await expect(view).toHaveAttribute('data-artifact-id', doc.id)
  await expect(view.getByTestId('artifact-edit-bar')).toBeVisible({ timeout: 15_000 })
  const editor = view.getByTestId('artifact-editor')
  await expect(editor.locator('[contenteditable="true"]').first()).toBeFocused()
  // A press on the empty paper, far below the only line, keeps the keyboard in the text
  const paper = (await view.getByTestId('artifact-doc-editor').boundingBox())!
  await window.mouse.click(paper.x + paper.width / 2, paper.y + paper.height - 24)
  await expect(editor.locator('[contenteditable="true"]').first()).toBeFocused()
  await window.keyboard.type('Notes from the kickoff')
  await expect(view.getByTestId('artifact-edit-bar')).toHaveAttribute('data-dirty', 'true')
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await expect.poll(() => readVersionFromDisk(ws, doc.id).meta.n, { timeout: 15_000 }).toBe(2)
  expect(readVersionFromDisk(ws, doc.id).content).toContain('Notes from the kickoff')
  await shot(window, 'art29-4-blank-doc')

  // The others open in the viewer and draw, not in edit mode
  const names: Record<Exclude<MakeType, 'doc'>, string> = {
    slides: 'Untitled deck',
    sheet: 'Untitled sheet',
    design: 'Untitled design',
    data: 'Untitled dashboard',
    whiteboard: 'Untitled whiteboard',
  }
  for (const type of ['slides', 'sheet', 'design', 'data', 'whiteboard'] as const) {
    await openArtifactsHome(window)
    await home.getByTestId(`artifacts-make-new-${type}`).click()
    await dialog(window).getByTestId('artifacts-make-new-blank').click()
    const made = await waitForArtifact(window, ws, a => a.type === type)
    expect(made.name).toBe(names[type])
    await expect(view).toHaveAttribute('data-artifact-id', made.id)
    await expect(view.getByTestId('artifact-content')).toBeVisible({ timeout: 15_000 })
    await expect(view.getByTestId('artifact-edit-bar')).toHaveCount(0)
    await expect(view.getByText(/could not be drawn|not in the .* format|does not compile/i)).toHaveCount(0)
    await shot(window, `art29-5-blank-${type}`)
  }
  expect(pageErrors).toEqual([])
})

test('ART-29: Start from a project\'s Artifacts tab, or the gallery filtered to one project, makes the chat in that project', async ({ launch }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1280, 860) })
  await setUpFakeModel(window, llm!)
  const ws = await currentWorkspace(window)
  const projectId = await createProjectViaRpc(window, ws, 'Offsite plans')
  const slug = await window.evaluate(async ({ ws, projectId }) => {
    const projects = (await (window as any).electronAPI.getProjects(ws)) as Array<{ config: { id: string; slug: string } }>
    return projects.find(p => p.config.id === projectId)!.config.slug
  }, { ws: ws.id, projectId })

  // The project's Artifacts tab
  await navigateTo(window, `projects/project/${slug}`)
  await openProjectPanel(window, 'artifacts')
  const tab = window.getByTestId('artifacts-panel')
  await expect(tab.getByTestId('artifacts-make-new-tiles').getByRole('button')).toHaveCount(6)
  await shot(window, 'art29-6-project-tab')
  const prompt = 'A one-page agenda for the offsite'
  await startFromTile(window, tab, 'doc', prompt)
  const made = await waitForArtifact(window, ws, a => a.name === madeName('doc'))
  await expect.poll(async () => (await sessionsViaRpc(window, ws)).some(s => s.projectId === projectId), { timeout: 15_000 }).toBe(true)
  expect(made.provenance.projectId).toBe(projectId)

  // The gallery filtered to the project: Start makes the chat there too
  await openArtifactsHome(window)
  await window.getByTestId('artifacts-gallery-filter').click()
  await window.getByRole('menuitem', { name: 'Workstream' }).click()
  await window.getByRole('menuitemcheckbox', { name: 'Offsite plans' }).click()
  await window.keyboard.press('Escape')
  await window.keyboard.press('Escape')
  const prompt2 = 'A checklist for the offsite travel'
  await startFromTile(window, window.getByTestId('artifacts-gallery'), 'sheet', prompt2)
  const sheet = await waitForArtifact(window, ws, a => a.name === madeName('sheet'))
  expect(sheet.provenance.projectId).toBe(projectId)
  expect((await sessionsViaRpc(window, ws)).filter(s => s.projectId === projectId)).toHaveLength(2)
  expect(pageErrors).toEqual([])
})

test('ART-29: a real model (DeepSeek) reads the slides guide first, then makes the deck', async ({ launch }) => {
  const apiKey = process.env.DEEPSEEK_API_KEY
  test.skip(!apiKey, 'needs DEEPSEEK_API_KEY')
  test.setTimeout(900_000)
  const proxy = await startRealModelProxy({ apiKey: apiKey! })
  try {
    const { window, pageErrors } = await launch()
    await setUpFakeModel(window, proxy, DEEPSEEK_MODEL)
    const ws = await currentWorkspace(window)
    const home = await openArtifactsHome(window)
    await startFromTile(window, home, 'slides', 'a 5-slide intro to our product')
    // The guide says to ask what the deck is about when nothing says: answer in words. A suggested answer may hold
    // nothing yet ("Paste a short description here"), and the question then comes again
    const about = 'It is Nexgile Code, a desktop AI coding assistant for developers and small product teams. Make the deck now.'
    // One question, or a set of them with a box for each
    const own = window.getByRole('textbox', { name: 'Type your own answer' })
    // Where the chat stands: a long deck can take minutes to write, and that is not a question
    const standing = async () => {
      if ((await listArtifactsViaRpc(window, ws)).some(a => a.type === 'slides')) return 'deck'
      if ((await own.count()) > 0) return 'question'
      return (await window.getByRole('button', { name: 'Stop response' }).isVisible()) ? 'working' : 'words'
    }
    for (let round = 0; round < 4; round++) {
      // Seen twice in a row, so the moment between an answer and the next turn does not count as an end
      let last = ''
      const settled = async () => {
        const now = await standing()
        const twice = now === last
        last = now
        return twice ? now : 'changing'
      }
      await expect.poll(settled, { timeout: 400_000, intervals: [2_000] }).toMatch(/^(deck|question|words)$/)
      if (last === 'deck') break
      if (last === 'question') {
        for (const box of await own.all()) await box.fill(about)
        await window.locator('[data-user-question-send], [data-user-question-submit]').filter({ visible: true }).click()
      } else await sendPrompt(window, about)
    }
    const deck = await waitForArtifact(window, ws, a => a.type === 'slides', 300_000)
    await expect(artifactCard(window, deck.id)).toBeVisible({ timeout: 60_000 })
    const calls = proxy.toolCalls().filter(c => /create_artifact$/.test(c.name))
    console.log(`[ART-29 DeepSeek] create_artifact calls: ${JSON.stringify(calls.map(c => Object.keys(c.arguments)))}`)
    expect(calls[0]!.arguments.type).toBe('slides')
    expect(calls[0]!.arguments.content).toBeUndefined()
    expect(JSON.parse(readVersionFromDisk(ws, deck.id).content).slides.length).toBeGreaterThanOrEqual(3)
    await shot(window, 'art29-7-deepseek-deck')
    expect(pageErrors).toEqual([])
  } finally {
    await proxy.close()
  }
})
