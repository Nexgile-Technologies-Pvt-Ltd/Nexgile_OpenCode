/**
 * KR-07 (#26): import settings and keybindings from a local VS Code install.
 *
 * A fake VS Code install in the profile's home folder has settings.json and keybindings.json. The
 * test imports them from Settings > Editor and checks that:
 * - editor settings apply in the code editor (font size, tab size, trim whitespace on save) and the
 *   terminal font size in the integrated terminal; the theme follows the VS Code color theme;
 * - VS Code shortcuts for app actions apply through the customizable keybindings (KR-17) and show
 *   on Settings > Shortcuts, and VS Code editor keybindings (including a chord) work in the editor;
 * - changing a setting on the page applies live, and everything survives a restart.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import type { AppProfile } from './support/app'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, transcriptMessage } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { findSessionDirs } from './support/session-dirs'

const isMac = process.platform === 'darwin'
const MOD = isMac ? 'Meta' : 'Control'
/** How VS Code writes the platform's main modifier in keybindings.json */
const VS_MOD = isMac ? 'cmd' : 'ctrl'

/** Where VS Code keeps its user folder under the (test) home folder, per platform. */
function vscodeUserDir(profile: AppProfile): string {
  if (process.platform === 'darwin') return join(profile.home, 'Library', 'Application Support', 'Code', 'User')
  if (process.platform === 'win32') return join(profile.home, 'AppData', 'Roaming', 'Code', 'User')
  return join(profile.home, '.config', 'Code', 'User')
}

/** Windows: VS Code's folder follows APPDATA, which the test points into the profile too. */
function launchEnv(profile: AppProfile): Record<string, string> {
  return process.platform === 'win32' ? { APPDATA: join(profile.home, 'AppData', 'Roaming') } : {}
}

function writeVsCodeInstall(profile: AppProfile): void {
  const user = vscodeUserDir(profile)
  mkdirSync(user, { recursive: true })
  writeFileSync(join(user, 'settings.json'), `{
    // VS Code's settings.json allows comments and trailing commas
    "editor.fontSize": 19,
    "editor.tabSize": 2,
    "editor.insertSpaces": true,
    "editor.detectIndentation": false,
    "files.trimTrailingWhitespace": true,
    "terminal.integrated.fontSize": 17,
    "workbench.colorTheme": "Quiet Light",
    "git.autofetch": true,
    "[markdown]": { "editor.wordWrap": "on" },
  }`)
  writeFileSync(join(user, 'keybindings.json'), `// Place your key bindings in this file to override the defaults
  [
    { "key": "${VS_MOD}+alt+j", "command": "workbench.action.toggleSidebarVisibility" },
    { "key": "${VS_MOD}+shift+d", "command": "editor.action.copyLinesDownAction", "when": "editorTextFocus" },
    { "key": "${VS_MOD}+k ${VS_MOD}+y", "command": "editor.action.deleteLines" },
    { "key": "${VS_MOD}+alt+p", "command": "prettier.forceFormatDocument" },
  ]`)
}

/** Text of the visible editor lines in screen order (Monaco reuses line nodes, so DOM order can differ). */
async function editorText(window: Page): Promise<string> {
  return window.getByTestId('workbench-code-editor').first().locator('.view-lines').evaluate((el) => {
    const lines = [...el.querySelectorAll<HTMLElement>('.view-line')]
      .sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top))
    return lines.map(line => (line.textContent ?? '').replace(/\u00a0/g, ' ')).join('\n')
  })
}

/** The editor's rendered font size in px. */
async function editorFontSize(window: Page): Promise<number> {
  return window.getByTestId('workbench-code-editor').first().locator('.view-lines').evaluate(el => parseFloat(getComputedStyle(el).fontSize))
}

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Noted.' })
})

test.afterEach(async () => {
  await llm.close()
})

test('imports VS Code settings and keybindings, and they apply in the editor, terminal and shortcuts', async ({ launch, profile }) => {
  writeVsCodeInstall(profile)
  mkdirSync(profile.home, { recursive: true })
  writeFileSync(join(profile.home, '.zshrc'), '')

  const first = await launch({ env: launchEnv(profile) })
  const { window } = first
  await setUpFakeModel(window, llm)
  await sendPrompt(window, 'Hello there')
  await expect(transcriptMessage(window, 'Noted.')).toBeVisible({ timeout: 90_000 })

  // Settings > Editor finds the install and shows what it would import
  await openSettingsPage(window, 'Editor')
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByText('Visual Studio Code', { exact: true })).toBeVisible()
  await expect(dialog.getByText('7 settings to import, 1 not available in Nexgile Code')).toBeVisible()
  await expect(dialog.getByText('1 app shortcuts and 2 editor keybindings to import, 1 skipped')).toBeVisible()
  await dialog.getByRole('button', { name: 'Show what is not imported (2)' }).click()
  const skipped = dialog.getByRole('list', { name: 'Not imported' })
  await expect(skipped).toContainText('git.autofetch')
  await expect(skipped).toContainText('prettier.forceFormatDocument')

  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(window.getByText('Imported 7 settings, 1 app shortcuts and 2 editor keybindings from VS Code')).toBeVisible()

  // The files hold the imported values, with VS Code's names
  const editorSettings = readFileSync(join(profile.configDir, 'editor-settings.json'), 'utf-8')
  expect(editorSettings).toContain('"editor.fontSize": 19')
  expect(editorSettings).toContain('"[markdown]"')
  expect(editorSettings).not.toContain('git.autofetch')
  const keybindings = readFileSync(join(profile.configDir, 'keybindings.json'), 'utf-8')
  expect(keybindings).toContain('"command": "view.toggleSidebar"')
  expect(keybindings).toContain('"command": "editor.action.copyLinesDownAction"')
  expect(keybindings).toContain('editorTextFocus')

  // "Quiet Light" is a light theme
  await expect.poll(() => window.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false)

  // The page shows the imported values
  await expect(dialog.getByRole('button', { name: '19', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '17', exact: true })).toBeVisible()

  // The app shortcut shows on Settings > Shortcuts (KR-17) ...
  await dialog.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Shortcuts', exact: true }).click()
  const sidebarShortcut = window.getByTestId('shortcut-view.toggleSidebar').locator('[data-shortcut-keys]')
  await expect(sidebarShortcut).toContainText(isMac ? '⌥' : 'Alt')
  await expect(sidebarShortcut).toContainText('J')
  // ... and the editor keybindings are not reported as unknown commands
  await expect(dialog.getByText(/Unknown command/)).toHaveCount(0)
  await closeSettings(window)

  // ... and works: the imported key collapses and expands the sidebar
  const sidebar = window.locator('[data-panel-role="sidebar"]')
  await expect(sidebar).toBeVisible()
  await window.keyboard.press(`${MOD}+Alt+j`)
  await expect(sidebar.locator('[data-sidebar-collapsed]')).toHaveAttribute('data-sidebar-collapsed', 'true')
  await expect(sidebar.getByRole('button', { name: 'Search', exact: true })).toBeVisible()
  await window.keyboard.press(`${MOD}+Alt+j`)
  await expect(sidebar).toBeVisible()
  await expect(sidebar.locator('[data-sidebar-collapsed]')).toHaveAttribute('data-sidebar-collapsed', 'false')

  // Open a session file in the code editor
  const [sessionDir] = findSessionDirs(profile.configDir)
  const filePath = join(sessionDir!, 'notes.ts')
  writeFileSync(filePath, 'const a = 1\nconst b = 2\n')
  await window.getByRole('button', { name: 'Session info' }).click()
  await window.getByText('notes.ts', { exact: true }).click()
  await window.keyboard.press('Escape')
  const workbench = window.getByTestId('workbench')
  await expect.poll(() => editorText(window)).toContain('const b = 2')

  // editor.fontSize
  await expect.poll(() => editorFontSize(window)).toBe(19)

  // VS Code editor keybindings: Cmd/Ctrl+Shift+D copies the line down ... (gitleaks:allow: prose, not a secret)
  await workbench.locator('.view-line').first().click()
  await window.keyboard.press(`${MOD}+Shift+d`)
  await expect.poll(() => editorText(window)).toMatch(/const a = 1\s+const a = 1\s+const b = 2/)
  // ... and the chord Cmd/Ctrl+K Cmd/Ctrl+Y deletes it again
  await window.keyboard.press(`${MOD}+k`)
  await window.keyboard.press(`${MOD}+y`)
  await expect.poll(() => editorText(window)).toMatch(/^const a = 1\s+const b = 2\s*$/)

  // editor.tabSize 2 with spaces, and files.trimTrailingWhitespace on save
  // The document's end: Ctrl+End, on macOS Cmd+Down (Cmd+End does nothing there: macOS e2e, run 48471393456)
  await window.keyboard.press(isMac ? 'Meta+ArrowDown' : 'Control+End')
  await window.keyboard.press('Tab')
  await window.keyboard.type('x   ')
  await window.keyboard.press(`${MOD}+s`)
  await expect.poll(() => readFileSync(filePath, 'utf-8')).toBe('const a = 1\nconst b = 2\n  x')

  // terminal.integrated.fontSize in the session's terminal
  await window.getByRole('button', { name: 'Terminal', exact: true }).click()
  const terminal = window.locator('[data-terminal]')
  await expect(terminal).toHaveAttribute('data-terminal-state', 'running', { timeout: 30_000 })
  await expect.poll(() => terminal.locator('.xterm-rows').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBe(17)

  // Changing a setting on the page applies live to the open editor and terminal
  await openSettingsPage(window, 'Editor')
  await dialog.getByRole('button', { name: '19', exact: true }).click()
  // The menu opens as its own popover with a search field and one button per size
  await window.getByPlaceholder('Search...').fill('12')
  await window.getByRole('button', { name: '12', exact: true }).click()
  await closeSettings(window)
  await expect.poll(() => editorFontSize(window)).toBe(12)

  // A hand edit of editor-settings.json applies live too
  const path = join(profile.configDir, 'editor-settings.json')
  writeFileSync(path, readFileSync(path, 'utf-8').replace('"terminal.integrated.fontSize": 17', '"terminal.integrated.fontSize": 15'))
  await expect.poll(() => terminal.locator('.xterm-rows').evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBe(15)

  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // Everything survives a restart
  const second = await launch({ env: launchEnv(profile) })
  await expect.poll(() => editorFontSize(second.window), { timeout: 60_000 }).toBe(12)
  await openSettingsPage(second.window, 'Shortcuts')
  await expect(second.window.getByTestId('shortcut-view.toggleSidebar').locator('[data-shortcut-keys]')).toContainText('J')
  expect(second.pageErrors).toEqual([])
})
