/**
 * KR-17: user-customizable keybindings.
 *
 * Rebinds "New Chat" on Settings > Shortcuts, checks the new shortcut opens a chat and the old one
 * no longer does, that the binding survives a restart (keybindings.json in the config dir), that
 * hand edits to keybindings.json apply live, and that "Reset to default" / "Reset all" restore the
 * defaults.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { actions } from '@nexgile/app-ui/renderer/actions/definitions.ts'
import { isActionHidden } from '@nexgile/app-ui/renderer/actions/types.ts'

// "mod" in keybindings.json: Cmd on macOS, Ctrl elsewhere. Playwright's ControlOrMeta is the same key.
const MOD = 'ControlOrMeta'
const MOD_LABEL = process.platform === 'darwin' ? '⌘' : 'Ctrl'
// Every action in the registry, the Editor ones (#18) included, but for those of All work, which comes with a sign-in to the cloud
const ACTION_COUNT = Object.values(actions).filter(action => !isActionHidden(action, { threads: true, allWork: false })).length

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

/**
 * Ids of the workspace's sessions, straight from the app's API. Ids rather than a count: the app
 * drops an empty chat when you leave it, so a new chat opened from an empty one keeps the count.
 */
const sessionIds = (page: Page) => page.evaluate(async () => {
  const api = (globalThis as unknown as { electronAPI: { getSessions(): Promise<Array<{ id: string }>> } }).electronAPI
  return (await api.getSessions()).map(session => session.id).sort()
})

/** Settings > Shortcuts, inside the Settings dialog. */
async function openShortcuts(window: Page): Promise<void> {
  await openSettingsPage(window, 'Shortcuts')
  await expect(window.getByRole('dialog').getByRole('button', { name: 'Change shortcut for New Chat', exact: true })).toBeVisible()
}

/** Presses `keys` and expects a new session; retried because the shell registers its handlers after first paint. */
async function expectShortcutCreatesSession(window: Page, keys: string): Promise<void> {
  const before = await sessionIds(window)
  await expect(async () => {
    await window.keyboard.press(keys)
    await expect.poll(async () => (await sessionIds(window)).some(id => !before.includes(id)), { timeout: 2_000 }).toBe(true)
  }).toPass({ timeout: 30_000 })
}

/** The keys an action's row shows ("Not set" when none) */
const shortcutCell = (window: Page, actionId: string) => window.getByTestId(`shortcut-${actionId}`).locator('[data-shortcut-keys]')

test('rebinds New Chat, keeps it after a restart, applies hand edits live, and resets to the default', async ({ launch, profile }) => {
  const keybindingsFile = join(profile.configDir, 'keybindings.json')
  // The entries the app wrote (it puts a // comment header above the JSON array)
  const fileEntries = () => JSON.parse(readFileSync(keybindingsFile, 'utf-8')
    .split('\n').filter(line => !line.trim().startsWith('//')).join('\n'))

  const first = await launch()
  const { window } = first
  await setUpFakeModel(window, llm)

  // Every action is listed with a button to change its shortcut.
  await openShortcuts(window)
  const dialog = window.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: /^Change shortcut for / })).toHaveCount(ACTION_COUNT)
  await expect(shortcutCell(window, 'app.newChat')).toContainText('N')
  await expect(shortcutCell(window, 'editor.splitRight')).toContainText('\\')
  // ART-30: Open Latest Artifact is Ctrl+], the Control key on macOS too
  await expect(shortcutCell(window, 'artifacts.openLatest')).toContainText(']')
  await expect(shortcutCell(window, 'artifacts.openLatest')).toContainText(process.platform === 'darwin' ? '⌃' : 'Ctrl')

  // Record a new shortcut. A combination another action uses shows a conflict warning.
  await dialog.getByRole('button', { name: 'Change shortcut for New Chat', exact: true }).click()
  const recorder = dialog.getByRole('textbox', { name: 'Press the new shortcut for New Chat', exact: true })
  await expect(recorder).toBeFocused()
  await window.keyboard.press(`${MOD}+K`)
  await expect(dialog.getByText('Also assigned to Search')).toBeVisible()
  // While recording, global shortcuts are suspended: Mod+K is recorded instead of opening the search palette.
  await expect(recorder).toContainText('K')
  await expect(window.getByRole('dialog')).toHaveCount(1)
  await window.keyboard.press(`${MOD}+Shift+K`)
  await expect(dialog.getByText(/^Also assigned to/)).toHaveCount(0)
  await expect(recorder).toContainText(process.platform === 'darwin' ? '⌘⇧K' : 'Shift')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(shortcutCell(window, 'app.newChat')).toContainText('K')
  await expect(dialog.getByText(`Default: ${MOD_LABEL}${process.platform === 'darwin' ? '' : '+'}N`)).toBeVisible()
  expect(fileEntries()).toEqual([{ key: 'mod+shift+k', command: 'app.newChat' }])

  // The new shortcut opens a new chat right away (no reload).
  await closeSettings(window)
  await expectShortcutCreatesSession(window, `${MOD}+Shift+K`)
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // The old shortcut no longer does anything. (The empty chat that was left may go a moment later: that is no new one.)
  const afterRebind = await sessionIds(window)
  await window.keyboard.press(`${MOD}+N`)
  await window.waitForTimeout(1500)
  expect((await sessionIds(window)).filter(id => !afterRebind.includes(id))).toEqual([])

  expect(first.pageErrors).toEqual([])
  await first.app.close()

  // After a restart the binding is still there.
  const second = await launch()
  const win2 = second.window
  await expect(win2.getByRole('button', { name: 'Send message' })).toBeVisible()
  await expectShortcutCreatesSession(win2, `${MOD}+Shift+K`)
  await openShortcuts(win2)
  await expect(shortcutCell(win2, 'app.newChat')).toContainText('K')

  // Editing keybindings.json by hand applies live.
  writeFileSync(keybindingsFile, '// edited by hand\n[\n  { "key": "mod+shift+j", "command": "app.newChat" },\n]\n')
  await expect(shortcutCell(win2, 'app.newChat')).toContainText('J')

  // Reset to default restores Mod+N and removes the entry from the file.
  const dialog2 = win2.getByRole('dialog')
  await dialog2.getByRole('button', { name: 'Reset New Chat to default', exact: true }).click()
  await expect(shortcutCell(win2, 'app.newChat')).toContainText('N')
  await expect(dialog2.getByRole('button', { name: 'Reset New Chat to default', exact: true })).toHaveCount(0)
  expect(fileEntries()).toEqual([])

  // Esc cancels the recorder without closing the Settings dialog or changing anything.
  await dialog2.getByRole('button', { name: 'Change shortcut for Search', exact: true }).click()
  await win2.keyboard.press('ControlOrMeta+J')
  await win2.keyboard.press('Escape')
  await expect(dialog2.getByRole('textbox', { name: 'Press the new shortcut for Search', exact: true })).toHaveCount(0)
  await expect(dialog2).toBeVisible()
  await expect(shortcutCell(win2, 'app.search')).toContainText('K')

  // Removing a shortcut, then "Reset all".
  await dialog2.getByRole('button', { name: 'Change shortcut for Toggle Theme', exact: true }).click()
  await dialog2.getByRole('button', { name: 'Remove shortcut' }).click()
  await expect(shortcutCell(win2, 'app.toggleTheme')).toHaveText('Not set')
  expect(fileEntries()).toEqual([{ key: 'mod+shift+a', command: '-app.toggleTheme' }])
  await dialog2.getByRole('button', { name: 'Reset all' }).click()
  await expect(shortcutCell(win2, 'app.toggleTheme')).toContainText('A')
  await expect(dialog2.getByRole('button', { name: 'Reset all' })).toBeDisabled()

  // Mod+N creates a chat again.
  await closeSettings(win2)
  await expectShortcutCreatesSession(win2, `${MOD}+N`)

  expect(second.pageErrors).toEqual([])
})

test('a shortcut of one letter works outside text fields, and the letter can still be typed in them (#1807)', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await openShortcuts(window)
  const dialog = window.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Change shortcut for New Chat', exact: true }).click()
  await window.keyboard.press('m')
  await expect(dialog.getByText('Works outside text fields only, where this key goes on writing. Enter to save, Esc to cancel')).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(shortcutCell(window, 'app.newChat')).toContainText('M')
  // In a field of the settings too
  await dialog.getByRole('textbox', { name: 'Search' }).first().click()
  await window.keyboard.type('mm')
  await expect(dialog.getByRole('textbox', { name: 'Search' }).first()).toHaveValue('mm')
  await dialog.getByRole('textbox', { name: 'Search' }).first().fill('')
  await closeSettings(window)

  const before = await sessionIds(window)
  const field = window.locator('[contenteditable="true"]').last()
  await field.click()
  await window.keyboard.type('mmm hello m')
  await expect(field).toHaveText('mmm hello m')
  expect(await sessionIds(window)).toEqual(before)

  // Outside a field it does what the person set
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await expectShortcutCreatesSession(window, 'm')
  expect(pageErrors).toEqual([])
})
