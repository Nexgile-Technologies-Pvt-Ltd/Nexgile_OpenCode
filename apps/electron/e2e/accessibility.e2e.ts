/**
 * Accessibility targets (issue #92): the desktop app's main screens meet WCAG 2.2 AA as far as
 * axe-core can tell, with no serious or critical violation, and the core flow works from the
 * keyboard alone. Targets: apps/electron/quality/budgets.json; see docs/quality.md.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { E2E_API_KEY, E2E_MODEL, setUpFakeModel, transcriptMessage } from './support/chat'
import { FAILING_IMPACTS, formatViolations, scanAccessibility, type AxeViolation } from './support/axe'
import { findSessionDirs } from './support/session-dirs'
import { showAiAdvanced } from './support/settings-dialog'
import { openArtifactPage } from './support/artifacts'
import { APP_COUNTER, APP_ERROR_TEXT } from './support/app-fixtures'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Here is the answer.' })
})

test.afterEach(async () => {
  await llm.close()
})

/** Scans screens one by one and reports every failing violation at the end. */
class AccessibilityReport {
  private readonly failures: { screen: string; violations: AxeViolation[] }[] = []
  readonly screens: string[] = []

  constructor(private readonly window: Page) {}

  async scan(screen: string, include?: string): Promise<void> {
    // Let enter animations settle so axe sees final colors and positions.
    await this.window.waitForTimeout(300)
    const violations = (await scanAccessibility(this.window, include)).filter(v => v.impact && FAILING_IMPACTS.includes(v.impact))
    this.screens.push(screen)
    if (violations.length > 0) this.failures.push({ screen, violations })
  }

  text(): string {
    return this.failures.map(f => `--- ${f.screen}\n${formatViolations(f.violations)}`).join('\n')
  }

  get failed(): boolean {
    return this.failures.length > 0
  }
}

test('main screens have no serious or critical accessibility violations', async ({ launch, profile }, testInfo) => {
  const { window, pageErrors } = await launch()
  const report = new AccessibilityReport(window)

  // Onboarding: "Choose your provider", then the chosen provider's key form on the same screen.
  await expect(window.getByRole('heading', { name: 'Choose your provider' })).toBeVisible()
  await report.scan('Onboarding: choose your provider')
  await window.getByTestId('api-provider').click()
  await window.getByRole('menuitem', { name: 'Custom', exact: true }).click()
  await expect(window.locator('#api-key')).toBeVisible()
  await report.scan('Onboarding: API configuration')
  await window.locator('#api-key').fill(E2E_API_KEY)
  await window.locator('#base-url').fill(llm.baseUrl)
  await window.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await window.locator('#connection-default-model').fill(E2E_MODEL)
  await report.scan('Onboarding: API configuration filled in')
  await window.getByTestId('provider-finish').click()
  await expect(window.getByText("You're all set!")).toBeVisible()
  await report.scan('Onboarding: done')
  await window.getByRole('button', { name: 'Get Started' }).click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // New session and a chat with a reply.
  await report.scan('New session')
  await window.locator('[contenteditable="true"]').first().click()
  await window.keyboard.type('Explain this project')
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, 'Here is the answer.')).toBeVisible({ timeout: 60_000 })
  await report.scan('Chat with a reply')


  // Search palette.
  await window.keyboard.press(`${MOD}+k`)
  await expect(window.getByRole('listbox', { name: 'Results' })).toBeVisible()
  await report.scan('Search palette')
  await window.keyboard.press('Escape')

  // Command palette, with the actions that can't run here dimmed.
  await window.keyboard.press(`${MOD}+Shift+P`)
  await expect(window.getByRole('listbox', { name: 'Commands' })).toBeVisible()
  await report.scan('Command palette')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox', { name: 'Commands' })).toBeHidden()

  // Session menu in the sidebar.
  await window.locator('[data-session-id] > button').first().click({ button: 'right' })
  await expect(window.getByRole('menu')).toBeVisible()
  // A modal menu makes the rest of the window inert (aria-hidden + focus trap): scan the menu.
  await report.scan('Session context menu', '[role="menu"]')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toBeHidden()

  // Code editor with a file open.
  const [sessionDir] = findSessionDirs(profile.configDir)
  // A type error, for the Problems view
  writeFileSync(join(sessionDir!, 'notes.ts'), 'export const answer: string = 42\n')
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('notes.ts', { exact: true }).click()
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('workbench').getByRole('tab', { name: /notes\.ts/ })).toBeVisible()
  await expect(window.getByTestId('workbench-code-editor')).toBeVisible()
  await report.scan('Code editor')

  // Quick Open on the session's files.
  await window.keyboard.press(`${MOD}+P`)
  await expect(window.getByRole('listbox', { name: 'Files' }).getByRole('option', { name: /notes\.ts/ })).toBeVisible()
  await report.scan('Quick Open')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox', { name: 'Files' })).toBeHidden()

  // Run and Debug beside the editor (Cmd/Ctrl+Shift+D).
  await window.keyboard.press(`${MOD}+Shift+D`)
  await expect(window.getByTestId('debug-view')).toBeVisible()
  await report.scan('Run and Debug')

  // Problems beside the editor (Cmd/Ctrl+Shift+M), listing the language server's type error.
  await window.keyboard.press(`${MOD}+Shift+M`)
  await expect(window.getByTestId('problems-view').getByTestId('problems-item')).toBeVisible({ timeout: 90_000 })
  await report.scan('Problems')

  // An app artifact (ART-68): the viewer with its Preview / Code switch, the Code view, and the
  // runtime error state above the frame
  const appId = await window.evaluate(async (content) => {
    const api = (globalThis as unknown as { electronAPI: Record<string, (...args: any[]) => Promise<any>> }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const made = await api.createArtifact(workspace.id, { type: 'app', name: 'Click counter', description: 'A counter.', icon: 'app', content })
    return made.id as string
  }, APP_COUNTER)
  const appView = await openArtifactPage(window, appId)
  const appFrame = appView.frameLocator('[data-artifact-app] iframe[name^="nexgile-artifact-"]')
  await expect(appFrame.locator('h1')).toHaveText('Counter', { timeout: 30_000 })
  await report.scan('App artifact viewer', '[data-testid="artifact-view"]')
  await appView.getByTestId('artifact-view-code').click()
  await expect(appView.locator('[data-artifact-code][data-highlighted="true"]')).toBeVisible({ timeout: 15_000 })
  await report.scan('App artifact viewer: Code', '[data-testid="artifact-view"]')
  await appView.getByTestId('artifact-view-preview').click()
  await appFrame.getByRole('button', { name: 'Break it' }).click()
  await expect(appView.getByTestId('artifact-app-error')).toBeVisible({ timeout: 15_000 })
  await report.scan('App artifact viewer: runtime error', '[data-testid="artifact-view"]')

  // Every Settings page.
  await window.getByRole('button', { name: 'Settings' }).first().click()
  const nav = window.getByRole('dialog').getByRole('navigation', { name: 'Settings' })
  await expect(nav).toBeVisible()
  const pages = await nav.getByRole('button').allInnerTexts()
  expect(pages.length).toBeGreaterThan(5)
  for (const name of pages.map(p => p.trim()).filter(Boolean)) {
    await nav.getByRole('button', { name, exact: true }).click()
    // The AI page folds most of its sections under Advanced: scan them too.
    if (name === 'AI Provider') await showAiAdvanced(window)
    await report.scan(`Settings: ${name}`)
  }

  await testInfo.attach('accessibility.txt', { body: `Screens: ${report.screens.join(', ')}\n\n${report.text() || 'No serious or critical violations.'}`, contentType: 'text/plain' })
  expect(report.failed, report.text()).toBe(false)
  // The app artifact's Break it throws on purpose inside its frame; nothing else may
  expect(pageErrors.filter(error => error.message !== APP_ERROR_TEXT)).toEqual([])
})

test('the core chat flow works from the keyboard alone', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)

  // A new chat focuses its composer; Enter sends.
  await window.keyboard.press(`${MOD}+n`)
  const composer = window.locator('[contenteditable="true"]').first()
  await expect(composer).toBeFocused()
  await window.keyboard.type('Hello from the keyboard')
  await window.keyboard.press('Enter')
  await expect(transcriptMessage(window, 'Here is the answer.')).toBeVisible({ timeout: 60_000 })

  // The composer has an accessible name, and Tab moves focus on to a named control.
  await expect(composer).toHaveAccessibleName(/.+/)
  await composer.focus()
  await window.keyboard.press('Tab')
  const next = await window.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return el && el !== document.body ? (el.getAttribute('aria-label') || el.textContent || '').trim() : ''
  })
  expect(next).not.toBe('')

  // The search palette opens focused on its input, moves with arrows and closes with Escape.
  await window.keyboard.press(`${MOD}+k`)
  const search = window.getByRole('textbox', { name: /search/i })
  await expect(search).toBeFocused()
  await window.keyboard.press('ArrowDown')
  await window.keyboard.press('Escape')
  await expect(window.getByRole('listbox', { name: 'Results' })).toBeHidden()

  // Settings opens from its shortcut, its controls are reachable with Tab, and Escape closes it.
  await window.keyboard.press(`${MOD}+,`)
  const dialog = window.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await window.keyboard.press('Tab')
  expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true)
  await window.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // The code editor opens and closes from the keyboard.
  await window.keyboard.press(`${MOD}+e`)
  await expect(window.getByTestId('workbench')).toBeVisible()
  await window.keyboard.press(`${MOD}+e`)
  await expect(window.getByTestId('workbench')).toBeHidden()
  expect(pageErrors).toEqual([])
})
