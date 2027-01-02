/**
 * MSH-05 (#111): Settings → Modes.
 *
 * - Create a folder mode (Project in the issue, the chat's folder here): it is written to the
 *   folder's `.nexgilemodes`, is listed in the `/` menu's "Modes", and a message in it
 *   carries its role definition. A slug or name already in use, or a bad slug, is refused.
 * - Rename it (a taken name is refused); Delete asks first, Cancel keeps it.
 * - Reset to default restores a built-in mode's changed role definition.
 * - Preview System Prompt shows the full system prompt of the selected mode.
 * - Export writes a YAML file; importing it in a session on another folder recreates the mode.
 * - The links under the custom instructions create and open the rules files the modes read.
 * - A mode limited to an MCP server that is not connected says so; deleting a mode defined by an
 *   agent file names the file and moves it to the trash.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, systemPromptText, lastUserText, type FakeLlmServer } from './support/fake-llm-server'
import { sendPrompt, setUpFakeModel, startNewSession } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { trustFolder } from './support/trust'
import { composerForm, openSlashMenu, slashMenu, slashModeRow } from './support/modes'
import { isWritten } from './support/files'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'Mode reply.' })
})

test.afterEach(async () => {
  await llm.close()
})

const shots = process.env.MSH05_SCREENSHOTS

/** Close the `/` menu opened only to look at it, and empty the composer. */
async function closeSlashMenu(window: Page): Promise<void> {
  await window.keyboard.press('Escape')
  await expect(slashMenu(window)).toHaveCount(0)
  await window.keyboard.press('ControlOrMeta+A')
  await window.keyboard.press('Backspace')
}

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

async function selectMode(window: Page, query: string, slug: string): Promise<void> {
  await window.getByTestId('mode-select-trigger').click()
  await window.getByTestId('mode-search-input').fill(query)
  await window.getByTestId(`mode-option-${slug}`).click()
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', slug)
}

test('Settings → Modes: create, rename, delete, reset, preview, export and import', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  const folder = join(profile.home, 'repo')
  const otherFolder = join(profile.home, 'other-repo')
  mkdirSync(folder, { recursive: true })
  mkdirSync(otherFolder, { recursive: true })
  const modesFile = join(folder, '.nexgilemodes')
  const otherModesFile = join(otherFolder, '.nexgilemodes')
  const promptsFile = join(profile.configDir, 'mode-prompts.json')
  const exportPath = join(profile.home, 'docs-writer-export.yaml')

  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  await trustFolder(window, folder)
  await trustFolder(window, otherFolder)
  const [workspaceSlug] = readdirSync(join(profile.configDir, 'workspaces'))
  const workspaceConfigPath = join(profile.configDir, 'workspaces', workspaceSlug!, '.nexgile', 'config.json')
  const useFolder = (dir: string) => {
    const config = JSON.parse(readFileSync(workspaceConfigPath, 'utf-8'))
    config.defaults = { ...(config.defaults ?? {}), workingDirectory: dir }
    writeFileSync(workspaceConfigPath, JSON.stringify(config, null, 2))
  }
  useFolder(folder)
  await startNewSession(window)

  await openSettingsPage(window, 'Modes')
  await expect(window.getByRole('heading', { name: 'Modes' }).first()).toBeVisible()
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', 'code')
  await expect(window.getByText(`Folder modes: ${modesFile}`)).toBeVisible()

  // Create: a taken name and a bad slug are refused, then a folder mode is saved to .nexgilemodes
  await window.getByTestId('add-mode-button').click()
  const create = window.getByTestId('create-mode-dialog')
  await expect(create.getByLabel('Name', { exact: true })).toHaveValue('New Custom Mode')
  await expect(create.getByLabel('Slug', { exact: true })).toHaveValue('new-custom-mode')
  await create.getByLabel('Name', { exact: true }).fill('Code')
  await create.getByLabel('Slug', { exact: true }).fill('bad slug')
  await create.getByTestId('create-mode-submit').click()
  await expect(create.getByTestId('create-mode-name-error')).toHaveText('A mode named "Code" already exists. Choose another name.')
  await expect(create.getByTestId('create-mode-slug-error')).toHaveText('Slug must contain only letters, numbers and dashes')
  await expect(create.getByTestId('create-mode-role-error')).toHaveText('Role definition is required')
  await create.getByLabel('Name', { exact: true }).fill('Docs Writer')
  await expect(create.getByLabel('Slug', { exact: true })).toHaveValue('docs-writer')
  await create.getByLabel('Slug', { exact: true }).fill('debug')
  await create.getByTestId('create-mode-source-project').check()
  await create.getByLabel('Role Definition').fill('You are DOCS-ROLE-77, a technical writer.')
  await create.getByLabel('Short description (for humans)').fill('Write and edit docs')
  await create.getByTestId('create-mode-submit').click()
  await expect(create.getByTestId('create-mode-slug-error')).toHaveText('The slug "debug" is already used by the mode "Debug". Choose another slug.')
  await create.getByLabel('Slug', { exact: true }).fill('docs-writer')
  if (shots) await window.screenshot({ path: join(shots, 'msh05-create.png') })
  await create.getByTestId('create-mode-submit').click()
  await expect(create).toHaveCount(0)
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', 'docs-writer')
  await expect(window.getByTestId('mode-select-trigger')).toContainText('Docs Writer')
  await expect(window.getByTestId('mode-select-trigger')).toContainText('Folder')
  expect(readFileSync(modesFile, 'utf-8')).toContain('slug: docs-writer')
  expect(readFileSync(modesFile, 'utf-8')).toContain('roleDefinition: You are DOCS-ROLE-77, a technical writer.')
  expect(readFileSync(modesFile, 'utf-8')).not.toContain('source:')

  // Custom mode: Edit tools shows the group checkboxes; a built-in mode's tools cannot be changed
  await window.getByTestId('edit-tools-button').click()
  await window.getByTestId('tool-group-command').locator('input').click()
  await expect(window.getByTestId('tool-group-command').locator('input')).not.toBeChecked()
  await expect.poll(() => readFileSync(modesFile, 'utf-8')).not.toContain('command')
  await window.getByTestId('edit-tools-button').click()
  await expect(window.getByTestId('mode-tools-summary')).toHaveText('Read Files, Edit Files, Use MCP')
  if (shots) await window.screenshot({ path: join(shots, 'msh05-custom-mode.png') })

  // AC: the new mode is in the `/` menu's "Modes", and a message in it carries its role
  await closeSettings(window)
  await openSlashMenu(window, '/docs')
  await expect(slashModeRow(window, 'docs-writer')).toContainText('Docs Writer')
  await expect(slashModeRow(window, 'docs-writer')).toContainText('Write and edit docs')
  await slashModeRow(window, 'docs-writer').click()
  await expect(composerForm(window)).toHaveAttribute('data-composer-mode', 'docs-writer')
  await sendPrompt(window, 'hello DOCS-TURN')
  await expect.poll(() => llm.requests.some(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('DOCS-TURN')), { timeout: 60_000 }).toBe(true)
  const turn = llm.requests.find(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes('DOCS-TURN'))!
  expect(systemPromptText(turn.body)).toContain('<mode slug="docs-writer" name="Docs Writer">')
  expect(systemPromptText(turn.body)).toContain('You are DOCS-ROLE-77, a technical writer.')

  // AC: rename (a taken name is refused)
  await openSettingsPage(window, 'Modes')
  await selectMode(window, 'docs', 'docs-writer')
  await window.getByTestId('rename-mode-button').click()
  await window.getByTestId('mode-rename-input').fill('Chat')
  await window.getByTestId('save-mode-rename-button').click()
  await expect(window.getByTestId('mode-rename-error')).toHaveText('A mode named "Chat" already exists. Choose another name.')
  await window.getByTestId('mode-rename-input').fill('Docs Author')
  await window.getByTestId('save-mode-rename-button').click()
  await expect(window.getByTestId('mode-select-trigger')).toContainText('Docs Author')
  await expect.poll(() => readFileSync(modesFile, 'utf-8')).toContain('name: Docs Author')

  // AC: Preview shows the full system prompt of the selected mode
  await window.getByTestId('preview-prompt-button').click()
  const preview = window.getByTestId('system-prompt-dialog')
  await expect(preview).toContainText('System Prompt (Docs Author mode)')
  await expect(preview.getByTestId('system-prompt-text')).toContainText('<mode slug="docs-writer" name="Docs Author">')
  await expect(preview.getByTestId('system-prompt-text')).toContainText('You are DOCS-ROLE-77, a technical writer.')
  await expect(preview.getByTestId('system-prompt-text')).toContainText('Tools in this mode: read files, edit files, no commands')
  if (shots) await window.screenshot({ path: join(shots, 'msh05-preview.png') })
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(preview).toHaveCount(0)

  // AC: Export writes a YAML file
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
  }, exportPath)
  await window.getByTestId('export-mode-toolbar-button').click()
  await expect.poll(() => isWritten(exportPath)).toBe(true)
  const exported = readFileSync(exportPath, 'utf-8')
  expect(exported).toContain('customModes:')
  expect(exported).toContain('slug: docs-writer')
  expect(exported).toContain('name: Docs Author')

  // The rules links: the mode's folder rules file and the one for all modes, created and opened
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    ;(globalThis as { __openedPaths?: string[] }).__openedPaths = opened
    shell.openPath = (async (path: string) => { opened.push(path); return '' }) as typeof shell.openPath
  })
  const openedPaths = () => app.evaluate(() => (globalThis as { __openedPaths?: string[] }).__openedPaths ?? [])
  await expect(window.getByTestId('mode-rules-hint')).toHaveText('Custom instructions specific to Docs Author mode can also be loaded from the .nexgile/rules-docs-writer/ folder in this folder or from the global ~/.nexgile-opencode/rules-docs-writer/.')
  const modeRulesFile = join(folder, '.nexgile', 'rules-docs-writer', 'rules.md')
  await window.getByTestId('mode-rules-folder-link').click()
  await expect.poll(() => existsSync(modeRulesFile)).toBe(true)
  await expect.poll(openedPaths).toContain(modeRulesFile)
  await expect(window.getByTestId('global-rules-hint')).toHaveText('Instructions can also be loaded from the .nexgile/rules/ folder in this folder or from the global ~/.nexgile-opencode/rules/.')
  const allModesRulesFile = join(folder, '.nexgile', 'rules', 'rules.md')
  await window.getByTestId('global-rules-folder-link').click()
  await expect.poll(() => existsSync(allModesRulesFile)).toBe(true)
  await expect.poll(openedPaths).toContain(allModesRulesFile)
  // A rule for all modes reaches the mode's system prompt
  writeFileSync(allModesRulesFile, 'ALL-MODES-RULE-31: answer in English.')
  await window.getByTestId('preview-prompt-button').click()
  await expect(preview.getByTestId('system-prompt-text')).toContainText('ALL-MODES-RULE-31: answer in English.')
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(preview).toHaveCount(0)

  // AC: delete asks first; Cancel keeps the mode, Delete removes it
  await window.getByTestId('delete-mode-button').click()
  const del = window.getByTestId('delete-mode-dialog')
  await expect(del).toContainText('Are you sure you want to delete the mode "Docs Author"?')
  await del.getByRole('button', { name: 'Cancel' }).click()
  await expect(del).toHaveCount(0)
  expect(readFileSync(modesFile, 'utf-8')).toContain('docs-writer')
  await window.getByTestId('delete-mode-button').click()
  await del.getByTestId('delete-mode-confirm').click()
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', 'code')
  await expect.poll(() => readFileSync(modesFile, 'utf-8')).not.toContain('docs-writer')

  // AC: Reset to default restores a built-in field. Whoever hears the buttons hears which field each is for
  await expect(window.getByTestId('role-definition-reset')).toHaveAccessibleName('Reset to default Role Definition')
  await expect(window.getByTestId('custom-instructions-reset')).toHaveAccessibleName(/^Reset to default .*Custom Instructions/)
  const builtinRole = await window.getByTestId('code-prompt-textarea').inputValue()
  await window.getByTestId('code-prompt-textarea').fill('You are CODE-ROLE-CHANGED.')
  await window.getByTestId('code-description-textfield').click()
  await expect.poll(() => existsSync(promptsFile) ? readFileSync(promptsFile, 'utf-8') : '').toContain('CODE-ROLE-CHANGED')
  await window.getByTestId('preview-prompt-button').click()
  await expect(preview.getByTestId('system-prompt-text')).toContainText('You are CODE-ROLE-CHANGED.')
  await preview.getByRole('button', { name: 'Close', exact: true }).first().click()
  await window.getByTestId('role-definition-reset').click()
  await expect(window.getByTestId('code-prompt-textarea')).toHaveValue(builtinRole)
  await expect.poll(() => readFileSync(promptsFile, 'utf-8')).not.toContain('CODE-ROLE-CHANGED')
  await closeSettings(window)

  // AC: importing the export in a session on another folder recreates the mode there
  useFolder(otherFolder)
  await startNewSession(window)
  await openSettingsPage(window, 'Modes')
  await expect(window.getByText(`Folder modes: ${otherModesFile}`)).toBeVisible()
  await window.getByTestId('import-mode-toolbar-button').click()
  const importDialog = window.getByTestId('import-mode-dialog')
  await expect(importDialog).toContainText('Choose where to import this mode:')
  await importDialog.getByTestId('import-level-project').check()
  if (shots) await window.screenshot({ path: join(shots, 'msh05-import.png') })
  await importDialog.getByTestId('import-mode-confirm').click()
  await expect(importDialog).toHaveCount(0)
  await expect(window.getByText('Imported the mode "Docs Author"')).toBeVisible()
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', 'docs-writer')
  expect(readFileSync(otherModesFile, 'utf-8')).toContain('slug: docs-writer')
  await closeSettings(window)
  // …listed in the `/` menu under its new name (typed text matches the name too)
  await openSlashMenu(window, '/author')
  await expect(slashModeRow(window, 'docs-writer')).toContainText('Docs Author')
  await closeSlashMenu(window)

  // A mode limited to an MCP server that is not connected here: "(not connected)"
  writeFileSync(otherModesFile, readFileSync(otherModesFile, 'utf-8').replace('customModes:\n', 'customModes:\n  - slug: mcp-limited\n    name: MCP Limited\n    roleDefinition: You use one server.\n    groups: [read, mcp]\n    allowedMcpServers: [gone-server]\n'))
  const helperAgent = join(otherFolder, '.nexgile', 'agents', 'helper.md')
  write(helperAgent, '---\nslug: helper\nname: Helper Agent\nroleDefinition: You help.\ngroups: [read]\n---\nHelp briefly.\n')
  await openSettingsPage(window, 'Modes')
  await selectMode(window, 'limited', 'mcp-limited')
  await window.getByTestId('edit-tools-button').click()
  await expect(window.getByTestId('mcp-server-not-connected')).toHaveText('gone-server (not connected)')
  await window.getByTestId('edit-tools-button').click()

  // Deleting a mode defined by an agent file: the dialog names the file, which goes to the trash
  await selectMode(window, 'helper', 'helper')
  await window.getByTestId('delete-mode-button').click()
  const deleteAgent = window.getByTestId('delete-mode-dialog')
  await expect(deleteAgent.getByTestId('delete-mode-agent-file')).toHaveText(`Its definition file ${helperAgent} will be moved to the trash.`)
  if (shots) await window.screenshot({ path: join(shots, 'msh05-delete-agent-file.png') })
  await deleteAgent.getByTestId('delete-mode-confirm').click()
  await expect(window.getByTestId('mode-fields')).toHaveAttribute('data-mode', 'code')
  await expect.poll(() => existsSync(helperAgent)).toBe(false)
  await closeSettings(window)
  await openSlashMenu(window)
  await expect(slashModeRow(window, 'debug')).toBeVisible()
  await expect(slashModeRow(window, 'helper')).toHaveCount(0)
  await closeSlashMenu(window)

  expect(pageErrors).toEqual([])
})
