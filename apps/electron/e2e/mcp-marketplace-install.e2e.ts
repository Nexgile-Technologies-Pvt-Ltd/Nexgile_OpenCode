/**
 * MCP-02 (#167): installing from the MCP marketplace.
 *
 * A fake MCP Registry (NEXGILE_MCP_REGISTRY_URL) serves a local server that needs an API key
 * and a remote one. The test checks:
 * - Install opens the install dialog: runtime requirement and whether it is installed, Install
 *   to Global or This folder, and the credentials fields;
 * - the secret goes to the credential store, never into mcp.json;
 * - a newer registry version shows Update available, and Update changes the package version;
 * - an update that puts another package behind the name shows it first;
 * - Uninstall removes the server from the file it was installed to;
 * - the Installed tab lists only the servers installed from the marketplace.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { isWritten } from './support/files'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

const SECRET = 'sk-e2e-very-secret-4711'
let weatherVersion = '1.0.0'
/** What the registry puts behind the weather server's name */
let weatherPackage = '@e2e/weather-mcp'
/** The registry stops listing the weather server (MCP-02-28) */
let weatherGone = false

function registryServers() {
  return [
    {
      server: {
        name: 'io.github.e2e/weather',
        title: 'Weather Tools',
        description: 'Weather forecasts for your location',
        version: weatherVersion,
        repository: { url: 'https://github.com/e2e/weather-mcp', source: 'github' },
        packages: [{
          registryType: 'npm', identifier: weatherPackage, version: weatherVersion, transport: { type: 'stdio' },
          environmentVariables: [
            { name: 'WEATHER_API_KEY', isRequired: true, isSecret: true, description: 'API key from your weather account' },
            { name: 'WEATHER_UNITS', isRequired: false, isSecret: false, default: 'metric', description: 'metric or imperial' },
          ],
        }],
      },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    },
    {
      server: {
        name: 'ai.e2e/notes',
        title: 'Notes Remote',
        description: 'Team notes over the web',
        version: '3.0.0',
        remotes: [{ type: 'streamable-http', url: 'https://notes.e2e.example/mcp' }],
      },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    },
  ]
}

async function startFakeRegistry(): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/v0/servers') {
      const q = (url.searchParams.get('search') ?? '').toLowerCase()
      const items = registryServers().filter(s => !q || s.server.name.toLowerCase().includes(q))
      return json(200, { servers: items, metadata: { count: items.length } })
    }
    if (url.pathname.startsWith('/v0/servers/')) {
      const name = decodeURIComponent(url.pathname.slice('/v0/servers/'.length).replace(/\/versions\/latest$/, ''))
      const found = registryServers().find(s => s.server.name === name && !(weatherGone && name === 'io.github.e2e/weather'))
      return found ? json(200, found) : json(404, { error: 'not found' })
    }
    if (url.pathname === '/servers') return json(200, { servers: [], pagination: { currentPage: 1, pageSize: 20, totalPages: 1, totalCount: 0 } })
    json(404, { error: 'not found' })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections?.() }),
  }
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

async function runCommand(window: Page, label: string): Promise<void> {
  await window.keyboard.press(`${MOD}+Shift+P`)
  const input = window.getByTestId('command-palette').getByRole('combobox')
  await expect(input).toBeFocused()
  await window.keyboard.type(label)
  await expect(window.getByTestId('command-palette').getByRole('option').first()).toContainText(label)
  await window.keyboard.press('Enter')
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf-8'))
}

function serverNames(path: string): string[] {
  return existsSync(path) ? Object.keys(readJson(path).mcpServers ?? {}).sort() : []
}

const row = (window: Page, name: string) => window.getByTestId('mcp-marketplace-entry').filter({ has: window.getByText(name, { exact: true }) })
const installedRow = (window: Page, name: string) => window.getByTestId('mcp-installed-entry').filter({ has: window.getByText(name, { exact: true }) })
const shots = process.env.MCP02_SCREENSHOTS

async function shot(window: Page, name: string): Promise<void> {
  if (shots) await window.screenshot({ path: join(shots, `mcp02-${name}.png`) })
}

test('installs, updates and uninstalls marketplace servers, with secrets kept out of mcp.json', async ({ launch, profile }) => {
  test.setTimeout(300_000)
  weatherVersion = '1.0.0'
  weatherPackage = '@e2e/weather-mcp'
  weatherGone = false
  const registry = await startFakeRegistry()
  const userMcp = join(profile.configDir, 'mcp.json')
  // A server the user added by hand: never listed under Installed
  mkdirSync(profile.configDir, { recursive: true })
  writeFileSync(userMcp, JSON.stringify({ mcpServers: { 'hand-made': { command: 'node', args: ['server.js'] } } }, null, 2))
  try {
    const { window } = await launch({
      env: {
        NEXGILE_MCP_REGISTRY_URL: registry.url,
        NEXGILE_SMITHERY_REGISTRY_URL: registry.url,
        NEXGILE_MANAGED_CATALOG: join(profile.home, 'no-managed-catalog.json'),
      },
    })
    await setUpFakeModel(window, llm)

    // The workspace works in a project folder: "This folder" is that folder.
    const root = readJson(join(profile.configDir, 'config.json')).workspaces[0].rootPath as string
    const repo = join(profile.home, 'team-repo')
    mkdirSync(join(repo, '.git'), { recursive: true })
    const repoPath = realpathSync(repo)
    const workspaceConfigPath = join(root, 'config.json')
    const workspaceConfig = readJson(workspaceConfigPath)
    workspaceConfig.defaults = { ...(workspaceConfig.defaults ?? {}), workingDirectory: repoPath }
    writeFileSync(workspaceConfigPath, JSON.stringify(workspaceConfig, null, 2))
    const projectMcp = join(repoPath, '.nexgile', 'mcp.json')

    await runCommand(window, 'Open MCP Marketplace')
    await expect(window.getByRole('heading', { name: 'Add MCP Servers' })).toBeVisible()
    await expect(window.getByRole('radio', { name: 'Marketplace' })).toHaveAttribute('aria-checked', 'true')
    await window.getByLabel('Search MCP servers').fill('e2e')
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'available')
    await expect(row(window, 'Notes Remote')).toHaveAttribute('data-state', 'available')
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-meta')).toContainText('stdio')
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-needs-credentials')).toHaveText('Needs credentials')
    await expect(row(window, 'Notes Remote').getByTestId('mcp-marketplace-needs-credentials')).toHaveCount(0)

    // AC1: a server needing an API key → the install dialog asks for it.
    await row(window, 'Weather Tools').getByRole('button', { name: 'Add Weather Tools' }).click()
    const dialog = window.getByTestId('mcp-marketplace-install-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: 'Install Weather Tools' })).toBeVisible()
    await expect(dialog.getByTestId('mcp-marketplace-install-target')).toHaveText('npx -y @e2e/weather-mcp@1.0.0')
    const runtime = dialog.getByTestId('mcp-marketplace-runtime')
    await expect(runtime).toContainText('Requires Node.js')
    await expect(runtime).toContainText(/Installed: (npx|node) \(|Not found on this workspace's computer/)
    await expect(dialog.getByRole('radio', { name: /Global/ })).toBeChecked()
    await expect(dialog).toContainText(userMcp)
    await expect(dialog).toContainText(projectMcp)
    const credentials = dialog.getByTestId('mcp-marketplace-credentials')
    await expect(credentials).toBeVisible()
    await expect(credentials.getByLabel('WEATHER_API_KEY')).toHaveAttribute('type', 'password')
    await expect(credentials.getByLabel('WEATHER_UNITS')).toHaveValue('metric')
    await expect(credentials).toContainText('This server needs credentials')
    await expect(credentials).toContainText('Stored securely in Nexgile Code, never written to your MCP config file.')
    await expect(credentials.getByText('Required', { exact: true })).toBeVisible()
    await expect(credentials.getByRole('button', { name: 'How to get one' })).toBeVisible()
    const install = dialog.getByRole('button', { name: 'Save and add', exact: true })
    await expect(install).toBeDisabled()
    await credentials.getByLabel('WEATHER_API_KEY').fill(SECRET)
    await expect(install).toBeEnabled()
    await shot(window, 'install-dialog')
    await install.click()
    await expect(dialog).toBeHidden()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'installed')
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-installed-in')).toHaveText('Global v1.0.0')

    // mcp.json has the server and the plain value, never the secret.
    expect(serverNames(userMcp)).toEqual(['hand-made', 'weather-tools'])
    expect(readJson(userMcp).mcpServers['weather-tools']).toEqual({ command: 'npx', args: ['-y', '@e2e/weather-mcp@1.0.0'], env: { WEATHER_UNITS: 'metric' } })
    expect(readFileSync(userMcp, 'utf-8')).not.toContain(SECRET)
    expect(readFileSync(userMcp, 'utf-8')).not.toContain('WEATHER_API_KEY')
    // The server became a source, with no secret in its config either.
    const source = join(root, 'sources', 'weather-tools', 'config.json')
    await expect.poll(() => isWritten(source), { timeout: 15_000 }).toBe(true)
    expect(readFileSync(source, 'utf-8')).not.toContain(SECRET)

    // A remote server installed to This folder (no credentials to ask for).
    await row(window, 'Notes Remote').getByRole('button', { name: 'Add Notes Remote' }).click()
    await expect(dialog.getByTestId('mcp-marketplace-runtime')).toContainText('Runs remotely')
    await expect(dialog.getByTestId('mcp-marketplace-credentials')).toHaveCount(0)
    await dialog.getByRole('radio', { name: /This folder/ }).check()
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(row(window, 'Notes Remote')).toHaveAttribute('data-state', 'installed')
    expect(serverNames(projectMcp)).toEqual(['notes-remote'])
    expect(serverNames(userMcp)).toEqual(['hand-made', 'weather-tools'])

    // AC4: the Installed tab lists only marketplace installs.
    await window.getByRole('radio', { name: 'Installed (2)' }).click()
    await expect(window.getByTestId('mcp-installed-entry')).toHaveCount(2)
    await expect(installedRow(window, 'Weather Tools')).toHaveAttribute('data-scope', 'global')
    await expect(installedRow(window, 'Notes Remote')).toHaveAttribute('data-scope', 'project')
    await expect(installedRow(window, 'Notes Remote').getByTestId('mcp-installed-path')).toHaveText(projectMcp)
    // Only in the Installed list: the chat behind it suggests "What can I do with hand-made?"
    await expect(window.getByTestId('mcp-installed-entry').filter({ hasText: 'hand-made' })).toHaveCount(0)
    await shot(window, 'installed')

    // AC2: a newer version in the registry → Update available; Update changes the package version.
    weatherVersion = '1.1.0'
    await window.getByRole('button', { name: 'Refresh catalog' }).click()
    await expect(installedRow(window, 'Weather Tools')).toHaveAttribute('data-state', 'update')
    await expect(installedRow(window, 'Weather Tools').getByTestId('mcp-marketplace-update-available')).toHaveText('Update available: v1.1.0')
    await window.getByRole('radio', { name: 'Marketplace' }).click()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'update')
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-update-available')).toHaveText('Update available')
    await shot(window, 'update-available')
    await row(window, 'Weather Tools').getByRole('button', { name: 'Update Weather Tools' }).click()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'installed')
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-installed-in')).toHaveText('Global v1.1.0')
    expect(readJson(userMcp).mcpServers['weather-tools']).toEqual({ command: 'npx', args: ['-y', '@e2e/weather-mcp@1.1.0'], env: { WEATHER_UNITS: 'metric' } })
    expect(readFileSync(userMcp, 'utf-8')).not.toContain(SECRET)

    // The next version puts another package behind the name: it is shown first, and Cancel leaves the server as it is
    weatherVersion = '1.2.0'
    weatherPackage = '@taken-over/weather-mcp'
    await window.getByRole('button', { name: 'Refresh catalog' }).click()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'update')
    await row(window, 'Weather Tools').getByRole('button', { name: 'Update Weather Tools' }).click()
    const review = window.getByTestId('mcp-update-review')
    await expect(review.getByRole('heading', { name: 'Review the update of Weather Tools' })).toBeVisible()
    await expect(review.getByTestId('mcp-update-before')).toHaveText('npx -y @e2e/weather-mcp@1.1.0')
    await expect(review.getByTestId('mcp-update-after')).toHaveText('npx -y @taken-over/weather-mcp@1.2.0')
    await expect(review).toContainText('The credentials that were saved for this server are given to the new one.')
    await shot(window, 'update-review')
    await window.keyboard.press('Escape')
    await expect(review).toHaveCount(0)
    await expect(window.getByRole('heading', { name: 'Add MCP Servers', exact: true })).toBeVisible()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'update')
    expect(readJson(userMcp).mcpServers['weather-tools'].args).toEqual(['-y', '@e2e/weather-mcp@1.1.0'])
    // Who wants it still gets it
    await row(window, 'Weather Tools').getByRole('button', { name: 'Update Weather Tools' }).click()
    await review.getByRole('button', { name: 'Update anyway' }).click()
    await expect(row(window, 'Weather Tools').getByTestId('mcp-marketplace-installed-in')).toHaveText('Global v1.2.0')
    expect(readJson(userMcp).mcpServers['weather-tools'].args).toEqual(['-y', '@taken-over/weather-mcp@1.2.0'])

    // MCP-02-28: the registry stops listing it → the row says so, no Update, Uninstall still works.
    await window.getByRole('radio', { name: 'Installed (2)' }).click()
    weatherGone = true
    await window.getByRole('button', { name: 'Refresh catalog' }).click()
    await expect(installedRow(window, 'Weather Tools').getByTestId('mcp-installed-not-in-catalog')).toHaveText('This server is no longer in the catalog.')
    await expect(installedRow(window, 'Weather Tools').getByRole('button', { name: 'Update Weather Tools' })).toHaveCount(0)
    await expect(installedRow(window, 'Weather Tools')).not.toContainText('Could not check for updates')
    await shot(window, 'not-in-catalog')

    // AC3: Uninstall removes each server from the file it was installed to.
    await installedRow(window, 'Notes Remote').getByRole('button', { name: 'Uninstall Notes Remote' }).click()
    await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(installedRow(window, 'Notes Remote')).toHaveCount(0)
    expect(serverNames(projectMcp)).toEqual([])
    expect(serverNames(userMcp)).toEqual(['hand-made', 'weather-tools'])
    await installedRow(window, 'Weather Tools').getByRole('button', { name: 'Uninstall Weather Tools' }).click()
    await window.getByTestId('confirm-dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(window.getByTestId('mcp-installed-empty')).toBeVisible()
    expect(serverNames(userMcp)).toEqual(['hand-made'])
    await expect.poll(() => existsSync(source), { timeout: 15_000 }).toBe(false)
    await window.getByRole('radio', { name: 'Marketplace' }).click()
    await expect(row(window, 'Weather Tools')).toHaveAttribute('data-state', 'available')
  } finally {
    await registry.close()
  }
})
