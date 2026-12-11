/**
 * An organisation's artifacts policy (ART-37, #270), from a managed policy file (the file named by
 * NEXGILE_MANAGED_SETTINGS_FILE, read like the macOS MDM profile, Windows Group Policy and
 * /etc/nexgile/managed-settings.json).
 *
 * - `artifacts.enabled: false`: no artifact or page tool is offered, the prompt says artifacts are
 *   unavailable, the answer has no Save as artifact, the gallery shows what exists read-only under
 *   a banner, a create is refused, and Settings → Artifacts shows the switch locked with
 *   "Set by your organisation" (Settings → Enterprise lists the key).
 * - `artifacts.export.formats: ["pdf"]`: the Export menus (viewer, gallery) and the whiteboard's own
 *   toolbar offer only PDF.
 * - `artifacts.retentionDays: 30`: an unlinked 40-day-old artifact is removed; one a chat card
 *   still shows is kept.
 * - Deleting a project asks about its artifacts; Keep (the default) leaves them in the gallery
 *   marked "Workstream deleted".
 *
 * Each test first sets the app up without a policy (as a person would before IT deploys one),
 * then relaunches it with the policy in place. Set E2E_SCREENSHOT_DIR to keep screenshots.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { lastUserText, startFakeLlmServer, systemPromptText, type FakeLlmServer } from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { openProjectSettings } from './support/project-page'
import { artifactPaths } from '@nexgile/shared/artifacts/store'
import {
  currentWorkspace,
  listArtifactsViaRpc,
  navigateTo,
  openArtifactPage,
  openArtifactsHome,
  seedArtifact,
  setAppTheme,
  toolNamesOf,
  waitForRestoredPlace,
  type WorkspaceRef,
} from './support/artifacts'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

const REPLY = 'Here is the answer under the policy.'
const ARTIFACT_TOOL = /(^|__)(create_artifact|update_artifact|read_artifact|list_artifacts|delete_artifact|write_artifact_data|read_rows|write_rows|list_pages|get_page|create_page|update_page|write_page_data|delete_page)$/

let folder: string
let llm: FakeLlmServer

test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'nexgile-art37-'))
  llm = await startFakeLlmServer({ reply: REPLY })
})

test.afterEach(async () => {
  await llm.close()
  rmSync(folder, { recursive: true, force: true })
})

function writePolicy(policy: Record<string, unknown>): Record<string, string> {
  const file = join(folder, 'managed-settings.json')
  writeFileSync(file, JSON.stringify(policy, null, 2))
  return { NEXGILE_MANAGED_SETTINGS_FILE: file }
}

async function shot(window: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await window.screenshot({ path: join(dir, `${name}.png`) })
}

/** Changes an artifact's record on disk while the app is closed (its age, a chat card). */
function patchRecord(ws: WorkspaceRef, id: string, change: (config: Record<string, any>) => Record<string, any>): void {
  const file = artifactPaths(ws.rootPath, id).config
  writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf-8'))), null, 2))
}

const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString()

/** The gallery, once the app listens for in-window navigation (right after a launch it may not yet). */
async function openGallery(window: Page) {
  await expect(async () => {
    await navigateTo(window, 'artifacts')
    await expect(window.getByTestId('artifacts-gallery')).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return window.getByTestId('artifacts-gallery')
}

const galleryItem = (window: Page, id: string) => window.locator(`[data-testid="artifacts-gallery-item"][data-artifact-id="${id}"]`)

test('artifacts.enabled=false: no tools, the prompt says unavailable, no Save as artifact, a read-only gallery and locked settings (ART-37)', async ({ launch }) => {
  test.setTimeout(300_000)
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  const ws = await currentWorkspace(first.window)
  const kept = await seedArtifact(first.window, ws, 'doc', { name: 'Launch plan' })
  await first.app.close()

  const { app, window, pageErrors } = await launch({ env: writePolicy({ artifacts: { enabled: false } }) })

  // A chat: no artifact or page tool, and the prompt says artifacts are unavailable
  await startNewSession(window)
  await sendPrompt(window, 'Plan the launch POLICY_OFF')
  await expect(transcriptMessage(window, REPLY)).toBeVisible({ timeout: 60_000 })
  const request = llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('POLICY_OFF'))
  expect(request).toBeTruthy()
  const tools = toolNamesOf(request!.body)
  expect(tools.length).toBeGreaterThan(0)
  expect(tools.filter(name => ARTIFACT_TOOL.test(name))).toEqual([])
  const system = systemPromptText(request!.body)
  expect(system).toContain('Artifacts are turned off in this app')
  expect(system).not.toContain('| Situation | What to do |')

  // The answer has no Save as artifact (its menu only holds that action)
  const answer = window.locator('[data-message-id]').filter({ has: transcriptMessage(window, REPLY) })
  await answer.hover()
  await expect(answer.getByTestId('message-actions')).toHaveCount(0)
  await shot(window, 'art37-off-chat')

  // A create is refused where the store is
  const refused = await window.evaluate(async (wsId) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    try {
      await api.createArtifact(wsId, { type: 'doc', name: 'Should not exist', description: 'Refused.', icon: 'file', content: '# No' } as never)
      return 'created'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, ws.id)
  expect(refused).toContain('Artifacts are turned off by your organisation.')

  // The gallery: what exists, read-only, under a banner; no New
  const home = await openArtifactsHome(window)
  await expect(home.getByTestId('artifacts-gallery-off')).toHaveText(/Creations are turned off by your organisation\./)
  await expect(galleryItem(window, kept.config.id)).toBeVisible()
  await expect(home.getByTestId('artifacts-gallery-new')).toHaveCount(0)
  await galleryItem(window, kept.config.id).hover()
  await galleryItem(window, kept.config.id).getByTestId('artifacts-gallery-item-menu').click()
  await expect(window.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0)
  await expect(window.getByRole('menuitem', { name: 'Duplicate' })).toHaveCount(0)
  await expect(window.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
  await window.keyboard.press('Escape')
  await shot(window, 'art37-off-gallery-light')
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art37-off-gallery-dark')
  await setAppTheme(app, window, 'light')

  // The viewer: no Edit
  const view = await openArtifactPage(window, kept.config.id)
  await expect(view.getByTestId('artifact-edit')).toHaveCount(0)

  // Settings → Artifacts: the switch locked, "Set by your organisation", and the managed values
  await openSettingsPage(window, 'Creations')
  const enabled = window.getByTestId('artifacts-setting-enabled')
  await expect(enabled).toHaveAttribute('data-managed', 'true')
  await expect(enabled).toHaveAttribute('data-checked', 'false')
  await expect(enabled.getByRole('switch')).toBeDisabled()
  await expect(enabled.getByText('Set by your organisation')).toBeVisible()
  await expect(window.getByTestId('artifacts-setting-autoCreate').getByRole('switch')).toBeDisabled()
  await expect(window.getByTestId('artifacts-managed-value')).toHaveCount(1)
  await expect(window.getByTestId('artifacts-managed-value').first()).toHaveAttribute('data-key', 'enabled')
  await expect(window.getByTestId('artifacts-managed-value').first()).toContainText('false')
  await shot(window, 'art37-settings-light')
  await setAppTheme(app, window, 'dark')
  await shot(window, 'art37-settings-dark')
  await setAppTheme(app, window, 'light')

  // Settings → Enterprise lists the key with where it comes from
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Enterprise', exact: true }).click()
  await expect(window.getByTestId('managed-setting-artifacts')).toHaveText('enabled = false')
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})

test('export.formats=["pdf"], retention of 30 days, and deleting a project keeps its artifacts marked (ART-37)', async ({ launch }) => {
  test.setTimeout(300_000)
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  const ws = await currentWorkspace(first.window)
  const board = await seedArtifact(first.window, ws, 'whiteboard', { name: 'Release flow' })
  const old = await seedArtifact(first.window, ws, 'doc', { name: 'Old notes' })
  const shown = await seedArtifact(first.window, ws, 'doc', { name: 'Shown notes', place: 'chat' })
  const inProject = await seedArtifact(first.window, ws, 'doc', { name: 'Release notes', place: 'project' })
  await first.app.close()

  // Both last changed 40 days ago; a chat card (in a chat that still exists) shows one of them
  patchRecord(ws, old.config.id, c => ({ ...c, updatedAt: daysAgo(40) }))
  patchRecord(ws, shown.config.id, c => ({ ...c, updatedAt: daysAgo(40), references: { [`chat:${shown.sessionId}:m1`]: 1 } }))

  const { window, pageErrors } = await launch({ env: writePolicy({ artifacts: { export: { formats: ['pdf'] }, retentionDays: 30 } }) })
  await waitForRestoredPlace(window)

  // Retention runs when the workspace's artifacts are listed: the unlinked one goes, the linked one stays
  const home = await openGallery(window)
  await expect(galleryItem(window, shown.config.id)).toBeVisible()
  await expect(galleryItem(window, board.config.id)).toBeVisible()
  await expect.poll(async () => (await listArtifactsViaRpc(window, ws)).map(a => a.id).sort()).toEqual(
    [board.config.id, shown.config.id, inProject.config.id].sort(),
  )
  await expect(galleryItem(window, old.config.id)).toHaveCount(0)
  await expect(home.getByTestId('artifacts-gallery-off')).toHaveCount(0)

  // The gallery's Export: only PDF
  await galleryItem(window, board.config.id).hover()
  await galleryItem(window, board.config.id).getByTestId('artifacts-gallery-item-menu').click()
  await window.getByRole('menuitem', { name: 'Export' }).click()
  await expect(window.locator('[data-export-id]')).toHaveCount(1)
  await expect(window.locator('[data-export-id="whiteboard-pdf"]')).toHaveText('PDF')
  await expect(window.getByRole('menuitem', { name: /^Download as/ })).toHaveCount(0)
  await window.keyboard.press('Escape')
  await window.keyboard.press('Escape')

  // The viewer's Export menu and the board's own toolbar: only PDF, no Download
  const view = await openArtifactPage(window, board.config.id)
  await expect(view.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0)
  await view.getByTestId('artifact-export-menu').click()
  // PDF, and PDF again under Save to folder… (ART-36); no other format, and no Library (no project)
  await expect(window.locator('[data-export-id]')).toHaveCount(1)
  await expect(window.getByRole('menuitem', { name: 'PDF' })).toBeVisible()
  await expect(window.getByTestId('artifact-export-to-folder')).toBeVisible()
  await expect(window.getByTestId('artifact-export-to-library')).toHaveCount(0)
  // A copy is a format of its own (ART-41): not listed, so not offered
  await expect(window.getByTestId('artifact-send-copy')).toHaveCount(0)
  await expect(window.getByRole('menuitem')).toHaveCount(2)
  await shot(window, 'art37-export-pdf-only')
  await window.keyboard.press('Escape')
  const toolbar = view.getByTestId('whiteboard-artifact')
  await expect(toolbar.getByRole('button', { name: 'PDF', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'SVG', exact: true })).toHaveCount(0)

  // Deleting the project asks about its artifact; Keep is the default
  const slug = await window.evaluate(async ({ wsId, projectId }) => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const projects = (await api.getProjects(wsId)) as Array<{ config: { id: string; slug: string } }>
    return projects.find(p => p.config.id === projectId)!.config.slug
  }, { wsId: ws.id, projectId: inProject.projectId! })
  await navigateTo(window, `projects/project/${slug}`)
  await openProjectSettings(window, 'advanced')
  await window.getByRole('button', { name: 'Delete Workstream' }).click()
  const confirm = window.getByTestId('project-delete-dialog')
  await expect(confirm.getByTestId('project-delete-artifacts')).toContainText('Its creation')
  await expect(confirm.getByTestId('project-delete-artifacts-keep')).toBeChecked()
  await expect(confirm.getByTestId('project-delete-artifacts-delete')).not.toBeChecked()
  await shot(window, 'art37-project-delete')
  await confirm.getByRole('button', { name: 'Delete Workstream' }).click()
  await expect(confirm).toBeHidden()

  await openArtifactsHome(window)
  await expect(galleryItem(window, inProject.config.id).getByTestId('artifacts-gallery-project-deleted')).toHaveText('Workstream deleted')
  await shot(window, 'art37-project-deleted-gallery')
  const marked = (await listArtifactsViaRpc(window, ws)).find(a => a.id === inProject.config.id)
  expect(marked?.projectDeleted?.name).toBe('Seeded project')

  // Settings → Artifacts lists what the organisation set
  await openSettingsPage(window, 'Creations')
  const values = window.getByTestId('artifacts-managed-value')
  await expect(values).toHaveCount(2)
  await expect(window.locator('[data-testid="artifacts-managed-value"][data-key="export.formats"]')).toContainText('pdf')
  await expect(window.locator('[data-testid="artifacts-managed-value"][data-key="retentionDays"]')).toContainText('30')
  await expect(window.getByTestId('artifacts-setting-enabled')).toHaveAttribute('data-managed', 'false')
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
