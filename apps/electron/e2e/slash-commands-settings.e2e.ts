/**
 * Settings → Slash Commands (MSH-11): the Coding Agent's Slash Commands page.
 *
 * - Folder Commands, Global Commands and the built-in ones; another tool's file carries its
 *   tool's badge and has no Delete; a file that is not used says why.
 * - Add Slash Command refuses a name in EDITOR_SLASH_COMMANDS with the reason, and writes
 *   `.nexgile/commands/<name>.md` with its front matter; `/name` lists it at once.
 * - Delete asks first, then removes the file.
 * - "Enable model-initiated slash commands" is saved in config.json.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm, composer } from './support/setup'
import { openSettingsPage } from './support/settings-dialog'
import { isWritten } from './support/files'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Sure, on it.' })
})

test.afterEach(async () => {
  await llm.close()
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

async function clearComposer(window: Page): Promise<void> {
  await composer(window).click()
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
  await expect(composer(window)).toHaveText('')
}

const shot = (window: Page, name: string) => window.screenshot({ path: test.info().outputPath(name) })

test('Settings → Slash Commands: list, unused reasons, create, delete and the model switch', async ({ launch, profile }) => {
  const project = join(profile.home, 'shop')
  const globalDir = join(profile.configDir, 'commands')
  write(join(project, '.nexgile', 'commands', 'deploy.md'), '---\ndescription: Deploy from this folder\n---\nDeploy\n')
  write(join(project, '.nexgile', 'commands', 'btw.md'), '---\ndescription: Shadowed by the app\n---\nx\n')
  write(join(project, '.nexgile', 'commands', 'review.md'), 'x\n')
  write(join(project, '.claude', 'commands', 'explain.md'), '---\ndescription: Explain code\n---\nExplain $ARGUMENTS\n')
  write(join(globalDir, 'deploy.md'), '---\ndescription: Global deploy\n---\nGlobal\n')
  write(join(globalDir, 'standup.md'), '---\ndescription: Daily standup notes\n---\nStandup\n')

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  const workspacesDir = join(profile.configDir, 'workspaces')
  const [workspaceSlug] = readdirSync(workspacesDir)
  const workspaceConfigPath = join(workspacesDir, workspaceSlug!, '.nexgile', 'config.json')
  const workspaceConfig = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
  workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: project }
  writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))

  await window.locator('[data-tutorial="new-chat-button"]').click()
  await window.getByRole('button', { name: 'Trust folder' }).click()
  await expect(window.getByRole('button', { name: 'Trust folder' })).toHaveCount(0)

  await openSettingsPage(window, 'Slash Commands')
  const dialog = window.getByRole('dialog')
  const folder = dialog.getByTestId('folder-commands')
  const global = dialog.getByTestId('global-commands')
  const row = (scope: 'project' | 'global', name: string) => dialog.locator(`[data-command-scope="${scope}"][data-command-name="${name}"]`)

  // Folder commands, with why a file is not used, and another tool's file with its badge
  await expect(folder.locator('[data-command-name]')).toHaveCount(4)
  await expect(row('project', 'deploy')).toHaveAttribute('data-testid', 'slash-command-row')
  await expect(row('project', 'btw').getByTestId('unused-command-note')).toHaveText("Not used: /btw is one of the app's own commands. Rename the file to use it.")
  await expect(row('project', 'review').getByTestId('unused-command-note')).toContainText('Not used: /review is built in, and a folder command cannot replace it.')
  await expect(row('project', 'explain').getByTestId('command-origin-badge')).toHaveText('Claude Code')
  await expect(row('project', 'explain').getByTestId('command-origin-badge')).toHaveAttribute('title', "Read live from Claude Code's folder. Edit opens that file; it is never deleted from here.")
  await expect(row('project', 'explain').getByTestId('delete-command-button')).toHaveCount(0)
  await expect(row('project', 'explain').getByTestId('edit-command-button')).toBeVisible()
  // The global /deploy is shadowed by the folder's own
  await expect(row('global', 'deploy').getByTestId('unused-command-note')).toHaveText('Not used in this folder: its own /deploy replaces this one.')
  await expect(row('global', 'standup')).toHaveAttribute('data-testid', 'slash-command-row')
  await expect(dialog.getByTestId('builtin-commands')).toContainText('/btw')
  await expect(dialog.getByTestId('builtin-commands')).toContainText('/security-review')
  await expect(dialog.getByTestId('slash-commands-footer')).toHaveText('Use slash commands for quick access to frequently used prompts and workflows.')
  await shot(window, 'msh11-list.png')

  // Add Slash Command: a name the app answers itself is refused with the reason
  await dialog.getByTestId('add-slash-command-button').click()
  const create = window.getByTestId('create-command-dialog')
  await expect(create.getByRole('heading', { name: 'Create New Slash Command' })).toBeVisible()
  await create.getByTestId('command-name-input').fill('btw')
  await create.getByTestId('create-command-button').click()
  await expect(create.getByTestId('command-name-error')).toHaveText("/btw is one of the app's own commands, so a command with that name would not run. Choose another name.")
  await create.getByTestId('command-name-input').fill('init')
  await create.getByTestId('create-command-button').click()
  await expect(create.getByTestId('command-name-error')).toHaveText('/init is a built-in command, which a folder command cannot replace. Choose another name, or pick Global to replace the built-in.')
  await create.getByTestId('command-name-input').fill('deploy')
  await create.getByTestId('create-command-button').click()
  await expect(create.getByTestId('command-name-error')).toHaveText('A command named /deploy already exists there.')
  await shot(window, 'msh11-refused.png')

  // A new folder command with its front matter
  await create.getByTestId('command-name-input').fill('Release Notes')
  await expect(create.getByTestId('command-name-input')).toHaveValue('release-notes')
  await create.getByTestId('command-description-input').fill('Write the release notes')
  await create.getByTestId('command-argument-hint-input').fill('<version>')
  await shot(window, 'msh11-create.png')
  await create.getByTestId('create-command-button').click()
  const created = join(project, '.nexgile', 'commands', 'release-notes.md')
  await expect.poll(() => isWritten(created)).toBe(true)
  expect(readFileSync(created, 'utf-8')).toBe('---\ndescription: "Write the release notes"\nargument-hint: "<version>"\n---\n\nThis is a new slash command. Edit this file to customize the command behavior.\n')
  // The new file opens for editing (Settings closes)
  await expect(window.getByRole('dialog')).toBeHidden()

  // /release lists it at once
  await clearComposer(window)
  await window.keyboard.type('/release')
  const menu = window.getByRole('listbox', { name: 'Slash commands' })
  const item = menu.locator('[data-slash-command="file:release-notes"]')
  await expect(item).toHaveAttribute('aria-label', '/release-notes <version>')
  await expect(item).toContainText('Write the release notes · Folder · .nexgile/commands/release-notes.md')
  await shot(window, 'msh11-menu.png')
  await window.keyboard.press('Escape')
  await clearComposer(window)

  // Delete asks first, then the file goes
  await openSettingsPage(window, 'Slash Commands')
  await expect(row('project', 'release-notes')).toBeVisible()
  await row('project', 'release-notes').getByTestId('delete-command-button').click()
  const confirm = window.getByTestId('delete-command-dialog')
  await expect(confirm).toContainText('Are you sure you want to delete the command "release-notes"? This action cannot be undone.')
  await shot(window, 'msh11-delete.png')
  await confirm.getByTestId('confirm-delete-command').click()
  await expect(row('project', 'release-notes')).toHaveCount(0)
  expect(existsSync(created)).toBe(false)

  // A global command; then the model switch, saved in config.json
  await dialog.getByTestId('add-slash-command-button').click()
  await create.getByTestId('command-name-input').fill('weekly')
  await create.getByTestId('command-location-select').click()
  await window.locator('[data-command-location="global"]').click()
  await create.getByTestId('create-command-button').click()
  await expect.poll(() => existsSync(join(globalDir, 'weekly.md'))).toBe(true)
  await openSettingsPage(window, 'Slash Commands')
  await expect(row('global', 'weekly')).toBeVisible()
  const toggle = dialog.getByRole('switch', { name: /Enable model-initiated slash commands/ })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect.poll(() => JSON.parse(readFileSync(join(profile.configDir, 'config.json'), 'utf-8')).runSlashCommand).toBe(false)

  expect(pageErrors).toEqual([])
})
