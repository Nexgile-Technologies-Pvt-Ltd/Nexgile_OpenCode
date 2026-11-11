/**
 * NAM-01: "Mode" means the agent role, not the permission level.
 *
 * The composer shows the role picker as "Mode" and the permission control as
 * "Permissions"; the `/` menu lists the levels under "Permissions"; Settings
 * says "Default permissions" and "Permissions Cycling"; Shift+Tab still cycles
 * the permission level and leaves the mode alone, but not while the `/` menu is open (there it
 * moves up the list, NAM-01-12).
 */
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Hello.' })
})

test.afterEach(async () => {
  await llm.close()
})

test('NAM-01: Mode is the role picker, Permissions is the permission control, Shift+Tab still cycles', async ({ launch }) => {
  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  await window.locator('[data-tutorial="new-chat-button"]').click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // Two controls, two words
  const modeChip = window.getByRole('button', { name: 'Mode', exact: true })
  const permissions = window.getByRole('button', { name: /^Permissions: / })
  await expect(modeChip).toBeVisible()
  await expect(permissions).toHaveAccessibleName('Permissions: Guarded')
  await expect(window.getByRole('button', { name: /^Permission Mode/ })).toHaveCount(0)
  const modeTitle = await modeChip.getAttribute('title')
  expect(modeTitle).toMatch(/^Mode: /)

  // Shift+Tab cycles the permission level (keyboard shortcut unchanged), not the mode
  await composer(window).click()
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Execute')
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Explore')
  expect(await modeChip.getAttribute('title')).toBe(modeTitle)

  // The `/` menu lists the levels under "Permissions"
  await window.keyboard.type('/')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  await expect(menu).toBeVisible()
  await expect(menu.getByText('Permissions', { exact: true })).toBeVisible()
  // "Modes" heads the roles as `/slug` rows (MSH-04), never the permission levels
  await expect(menu.getByText('Modes', { exact: true })).toHaveCount(1)
  await expect(menu.locator('[data-slash-command="mode:code"]')).toContainText('/code')
  await expect(menu.locator('[data-slash-command^="mode:"]').filter({ hasText: 'Explore' })).toHaveCount(0)
  await expect(menu.getByRole('option', { name: 'Explore', exact: true })).toBeVisible()
  // NAM-01-12: while the menu is open, Shift+Tab moves up the list; it neither picks an item
  // nor cycles the permission level
  const firstItem = (await menu.getByRole('option', { selected: true }).getAttribute('data-slash-command'))!
  await window.keyboard.press('ArrowDown')
  await expect(menu.getByRole('option', { selected: true })).not.toHaveAttribute('data-slash-command', firstItem)
  await window.keyboard.press('Shift+Tab')
  await expect(menu.getByRole('option', { selected: true })).toHaveAttribute('data-slash-command', firstItem)
  await expect(menu).toBeVisible()
  await expect(permissions).toHaveAccessibleName('Permissions: Explore')
  await window.keyboard.press('Escape')
  // Closed again: Shift+Tab cycles as before (Explore → Ask to Edit)
  await window.keyboard.press('Shift+Tab')
  await expect(permissions).toHaveAccessibleName('Permissions: Ask')

  // Settings: the workspace's default level and the Shift+Tab set are "permissions"
  await openSettingsPage(window, 'Workspace')
  const settings = window.getByRole('dialog')
  await expect(settings.getByText('Default permissions', { exact: true })).toBeVisible()
  await expect(settings.getByText('Permissions Cycling', { exact: true })).toBeVisible()
  await expect(settings.getByText('Select which permission levels to cycle through with Shift+Tab')).toBeVisible()
  await expect(settings.getByText(/^Default mode$|^Mode Cycling$/)).toHaveCount(0)
  await closeSettings(window)

  expect(pageErrors).toEqual([])
})
