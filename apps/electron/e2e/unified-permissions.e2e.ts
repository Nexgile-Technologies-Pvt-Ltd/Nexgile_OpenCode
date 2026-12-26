import { join } from 'node:path'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { closeSettings, openSettingsPage } from './support/settings-dialog'

test('Permissions unifies workspace controls, preserves saves and keeps workspace and chat scope', async ({ launch, profile }) => {
  const { window, pageErrors } = await launch()
  await enterWithoutConnection(window)
  // A new workspace: the switches under Permissions Cycling say what Shift+Tab goes through
  await openSettingsPage(window, 'Permissions')
  const cycling = window.getByTestId('workspace-permission-defaults')
  for (const label of ['Manual', 'Edit automatically', 'Plan', 'Auto']) {
    await expect(cycling.getByRole('switch', { name: new RegExp(`^${label} `) })).toBeChecked()
  }
  await expect(cycling.getByRole('switch', { name: /^Bypass permissions / })).not.toBeChecked()
  await closeSettings(window)
  const seeded = await window.evaluate(async secondRoot => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const [workspace] = await api.getWorkspaces()
    const second = await api.createWorkspace(secondRoot, 'Other workspace')
    await api.updateWorkspaceSetting(workspace!.id, 'permissionMode', 'safe')
    await api.updateWorkspaceSetting(workspace!.id, 'cyclablePermissionModes', ['safe', 'ask', 'guarded'])
    const existing = await api.createSession(workspace!.id)
    return { workspaceId: workspace!.id, secondId: second.id, existingId: existing.id, secondSettings: await api.getWorkspaceSettings(second.id) }
  }, join(profile.home, 'other-workspace'))

  await openSettingsPage(window, 'Workspace')
  await expect(window.getByTestId('workspace-permission-defaults')).toHaveCount(0)
  await expect(window.getByText('Permissions Cycling', { exact: true })).toHaveCount(0)
  await window.getByRole('button', { name: 'Manage permissions', exact: true }).click()

  const workspace = window.getByTestId('workspace-permissions-scope')
  const application = window.getByTestId('application-permissions-scope')
  const defaults = workspace.getByTestId('workspace-permission-defaults')
  const workspaceTab = window.getByRole('tab', { name: 'Workspace permissions', exact: true })
  const globalTab = window.getByRole('tab', { name: 'Global permissions', exact: true })
  await expect(workspaceTab).toHaveAttribute('aria-selected', 'true')
  await expect(workspaceTab).toHaveAccessibleDescription('Defaults and rules for this workspace')
  await expect(globalTab).toHaveAccessibleDescription('Shared across every workspace')
  if (process.env.E2E_SCREENSHOT_DIR) {
    await window.getByRole('tablist', { name: 'Permission scope' }).screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'permission-reference-tabs.png') })
  }
  await expect(workspace).toHaveAccessibleName(/^Workspace: /)
  await expect(workspace.getByRole('heading', { name: 'My Workspace', exact: true })).toBeVisible()
  await expect(workspace).toContainText('New chat defaults affect future chats only; global rules also apply.')
  await expect(application).toBeHidden()
  await globalTab.click()
  await expect(globalTab).toHaveAttribute('aria-selected', 'true')
  await expect(application).toBeVisible()
  await expect(application).toHaveAccessibleName('Global permissions · All workspaces')
  await expect(application.getByRole('heading', { name: 'All workspaces', exact: true })).toBeVisible()
  await expect(application).toContainText('Shared by all workspaces and chats.')
  await expect(workspace).toBeHidden()
  await expect(window.getByText('Default permissions for new chats', { exact: true })).toBeHidden()
  if (process.env.E2E_SCREENSHOT_DIR) {
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'global-permissions.png') })
  }
  // Notes for Auto mode's reviewer that are too long are not cut in the middle of a name: the page says so and keeps
  // what was saved before.
  const notes = application.getByRole('textbox', { name: 'Trusted infrastructure' })
  const savedNotes = () => window.evaluate(async () => (await (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI.getAutoModeSettings()).environmentNotes)
  await notes.fill('registry.example.com')
  await expect.poll(savedNotes).toBe('registry.example.com')
  await notes.fill('x'.repeat(2_003))
  await expect(application).toContainText('Not saved: notes can be up to 2,000 characters. Remove 3 to save them.')
  await window.waitForTimeout(1_200)
  expect(await savedNotes()).toBe('registry.example.com')
  await notes.fill('x'.repeat(2_000))
  await expect.poll(async () => (await savedNotes()).length).toBe(2_000)
  await notes.fill('')
  // Arrow keys switch scopes without exposing both sets of controls at once.
  await globalTab.focus()
  await window.keyboard.press('ArrowLeft')
  await expect(workspaceTab).toHaveAttribute('aria-selected', 'true')
  await expect(application).toBeHidden()
  if (process.env.E2E_SCREENSHOT_DIR) {
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'workspace-scope-keyboard.png') })
  }
  await expect(defaults.getByRole('button', { name: 'Plan', exact: true })).toBeVisible()
  await expect(defaults.getByRole('switch', { name: /^Auto / })).toBeChecked()
  await expect(defaults.getByRole('switch', { name: /^Edit automatically / })).not.toBeChecked()

  // Only this workspace's future chats adopt the new starting level.
  await defaults.getByRole('button', { name: 'Plan', exact: true }).click()
  await window.getByRole('dialog').getByRole('button', { name: /^Manual Asks before/ }).click()
  await expect.poll(() => window.evaluate(async id => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    return (await api.getWorkspaceSettings(id))?.permissionMode
  }, seeded.workspaceId)).toBe('ask')

  await defaults.getByRole('switch', { name: /^Auto / }).click()
  await expect(defaults.getByRole('switch', { name: /^Auto / })).not.toBeChecked()
  await defaults.getByRole('switch', { name: /^Manual / }).click()
  await expect(defaults.getByRole('status')).toContainText('At least 2')
  await expect(defaults.getByRole('switch', { name: /^Manual / })).toBeChecked()
  await globalTab.click()
  await workspaceTab.click()
  await expect(defaults.getByRole('button', { name: 'Manual', exact: true })).toBeVisible()
  await expect(defaults.getByRole('switch', { name: /^Auto / })).not.toBeChecked()

  const result = await window.evaluate(async ids => {
    const api = (globalThis as unknown as { electronAPI: ElectronAPI }).electronAPI
    const next = await api.createSession(ids.workspaceId)
    return {
      nextMode: next.permissionMode,
      existingMode: (await api.getSessions()).find(session => session.id === ids.existingId)?.permissionMode,
      settings: await api.getWorkspaceSettings(ids.workspaceId),
      secondSettings: await api.getWorkspaceSettings(ids.secondId),
    }
  }, seeded)
  expect(result.nextMode).toBe('ask')
  expect(result.existingMode).toBe('safe')
  expect(result.settings?.cyclablePermissionModes).toEqual(['safe', 'ask'])
  expect(result.secondSettings).toEqual(seeded.secondSettings)

  // Reopening reads the persisted values from the same storage used before the move.
  await closeSettings(window)
  await openSettingsPage(window, 'Permissions')
  await expect(defaults.getByRole('button', { name: 'Manual', exact: true })).toBeVisible()
  await expect(defaults.getByRole('switch', { name: /^Auto / })).not.toBeChecked()
  await expect(defaults.getByRole('switch', { name: /^Plan / })).toBeChecked()
  if (process.env.E2E_SCREENSHOT_DIR) {
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'unified-permissions.png') })
    await window.setViewportSize({ width: 1080, height: 800 })
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'workspace-scope-narrow.png') })
    await globalTab.click()
    await window.screenshot({ path: join(process.env.E2E_SCREENSHOT_DIR, 'global-scope-narrow.png') })
  }
  expect(pageErrors).toEqual([])
})
