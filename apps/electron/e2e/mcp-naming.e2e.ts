/**
 * MCP-12 (#177): no MCP surface calls an MCP server a "source".
 *
 * A server kept in the workspace's own sources folder shows as a workspace server on
 * Settings → MCP Servers. Its own page and the Sources list's menu offer "Delete server",
 * and deleting it says "Deleted server". The MCP config variables section and the Sources
 * list's MCP filter speak of servers. An API source keeps "Delete Source".
 */
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { closeWithEscape, openCustomizeEntry } from './support/setup'

const SCREENSHOTS = process.env.MCP12_SCREENSHOTS

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

function workspaceRoot(configDir: string): string {
  return (JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces: Array<{ rootPath: string }> }).workspaces[0]!.rootPath
}

function addSource(root: string, slug: string, config: Record<string, unknown>): void {
  const dir = join(root, 'sources', slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ id: `${slug}_1`, slug, provider: 'fake', enabled: true, ...config }, null, 2))
}

async function openSource(window: Page, name: string): Promise<void> {
  await openCustomizeEntry(window, 'Sources')
  await window.getByText(name, { exact: true }).first().click()
  await expect(window.getByRole('heading', { name, level: 2 })).toBeVisible()
}

test('MCP-12: an MCP server is a server on every MCP surface; an API source stays a source', async ({ launch, profile }) => {
  const first = await launch()
  await setUpFakeModel(first.window, llm)
  await first.app.close()
  const root = workspaceRoot(profile.configDir)
  addSource(root, 'notes-server', {
    name: 'Notes server', type: 'mcp',
    mcp: { transport: 'stdio', command: 'nexgile-no-such-mcp-command', authType: 'none' },
  })
  addSource(root, 'weather-api', {
    name: 'Weather API', type: 'api',
    api: { baseUrl: 'https://example.com/', authType: 'none' },
  })

  const { window, pageErrors } = await launch()

  // Settings → MCP Servers: a server from the workspace's sources folder is a workspace server
  await openSettingsPage(window, 'MCP Servers')
  const row = window.getByTestId('mcp-server-row').filter({ hasText: 'Notes server' })
  await expect(row).toBeVisible({ timeout: 30_000 })
  await expect(row.getByTestId('mcp-server-origin')).toHaveText('workspace')

  // Settings → Permissions, Global tab (app-wide): the MCP config variables section speaks of servers
  await window.getByRole('dialog').getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Permissions', exact: true }).click()
  await window.getByRole('tab', { name: 'Global permissions', exact: true }).click()
  await expect(window.getByText(/^Choose which environment variables MCP servers may use in their configuration/)).toBeVisible()
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, 'mcp12-env-vars.png') })
  await closeSettings(window)

  // The API source keeps "Delete Source"
  await openSource(window, 'Weather API')
  await window.getByRole('button', { name: 'More', exact: true }).last().click()
  await expect(window.getByRole('menuitem', { name: 'Delete Source' })).toBeVisible()
  // One Escape left this menu open on GitHub's macOS runner (runs 48772606866 and 48791788024): the open menu hides
  // the sidebar from the accessibility tree, so the next step never found the Toolkit button.
  await closeWithEscape(window, window.getByRole('menu'))

  // The MCP server's page: its menu says "Delete server", and deleting it says so
  await openSource(window, 'Notes server')
  await window.getByRole('button', { name: 'More', exact: true }).last().click()
  await expect(window.getByRole('menuitem', { name: 'Delete server' })).toBeVisible()
  await expect(window.getByRole('menuitem', { name: 'Delete Source' })).toHaveCount(0)
  if (SCREENSHOTS) await window.screenshot({ path: join(SCREENSHOTS, 'mcp12-delete-server.png') })
  await window.getByRole('menuitem', { name: 'Delete server' }).click()
  const sure = window.getByRole('dialog', { name: 'Delete Notes server?' })
  await sure.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(window.getByText('Deleted server: Notes server')).toBeVisible()

  expect(pageErrors).toEqual([])
})
