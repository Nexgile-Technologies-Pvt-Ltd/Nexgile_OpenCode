/**
 * Settings → Artifacts and a project's own Create artifacts automatically (ART-35, #268), with a
 * scripted model.
 *
 * - Settings search finds Artifacts; every control has a name and the switches work from the
 *   keyboard; axe finds nothing serious in light or dark.
 * - Create artifacts automatically off, Sheet off, Look at each artifact off, Keep versions last
 *   20 and Thumbnails off survive a restart. The next chat's system prompt keeps only "when
 *   asked" and lists the types turned on; `create_artifact { type: 'sheet' }` is refused naming
 *   Types allowed; an html artifact's result says "not checked"; Make something new has no Sheet
 *   tile; Default theme for artifacts draws the paper dark in a light app.
 * - A project set to Off: its chat gets "when asked" and its coordinator is told to brief threads
 *   so; another project's chat keeps the table and its coordinator is not told.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import {
  lastMessageRole,
  lastUserText,
  offeredToolName,
  startFakeLlmServer,
  systemPromptText,
  toolResultTexts,
  type FakeLlmServer,
  type FakeTurn,
} from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { closeProjectSettings, openProjectSettings } from './support/project-page'
import { useExistingFolder } from './support/new-project'
import { createProjectViaRpc, createSessionViaRpc, setAppTheme } from './support/artifacts'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

const TABLE = '| Situation | What to do |'
const ON_REQUEST = 'Make an artifact only when the person asks for one'
const COORDINATOR_NOTE = "This project's settings turn off Create artifacts automatically, for its threads too"

let llm: FakeLlmServer

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const text = lastUserText(body)
  if (lastMessageRole(body) === 'tool') return { content: `Result: ${toolResultTexts(body).at(-1)?.slice(0, 400) ?? ''}` }
  if (lastMessageRole(body) !== 'user') return undefined
  const create = offeredToolName(body, /create_artifact$/)
  if (text.includes('SHEET_TRY') && create) {
    return { toolCalls: [{ name: create, arguments: { type: 'sheet', name: 'Budget', description: 'A budget sheet.', icon: 'table', content: JSON.stringify({ columns: [{ id: 'a', name: 'Item' }], rows: [] }) } }] }
  }
  if (text.includes('CHECK_OFF') && create) {
    return { toolCalls: [{ name: create, arguments: { type: 'html', name: 'Status page', description: 'A small status page.', icon: 'globe', content: '<!doctype html><html><head><title>Status</title></head><body><main><h1>All good</h1></main></body></html>' } }] }
  }
  return { content: 'Noted.' }
}

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: any[]) => Promise<any>>

async function screenshot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

async function workspaceOf(window: Page): Promise<{ id: string; rootPath: string }> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace.id, rootPath: workspace.rootPath }
  })
}

const turnRequests = (marker: string) => llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length && lastUserText(r.body).includes(marker))

/** A switch of the open Settings page, by the start of its label. */
const settingSwitch = (window: Page, label: string) => window.getByRole('dialog').getByRole('switch', { name: new RegExp(`^${label}`) })

/** Picks an option of a menu row of the open Settings page (its pop-over is the last dialog). */
async function chooseIn(window: Page, scope: ReturnType<Page['getByTestId']>, menu: string, option: string): Promise<void> {
  await scope.getByRole('button', { name: new RegExp(`^${menu}:`) }).click()
  await window.getByRole('dialog').last().getByRole('button', { name: option, exact: true }).click()
}

test('Settings → Artifacts: search, labels and keyboard; choices survive a restart and reach the prompt, the tools and the tiles (ART-35)', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  let running = await launch()
  await setUpFakeModel(running.window, llm)
  let window = running.window

  // Settings search finds the page
  await window.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('textbox', { name: /search/i }).fill('artifacts')
  const nav = dialog.getByRole('navigation', { name: 'Settings' })
  await expect(nav.getByRole('button', { name: 'Creations', exact: true })).toBeVisible()
  await nav.getByRole('button', { name: 'Creations', exact: true }).click()

  // Every control has a name
  for (const label of ['Creations', 'Make creations automatically', 'Look at each creation before replying', 'Open new creations in the side panel', 'Thumbnails', 'Document', 'Sheet', 'Whiteboard']) {
    await expect(settingSwitch(window, label).first()).toBeVisible()
  }
  await expect(dialog.getByRole('button', { name: 'Default theme for artifacts: Follow the app', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Keep versions: All', exact: true })).toBeVisible()
  await expect(dialog.getByTestId('artifacts-type-whiteboard')).toContainText('Beta')
  const violations = (await scanAccessibility(window, '[role="dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(violations, formatViolations(violations)).toEqual([])
  await screenshot(window, 'art35-settings-light')

  // From the keyboard: focus the switch and press Space
  const auto = settingSwitch(window, 'Make creations automatically')
  await auto.focus()
  await window.keyboard.press('Space')
  await expect(window.getByTestId('artifacts-setting-autoCreate')).toHaveAttribute('data-checked', 'false')
  await settingSwitch(window, 'Sheet').click()
  await expect(window.getByTestId('artifacts-type-sheet')).toHaveAttribute('data-checked', 'false')
  await settingSwitch(window, 'Look at each creation before replying').click()
  await expect(window.getByTestId('artifacts-setting-renderCheck')).toHaveAttribute('data-checked', 'false')
  await settingSwitch(window, 'Thumbnails').click()
  await expect(window.getByTestId('artifacts-setting-thumbnails')).toHaveAttribute('data-checked', 'false')
  await chooseIn(window, dialog.first(), 'Keep versions', 'Last 20')
  await expect(window.getByTestId('artifacts-setting-keepVersions')).toHaveAttribute('data-value', '20')
  await chooseIn(window, dialog.first(), 'Default theme for creations', 'Dark')
  await expect(window.getByTestId('artifacts-setting-theme')).toHaveAttribute('data-value', 'dark')
  await closeSettings(window)

  const stored = JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).artifacts
  expect(stored).toMatchObject({ autoCreate: false, typesOff: ['sheet'], renderCheck: false, thumbnails: false, keepVersions: 20 })

  // A restart keeps every choice
  await running.app.close()
  running = await launch()
  window = running.window
  await openSettingsPage(window, 'Creations')
  await expect(window.getByTestId('artifacts-setting-autoCreate')).toHaveAttribute('data-checked', 'false')
  await expect(window.getByTestId('artifacts-type-sheet')).toHaveAttribute('data-checked', 'false')
  await expect(window.getByTestId('artifacts-type-doc')).toHaveAttribute('data-checked', 'true')
  await expect(window.getByTestId('artifacts-setting-renderCheck')).toHaveAttribute('data-checked', 'false')
  await expect(window.getByTestId('artifacts-setting-thumbnails')).toHaveAttribute('data-checked', 'false')
  await expect(window.getByTestId('artifacts-setting-keepVersions')).toHaveAttribute('data-value', '20')
  await expect(window.getByTestId('artifacts-setting-theme')).toHaveAttribute('data-value', 'dark')
  await closeSettings(window)

  // The next chat's prompt: only when asked, and the types turned on
  await window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
  })
  await startNewSession(window)
  await sendPrompt(window, 'make a budget SHEET_TRY')
  await expect.poll(() => turnRequests('SHEET_TRY').length, { timeout: 60_000 }).toBeGreaterThan(1)
  const system = systemPromptText(turnRequests('SHEET_TRY')[0]!.body)
  expect(system).toContain(ON_REQUEST)
  expect(system).not.toContain(TABLE)
  expect(system).toContain('Only these artifact types are turned on in Settings → Artifacts → Types allowed:')
  expect(system).not.toContain('`sheet`')
  // The sheet is refused, naming the setting
  const refused = toolResultTexts(turnRequests('SHEET_TRY').at(-1)!.body).at(-1) ?? ''
  expect(refused).toContain('Settings → Artifacts → Types allowed')
  const workspace = await workspaceOf(window)
  expect(await window.evaluate((id) => (window as unknown as { electronAPI: Api }).electronAPI.listArtifacts(id), workspace.id)).toEqual([])

  // With the check off, an html artifact's result says "not checked"
  await sendPrompt(window, 'make a status page CHECK_OFF')
  await expect.poll(() => turnRequests('CHECK_OFF').length, { timeout: 60_000 }).toBeGreaterThan(1)
  const checked = toolResultTexts(turnRequests('CHECK_OFF').at(-1)!.body).join('\n')
  expect(checked).toContain('not checked')

  // Make something new leaves Sheet out; the paper is dark in a light app
  await setAppTheme(running.app, window, 'light')
  await window.getByRole('button', { name: 'Creations', exact: true }).first().click()
  const tiles = window.getByTestId('artifacts-make-new-tiles')
  await expect(tiles).toBeVisible()
  await expect(window.getByTestId('artifacts-make-new-doc')).toBeVisible()
  await expect(window.getByTestId('artifacts-make-new-sheet')).toHaveCount(0)
  await window.getByTestId('artifact-gallery-card').filter({ hasText: 'Status page' }).first().click()
  await expect(window.locator('[data-artifact-theme]').first()).toHaveAttribute('data-artifact-theme', 'dark')
  await screenshot(window, 'art35-viewer-dark-paper')

  // The settings page in dark
  await setAppTheme(running.app, window, 'dark')
  await openSettingsPage(window, 'Creations')
  await expect(window.getByTestId('artifacts-types-allowed')).toBeVisible()
  const darkViolations = (await scanAccessibility(window, '[role="dialog"]')).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
  expect(darkViolations, formatViolations(darkViolations)).toEqual([])
  await screenshot(window, 'art35-settings-dark')
  expect(running.pageErrors).toEqual([])
})

test("a project's Create artifacts automatically: Off reaches its chats and coordinator only (ART-35)", async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const workspace = await workspaceOf(window)

  // Project A, made from the Projects page, set to Off in its Settings
  await window.getByRole('button', { name: 'Workstreams', exact: true }).first().click()
  await window.getByRole('button', { name: 'New workstream' }).first().click()
  await useExistingFolder(app, window, join(profile.home, 'Quiet'))
  await window.getByPlaceholder('Workstream name').fill('Quiet')
  await window.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(window.getByRole('heading', { name: 'Quiet' })).toBeVisible()
  await openProjectSettings(window, 'general')
  const block = window.getByTestId('project-artifacts-autocreate')
  await expect(block).toBeVisible()
  await expect(block.getByRole('button', { name: 'Create artifacts automatically: Same as Settings (On)', exact: true })).toBeVisible()
  await block.getByRole('button', { name: /^Create artifacts automatically:/ }).click()
  await window.getByRole('dialog').and(window.locator(':not([data-testid="project-settings-dialog"])')).getByRole('button', { name: 'Off', exact: true }).click()
  await expect(block).toHaveAttribute('data-value', 'off')
  await screenshot(window, 'art35-project-setting')
  await closeProjectSettings(window)

  const projects = await window.evaluate(async (id) => (window as unknown as { electronAPI: Api }).electronAPI.getProjects(id), workspace.id) as Array<{ config: { id: string; name: string; artifactsAutoCreate?: boolean } }>
  const quiet = projects.find(p => p.config.name === 'Quiet')!
  expect(quiet.config.artifactsAutoCreate).toBe(false)

  // Project B keeps Settings → Artifacts
  const loudId = await createProjectViaRpc(window, workspace, 'Loud')

  const ask = async (sessionId: string, marker: string) => {
    await window.evaluate(async ({ sessionId, marker }) => {
      await (window as unknown as { electronAPI: Api }).electronAPI.sendMessage(sessionId, `hello ${marker}`)
    }, { sessionId, marker })
    await expect.poll(() => turnRequests(marker).length, { timeout: 60_000 }).toBeGreaterThan(0)
    return systemPromptText(turnRequests(marker)[0]!.body)
  }

  const quietChat = await ask(await createSessionViaRpc(window, workspace, { projectId: quiet.config.id, name: 'Quiet chat' }), 'QUIET_CHAT')
  expect(quietChat).toContain(ON_REQUEST)
  expect(quietChat).not.toContain(TABLE)
  const loudChat = await ask(await createSessionViaRpc(window, workspace, { projectId: loudId, name: 'Loud chat' }), 'LOUD_CHAT')
  expect(loudChat).toContain(TABLE)

  const quietCoordinator = await ask(await createSessionViaRpc(window, workspace, { projectId: quiet.config.id, coordinator: true }), 'QUIET_COORD')
  expect(quietCoordinator).toContain(COORDINATOR_NOTE)
  const loudCoordinator = await ask(await createSessionViaRpc(window, workspace, { projectId: loudId, coordinator: true }), 'LOUD_COORD')
  expect(loudCoordinator).toContain('## Artifacts')
  expect(loudCoordinator).not.toContain(COORDINATOR_NOTE)

  // Back to "Same as Settings": the key is gone
  await openProjectSettings(window, 'general')
  await block.getByRole('button', { name: 'Create artifacts automatically: Off', exact: true }).click()
  await window.getByRole('dialog').and(window.locator(':not([data-testid="project-settings-dialog"])')).getByRole('button', { name: 'Same as Settings (On)', exact: true }).click()
  await expect(block).toHaveAttribute('data-value', 'inherit')
  await expect(block.getByRole('button', { name: 'Create artifacts automatically: Same as Settings (On)', exact: true })).toBeVisible()
  // The choice's menu closes first; then Escape closes Project Settings
  await expect(async () => {
    await window.keyboard.press('Escape')
    await expect(window.getByTestId('project-settings-dialog')).toBeHidden({ timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  const after = await window.evaluate(async (id) => (window as unknown as { electronAPI: Api }).electronAPI.getProjects(id), workspace.id) as Array<{ config: { name: string; artifactsAutoCreate?: boolean } }>
  expect('artifactsAutoCreate' in after.find(p => p.config.name === 'Quiet')!.config).toBe(false)
  expect(pageErrors).toEqual([])
})
