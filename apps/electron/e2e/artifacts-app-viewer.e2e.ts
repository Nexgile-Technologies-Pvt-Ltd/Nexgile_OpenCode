/**
 * App artifacts in the viewer, the side panel and the chat card (ART-68, #310), with a scripted model.
 *
 * - The agent makes an app: the panel and the card draw its built page (never its TSX) in the
 *   sandboxed frame, and it runs (a counter counts).
 * - Preview / Code: Code shows the TSX highlighted; Copy and Download give the `.tsx` source.
 * - What the person typed into the app survives the agent's next version (as for html, ART-39).
 * - A click that throws shows the runtime error state above the frame with the message; Ask to fix
 *   sends the chat a message naming the error, with the error as data in its turn; Run again
 *   starts the app over.
 * - The full page viewer has the switch too; Edit opens the TSX, and a Save that does not build
 *   shows the build errors there and writes no version; the gallery gets a thumbnail from the
 *   built page.
 * - axe finds nothing serious in the panel with the error state, light and dark.
 *
 * Set E2E_SCREENSHOT_DIR to a folder to keep screenshots (light and dark of each surface).
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel, startNewSession, transcriptMessage } from './support/chat'
import { agentTurnRequests, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from './support/fake-llm-server'
import { artifactCard, openArtifactPage, openArtifactsHome, setAppTheme, stubNextSave, waitForSavedFile } from './support/artifacts'
import { APP_COUNTER, APP_COUNTER_V2, APP_ERROR_TEXT } from './support/app-fixtures'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'

let llm: FakeLlmServer
let appId = ''

function responder(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  if (lastMessageRole(body) === 'tool') return { content: 'Done with the app.' }
  if (lastMessageRole(body) !== 'user') return undefined
  const text = lastUserText(body)
  const create = offeredToolName(body, /create_artifact$/)
  const update = offeredToolName(body, /update_artifact$/)
  if (text.includes('APP_MAKE') && create) {
    return { toolCalls: [{ name: create, arguments: { type: 'app', name: 'Click counter', description: 'A counter with a name field.', icon: 'app', content: APP_COUNTER } }] }
  }
  if (text.includes('APP_UPDATE') && update) {
    return { toolCalls: [{ name: update, arguments: { id: appId, base: 1, content: APP_COUNTER_V2, changeNote: 'A new title' } }] }
  }
  if (text.includes('stopped with this error')) return { content: 'I will look at the error.' }
  return { content: 'Noted.' }
}

test.beforeEach(async () => {
  appId = ''
  llm = await startFakeLlmServer({ reply: 'ok', respond: responder })
})

test.afterEach(async () => {
  await llm.close()
})

async function screenshot(target: Page | Locator, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) await target.screenshot({ path: join(dir, `${name}.png`) })
}

/** Light and dark screenshots of `target`, and axe on `include` in each theme; leaves the app light. */
async function inBothThemes(app: ElectronApplication, window: Page, target: Locator, name: string, include?: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await setAppTheme(app, window, theme)
    await window.waitForTimeout(300)
    if (include) {
      const found = (await scanAccessibility(window, include)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
      expect(found, `${name} (${theme}): ${formatViolations(found)}`).toEqual([])
    }
    await screenshot(target, `${name}-${theme}`)
  }
  await setAppTheme(app, window, 'light')
}

const appFrame = (scope: Locator) => scope.frameLocator('[data-artifact-app] iframe[name^="nexgile-artifact-"]')

test('an app in the panel, the card and the viewer: Code, Copy and Download, form state, the runtime error and Ask to fix (ART-68)', async ({ launch }) => {
  test.setTimeout(300_000)
  const { app, window, pageErrors } = await launch()
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1440, 900) })
  await setAppTheme(app, window, 'light')
  await setUpFakeModel(window, llm)
  const ws = await window.evaluate(async () => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...args: any[]) => Promise<any>> }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.updateWorkspaceSetting(workspace.id, 'permissionMode', 'allow-all')
    return workspace.id as string
  })

  // The agent makes the app: it opens beside the chat, drawn from its built page, and runs
  await startNewSession(window)
  await sendPrompt(window, 'make a counter APP_MAKE')
  const panel = window.getByTestId('artifact-side-panel')
  await expect(panel).toBeVisible({ timeout: 90_000 })
  appId = (await panel.getAttribute('data-artifact-id'))!
  await expect(transcriptMessage(window, 'Done with the app.')).toBeVisible({ timeout: 60_000 })
  const view = panel.getByTestId('artifact-view')
  const content = view.getByTestId('artifact-content')
  await expect(content).toHaveAttribute('data-artifact-type', 'app')
  await expect(content).toHaveAttribute('data-artifact-view', 'preview')
  const frame = appFrame(view)
  await expect(frame.locator('h1')).toHaveText('Counter', { timeout: 30_000 })
  await expect(view.locator('[data-artifact-app] iframe')).toHaveAttribute('sandbox', 'allow-scripts allow-forms')
  await frame.getByRole('button', { name: 'Clicked 0 times' }).click()
  await expect(frame.getByRole('button', { name: 'Clicked 1 times' })).toBeVisible()
  await expect(content).not.toContainText('useState')

  // The chat card draws the built page too
  const card = artifactCard(window, appId)
  await expect(card.getByTestId('artifact-card-preview')).toHaveAttribute('data-preview', 'renderer')
  await expect(appFrame(card).locator('h1')).toHaveText('Counter', { timeout: 30_000 })

  // Preview / Code: the TSX, highlighted as tsx
  const switcher = view.getByTestId('artifact-view-switch')
  await expect(switcher).toHaveAccessibleName('Show the app or its code')
  await view.getByTestId('artifact-view-code').click()
  await expect(view.getByTestId('artifact-view-code')).toHaveAttribute('aria-pressed', 'true')
  await expect(content).toHaveAttribute('data-artifact-view', 'code')
  const code = content.locator('[data-artifact-code]')
  await expect(code).toHaveAttribute('data-language', 'tsx')
  await expect(code).toHaveAttribute('data-highlighted', 'true', { timeout: 15_000 })
  await expect(code).toContainText("import { useState } from 'react'")
  await screenshot(window, 'art68-panel-code-light')

  // Copy and Download give the .tsx source
  await view.getByRole('button', { name: 'Copy', exact: true }).click()
  // (Windows' clipboard gives the lines back with CRLF ends)
  await expect.poll(() => app.evaluate(async ({ clipboard }) => (await clipboard.readText()).replace(/\r\n/g, '\n'))).toBe(APP_COUNTER)
  const folder = await stubNextSave(app, mkdtempSync(join(tmpdir(), 'art68-')))
  await view.getByRole('button', { name: 'Download', exact: true }).click()
  const saved = await waitForSavedFile(folder, '.tsx')
  expect(readFileSync(saved, 'utf-8')).toBe(APP_COUNTER)
  await view.getByTestId('artifact-view-preview').click()
  await expect(content).toHaveAttribute('data-artifact-view', 'preview')

  // What the person typed survives the agent's next version
  await expect(frame.locator('h1')).toHaveText('Counter', { timeout: 30_000 })
  await frame.locator('#name').fill('Ada Lovelace')
  await sendPrompt(window, 'give it a new title APP_UPDATE')
  await expect(view.getByTestId('artifact-version-label')).toHaveText('v2 of 2', { timeout: 60_000 })
  await expect(frame.locator('h1')).toHaveText('Counter v2', { timeout: 30_000 })
  await expect(frame.locator('#name')).toHaveValue('Ada Lovelace')
  await expect(transcriptMessage(window, 'Done with the app.').last()).toBeVisible({ timeout: 60_000 })

  // A click that throws: the error state above the frame, with Ask to fix
  await frame.getByRole('button', { name: 'Break it' }).click()
  const error = view.getByTestId('artifact-app-error')
  await expect(error).toBeVisible({ timeout: 15_000 })
  await expect(error).toHaveAttribute('role', 'alert')
  await expect(error).toHaveAccessibleName('This app stopped with an error')
  await expect(error.getByTestId('artifact-app-error-message')).toContainText(APP_ERROR_TEXT)
  await inBothThemes(app, window, panel, 'art68-panel-error', '[data-testid="artifact-side-panel"]')
  await inBothThemes(app, window, card, 'art68-card')

  await error.getByTestId('artifact-app-ask-to-fix').click()
  await expect(error.getByTestId('artifact-app-ask-to-fix')).toHaveText(/Sent to the agent/)
  await expect(error.getByTestId('artifact-app-ask-to-fix')).toBeDisabled()
  // The agent's turn (it carries the tools), not the reaction request that quotes the same message
  await expect.poll(() => agentTurnRequests(llm.requests, 'stopped with this error').length, { timeout: 60_000 }).toBeGreaterThan(0)
  const asked = agentTurnRequests(llm.requests, 'stopped with this error')[0]!
  expect(lastUserText(asked.body)).toContain(APP_ERROR_TEXT)
  const sentBody = JSON.stringify(asked.body)
  expect(sentBody).toContain(`<app_error id=\\"${appId}\\" version=\\"2\\" type=\\"app\\">`)
  await expect(transcriptMessage(window, 'I will look at the error.')).toBeVisible({ timeout: 60_000 })

  // Run again starts the app over, with no error
  await error.getByTestId('artifact-app-run-again').click()
  await expect(view.getByTestId('artifact-app-error')).toHaveCount(0)
  await expect(frame.getByRole('button', { name: 'Clicked 0 times' })).toBeVisible({ timeout: 15_000 })

  // The full page viewer: the same page, and the switch in its header
  const page = await openArtifactPage(window, appId)
  await expect(page.getByTestId('artifact-view-switch')).toBeVisible()
  await expect(appFrame(page).locator('h1')).toHaveText('Counter v2', { timeout: 30_000 })
  await inBothThemes(app, window, page, 'art68-viewer', '[data-testid="artifact-view"]')
  await page.getByTestId('artifact-view-code').click()
  await inBothThemes(app, window, page, 'art68-viewer-code', '[data-testid="artifact-view"]')

  // Edit opens the TSX; a Save that does not build shows the errors there and writes no version
  await page.getByTestId('artifact-view-preview').click()
  await page.getByTestId('artifact-more-actions').click()
  await window.getByTestId('artifact-edit-by-hand').click()
  const source = page.getByTestId('artifact-source-editor')
  await expect(source.locator('.monaco-editor')).toBeVisible({ timeout: 30_000 })
  await expect(source.locator('.view-lines')).toContainText('Counter v2')
  await source.locator('.view-lines').click()
  // The document's end: Ctrl+End, on macOS Cmd+Down
  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await window.keyboard.insertText('\nconst broken = <div>\n')
  await page.getByTestId('artifact-edit-save').click()
  const editError = page.getByTestId('artifact-edit-error')
  await expect(editError).toBeVisible({ timeout: 30_000 })
  await expect(editError).toContainText('Not saved: no version was written.')
  await expect(editError).toContainText('The app does not build')
  await expect(editError).toContainText(/Line \d+, column \d+/)
  await screenshot(window, 'art68-edit-build-error-light')
  expect((await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...args: any[]) => Promise<any>> }).electronAPI
    return (await api.listArtifactVersions(ws, id)).length
  }, { ws, id: appId }))).toBe(2)
  await page.getByTestId('artifact-edit-cancel').click()
  await page.getByTestId('artifact-edit-discard').click()
  await expect(page.getByTestId('artifact-edit-error')).toHaveCount(0)

  // The gallery's card: a thumbnail captured from the built page
  await expect.poll(async () => (await window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...args: any[]) => Promise<any>> }).electronAPI
    return (await api.getArtifactThumbnail(ws, id))?.version ?? 0
  }, { ws, id: appId })), { timeout: 60_000 }).toBe(2)
  const home = await openArtifactsHome(window)
  const galleryCard = home.locator(`[data-testid="artifact-gallery-card"][data-artifact-id="${appId}"]`)
  await expect(galleryCard.locator('[data-preview="thumbnail"]')).toBeVisible({ timeout: 30_000 })
  await inBothThemes(app, window, galleryCard, 'art68-gallery-card')

  // The one error is the fixture's own, thrown on purpose inside the app's frame
  expect(pageErrors.filter(error => error.message !== APP_ERROR_TEXT)).toEqual([])
})
