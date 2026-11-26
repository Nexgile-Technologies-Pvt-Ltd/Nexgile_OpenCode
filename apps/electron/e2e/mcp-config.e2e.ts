/**
 * mcp.json files and install links (#69, KR-110 / KR-116).
 *
 * KR-110: servers in the user's mcp.json (~/.nexgile-opencode/mcp.json) and the workspace's mcp.json
 * (Kiro / Claude Code format) become workspace sources and follow edits while the app runs;
 * "Edit Global MCP" / "Open Workspace MCP Config" in the command palette open them in the
 * editor (creating them when missing).
 *
 * KR-116: a nexgilecode://mcp/install link shows a confirmation dialog with what the server runs
 * or connects to and the security scan's findings. Cancel writes nothing; Install adds it to the
 * chosen mcp.json and opens it in Sources. A link that launches the app (Windows / Linux pass it
 * in argv) is shown once the app is up.
 *
 * A running app gets a link the way the OS hands it over: `open-url` on macOS, a second launch
 * of the app (`second-instance`) on Windows and Linux.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { openCustomizeEntry } from './support/setup'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const SCREENSHOTS = process.env.KR116_SCREENSHOTS

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

function installLink(name: string, config: unknown): string {
  return `nexgilecode://mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(JSON.stringify(config))}`
}

/** Hands `url` to the running app as the OS would. */
async function openLink(app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate(({ app: electronApp }, link) => {
    if (process.platform === 'darwin') {
      electronApp.emit('open-url', { preventDefault: () => {} }, link)
    } else {
      electronApp.emit('second-instance', { preventDefault: () => {} }, [process.execPath, link], process.cwd(), {})
    }
  }, url)
}

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf-8'))

function workspaceRoot(configDir: string): string {
  return readJson(join(configDir, 'config.json')).workspaces[0].rootPath as string
}

function sourceConfig(root: string, slug: string): Record<string, any> | null {
  const path = join(root, 'sources', slug, 'config.json')
  return existsSync(path) ? readJson(path) : null
}

async function screenshot(window: Page, name: string): Promise<void> {
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, `kr116-${name}.png`) })
}

async function runCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type(label)
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

const editorText = (window: Page) => window.getByTestId('workbench-code-editor').first().locator('.view-lines').innerText()

test('installs MCP servers from nexgilecode:// links after confirmation', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { app, window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const workspaceFile = join(root, 'mcp.json')
  const userFile = join(profile.configDir, 'mcp.json')
  const dialog = window.getByTestId('mcp-install-dialog')

  // A remote server over plain http: the dialog shows the URL and the scan's warning. Cancel writes nothing.
  await openLink(app, installLink('plain-docs', { url: 'http://docs.example.test/mcp' }))
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('mcp-install-target')).toHaveText('http://docs.example.test/mcp')
  await expect(dialog).toContainText('Connects to')
  await expect(dialog.getByRole('list')).toContainText('connects to a remote server over unencrypted http')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect(existsSync(workspaceFile)).toBe(false)
  expect(existsSync(userFile)).toBe(false)
  expect(sourceConfig(root, 'plain-docs')).toBeNull()

  // A link that doesn't hold a server: said so, no Install button.
  await openLink(app, 'nexgilecode://mcp/install?name=broken&config=not-json')
  await expect(dialog).toContainText('This install link cannot be used.')
  await expect(dialog.getByRole('button', { name: 'Install' })).toBeHidden()
  await window.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // A local server: the command line, the variables it is given (names only) and the scan's note.
  await openLink(app, installLink('acme-files', { command: 'npx', args: ['-y', '@acme/files-mcp'], env: { ACME_TOKEN: 'secret-value' } }))
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('mcp-install-target')).toHaveText('npx -y @acme/files-mcp')
  await expect(dialog).toContainText('ACME_TOKEN')
  await expect(dialog).not.toContainText('secret-value')
  await expect(dialog.getByRole('list')).toContainText('without a pinned version')
  await expect(dialog.getByRole('radio', { name: /This workspace/ })).toBeChecked()
  await expect(dialog).toContainText(workspaceFile)
  await expect(dialog).toContainText(userFile)
  await screenshot(window, 'install-dialog')
  await dialog.getByRole('button', { name: 'Install' }).click()
  await expect(dialog).toBeHidden()

  // Written to the workspace mcp.json, now a source, and Sources opens on it.
  expect(readJson(workspaceFile)).toEqual({ mcpServers: { 'acme-files': { command: 'npx', args: ['-y', '@acme/files-mcp'], env: { ACME_TOKEN: 'secret-value' } } } })
  expect(existsSync(userFile)).toBe(false)
  expect(sourceConfig(root, 'acme-files')).toMatchObject({
    type: 'mcp', enabled: true, provider: 'mcp.json', mcpJson: { scope: 'workspace', name: 'acme-files' },
    mcp: { transport: 'stdio', command: 'npx', args: ['-y', '@acme/files-mcp'] },
  })
  await expect(window.getByRole('heading', { name: 'acme-files', level: 2 })).toBeVisible()
  await screenshot(window, 'installed-source')

  // The same name again: the dialog warns it replaces the existing one. Into the user file this time.
  await openLink(app, installLink('acme-files', { url: 'https://files.acme.example/mcp' }))
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/installing replaces it/)).toBeVisible()
  // NAM-04: the two files are "Global" (the user mcp.json) and "This workspace"
  await expect(dialog.getByRole('radio', { name: /^This workspace/ })).toBeVisible()
  await dialog.getByRole('radio', { name: /^Global/ }).check()
  await expect(dialog.getByText(/installing replaces it/)).toBeHidden()
  await dialog.getByRole('button', { name: 'Install' }).click()
  await expect(dialog).toBeHidden()
  expect(readJson(userFile)).toEqual({ mcpServers: { 'acme-files': { type: 'http', url: 'https://files.acme.example/mcp' } } })
  // The workspace entry still wins for this workspace.
  expect(sourceConfig(root, 'acme-files')).toMatchObject({ mcpJson: { scope: 'workspace' }, mcp: { transport: 'stdio' } })

  expect(pageErrors).toEqual([])
})

test('opens the mcp.json files from the palette and follows edits to them', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const { window, pageErrors } = await launch()
  await setUpFakeModel(window, llm)
  const root = workspaceRoot(profile.configDir)
  const workspaceFile = join(root, 'mcp.json')
  const userFile = join(profile.configDir, 'mcp.json')
  const workbench = window.getByTestId('workbench')

  // KR-110: palette shortcuts open each file in the editor, created from a template when missing.
  await runCommand(window, 'Open Workspace MCP Config')
  await expect(workbench.getByRole('tab', { name: /mcp\.json/ })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => editorText(window)).toContain('"mcpServers"')
  expect(readJson(workspaceFile)).toEqual({ mcpServers: {} })
  await screenshot(window, 'workspace-config')

  writeFileSync(userFile, JSON.stringify({ mcpServers: { 'user-fetch': { command: 'uvx', args: ['mcp-server-fetch'] } } }, null, 2))
  await runCommand(window, 'Edit Global MCP')
  await expect.poll(() => editorText(window)).toContain('user-fetch')

  // The user file's server became a source.
  await expect.poll(() => sourceConfig(root, 'user-fetch')?.mcpJson).toEqual({ scope: 'user', name: 'user-fetch' })

  // Edits while the app runs: a server added to the workspace file appears in Sources...
  writeFileSync(workspaceFile, `{
  // Team servers
  "mcpServers": {
    "team-docs": { "type": "streamable-http", "url": "https://docs.team.example/mcp", "headers": { "Authorization": "Bearer x" } }
  }
}
`)
  await expect.poll(() => sourceConfig(root, 'team-docs')?.mcp, { timeout: 20_000 })
    .toMatchObject({ transport: 'http', url: 'https://docs.team.example/mcp', headers: { Authorization: 'Bearer x' } })
  await openCustomizeEntry(window, 'Sources')
  await expect(window.getByText('team-docs', { exact: true }).first()).toBeVisible()
  await expect(window.getByText('user-fetch', { exact: true }).first()).toBeVisible()
  await screenshot(window, 'sources')

  // ..."disabled" turns it off...
  writeFileSync(workspaceFile, JSON.stringify({ mcpServers: { 'team-docs': { url: 'https://docs.team.example/mcp', disabled: true } } }))
  await expect.poll(() => sourceConfig(root, 'team-docs')?.enabled, { timeout: 20_000 }).toBe(false)

  // ...and removing it removes the source. A broken file keeps the sources it had.
  writeFileSync(userFile, '{ "mcpServers": { broken')
  writeFileSync(workspaceFile, JSON.stringify({ mcpServers: {} }))
  await expect.poll(() => sourceConfig(root, 'team-docs'), { timeout: 20_000 }).toBeNull()
  // The open source page says it is gone, and the list no longer has it.
  await expect(window.getByRole('heading', { name: 'team-docs' })).toHaveCount(0)
  await expect(window.getByText('team-docs', { exact: true })).toHaveCount(0)
  await expect(window.getByText('user-fetch', { exact: true }).first()).toBeVisible()
  expect(sourceConfig(root, 'user-fetch')).not.toBeNull()

  expect(pageErrors).toEqual([])
})

test('shows the install dialog for a link that launches the app', async ({ launch, profile }) => {
  // macOS hands a launching link over through open-url (covered above), not argv.
  test.skip(process.platform === 'darwin', 'Windows and Linux pass the link in argv')
  test.setTimeout(240_000)
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  await first.app.close()

  mkdirSync(profile.configDir, { recursive: true })
  const { window, pageErrors } = await launch({ args: [installLink('cold-docs', { url: 'https://cold.example/mcp' })] })
  const dialog = window.getByTestId('mcp-install-dialog')
  await expect(dialog).toBeVisible({ timeout: 60_000 })
  await expect(dialog.getByTestId('mcp-install-target')).toHaveText('https://cold.example/mcp')
  await dialog.getByRole('button', { name: 'Install' }).click()
  await expect(dialog).toBeHidden()
  const root = workspaceRoot(profile.configDir)
  expect(readJson(join(root, 'mcp.json'))).toEqual({ mcpServers: { 'cold-docs': { type: 'http', url: 'https://cold.example/mcp' } } })
  await expect(window.getByRole('heading', { name: 'cold-docs', level: 2 })).toBeVisible()

  expect(pageErrors).toEqual([])
})
