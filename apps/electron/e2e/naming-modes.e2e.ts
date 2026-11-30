/**
 * NAM-01: "Mode" means the agent role, not the permission level.
 *
 * The composer has no mode button: the roles are the `/` menu's "Modes" and the composer form
 * carries the chat's mode; the permission control is "Permissions", and the `/` menu lists no
 * permission levels; Settings says "Default permissions" and "Permissions Cycling"; Shift+Tab
 * still cycles the permission level and leaves the mode alone, but not while the `/` menu is open
 * (there it moves up the list, NAM-01-12).
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { composerForm } from './support/modes'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello.' })
})

test.afterEach(async () => {
  await llm.close()
})

test('NAM-01: Modes are the roles in the / menu, Permissions is the permission control, Shift+Tab still cycles', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // The permission control is "Permissions"; there is no mode button (the form carries the mode)
  const permissions = window.getByRole('button', { name: /^Permissions: / })
  await expect(permissions).toHaveAccessibleName('Permissions: Auto')
  await expect(window.getByRole('button', { name: /^Permission Mode/ })).toHaveCount(0)
  await expect(window.getByRole('button', { name: /^Mode: / })).toHaveCount(0)
  const mode = (await composerForm(window).getAttribute('data-composer-mode'))!
  expect(mode).toBeTruthy()

  // Shift+Tab cycles the permission level (keyboard shortcut unchanged), not the mode, in Claude Code's order
  // since COW-05: Manual → Edit automatically → Plan → Auto
  await composer(window).click()
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Manual')
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Edit automatically')
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', mode)

  // The `/` menu: "Modes" heads the roles as `/slug` rows (MSH-04); the permission levels are not
  // in it (the permission chip and Shift+Tab choose them)
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(menu).toBeVisible()
  await expect(menu.getByText('Modes', { exact: true })).toHaveCount(1)
  await expect(menu.locator('[data-slash-command="mode:code"]')).toContainText('/code')
  await expect(menu.locator('[data-slash-command^="mode:"]').filter({ hasText: 'Explore' })).toHaveCount(0)
  await expect(menu.getByText('Permissions', { exact: true })).toHaveCount(0)
  await expect(menu.getByRole('option', { name: 'Explore', exact: true })).toHaveCount(0)
  // NAM-01-12: while the menu is open, Shift+Tab moves up the list; it neither picks an item
  // nor cycles the permission level
  const firstItem = (await menu.getByRole('option', { selected: true }).getAttribute('data-slash-command'))!
  await window.keyboard.press('ArrowDown')
  await expect(menu.getByRole('option', { selected: true })).not.toHaveAttribute('data-slash-command', firstItem)
  await window.keyboard.press('Shift+Tab')
  await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-slash-command', firstItem)
  await expect(menu).toBeVisible()
  await expect(permissions).toHaveAccessibleName('Permissions: Edit automatically')
  await window.keyboard.press('Escape')
  // Closed again: Shift+Tab cycles as before (Edit automatically → Plan)
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Plan')

  // Settings: the workspace's default level and the Shift+Tab set are "permissions"
  await openSettingsPage(window, 'Permissions')
  const settings = window.getByRole('dialog')
  await expect(settings.getByText('Default permissions for new chats', { exact: true })).toBeVisible()
  await expect(settings.getByText('Permissions Cycling', { exact: true })).toBeVisible()
  await expect(settings.getByText('Select which permission levels to cycle through with Shift+Tab')).toBeVisible()
  await expect(settings.getByText(/^Default mode$|^Mode Cycling$/)).toHaveCount(0)
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
