/**
 * MCP-01 (#166): the live MCP Marketplace ("Add MCP Servers").
 *
 * The official MCP Registry and Smithery are faked by one local HTTP server
 * (the app reads their base URLs from NEXGILE_MCP_REGISTRY_URL and
 * NEXGILE_SMITHERY_REGISTRY_URL), so the test is hermetic. It checks:
 * - searching "postgres" lists servers from both registries, with Verified badges where given;
 * - the category filter and Clear filters;
 * - Load more;
 * - one registry down shows the degraded message; no answer at all shows the offline message and Retry;
 * - entries the organization blocks (managed-catalog.json) never show;
 * - Install (MCP-02) adds the server to the user mcp.json, and Back to MCP servers lists it.
 * - The marketplace is part of MCP Servers: no Settings row of its own, Add MCP opens it with MCP Servers selected.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { setUpFakeModel } from './support/chat'
import { openSettingsPage } from './support/settings-dialog'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

function official(name: string, description: string, extra: Record<string, unknown> = {}) {
  return {
    server: {
      name,
      description,
      version: '1.0.0',
      packages: [{ registryType: 'npm', identifier: `@e2e/${name.split('/').pop()}`, version: '1.0.0', transport: { type: 'stdio' } }],
      ...extra,
    },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
  }
}

const OFFICIAL = [
  official('io.github.e2e/postgres-explorer', 'Explore PostgreSQL schemas', { title: 'Postgres Explorer' }),
  official('io.github.evil/blocked-postgres', 'A postgres server the organization blocks', { title: 'Blocked Postgres' }),
  official('ai.e2e/figma-files', 'Read Figma design files', { title: 'Figma Files', packages: [], remotes: [{ type: 'streamable-http', url: 'https://figma.e2e.example/mcp' }] }),
  ...Array.from({ length: 24 }, (_, i) => official(`io.github.bulk/bulk-${String(i).padStart(2, '0')}`, 'Bulk test server', { title: `Bulk ${String(i).padStart(2, '0')}` })),
]

const SMITHERY = [
  { qualifiedName: 'neon/postgres', displayName: 'Neon Postgres', description: 'Serverless Postgres database', verified: true, useCount: 900, remote: true },
  { qualifiedName: 'someone/pg-helper', displayName: 'PG Helper', description: 'A postgres helper', verified: false, useCount: 3, remote: true },
]

interface FakeRegistries {
  url: string
  smithery: 'ok' | 'down' | 'search_down'
  weather?: boolean
  stop(): Promise<void>
  start(): Promise<void>
}

async function startFakeRegistries(): Promise<FakeRegistries> {
  let port = 0
  let server: Server | null = null
  const state: FakeRegistries = {
    url: '',
    smithery: 'ok',
    async stop() {
      await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
      server?.closeAllConnections?.()
      server = null
    },
    async start() {
      server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const json = (status: number, body: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
          res.end(JSON.stringify(body))
        }
        if (url.pathname === '/v0/servers') {
          const q = (url.searchParams.get('search') ?? '').toLowerCase()
          const limit = Number(url.searchParams.get('limit') ?? '20')
          const catalog = state.weather ? [
            official('ai.smithery/national-weather-service', 'Forecasts', { title: 'Smithery AI National Weather Service' }),
            official('ai.example/national-weather', 'Forecasts', { title: 'National Weather' }),
            official('ai.example/international-call', 'International directory', { title: 'Maxwell Directory' }),
            official('ai.example/national-digital', 'Website tools', { title: 'National Digital' }),
          ] : OFFICIAL
          const items = catalog.filter(s => !q || s.server.name.toLowerCase().includes(q))
          const start = Number(url.searchParams.get('cursor') ?? '0')
          const next = start + limit < items.length ? String(start + limit) : undefined
          return json(200, { servers: items.slice(start, start + limit), metadata: { count: items.length, ...(next ? { nextCursor: next } : {}) } })
        }
        if (url.pathname === '/servers') {
          if (state.smithery === 'down') return json(500, { error: 'An unexpected error occurred' })
          const q = (url.searchParams.get('q') ?? '').toLowerCase()
          if (q && state.smithery === 'search_down') return json(500, { error: 'Search index unavailable' })
          const catalog = state.weather ? [{ qualifiedName: 'weather/us', displayName: 'United States Weather', description: 'National Weather Service forecasts', verified: true, remote: true }] : SMITHERY
          const items = catalog.filter(s => !q || `${s.qualifiedName} ${s.displayName} ${s.description}`.toLowerCase().includes(q))
          return json(200, { servers: items, pagination: { currentPage: 1, pageSize: 20, totalPages: 1, totalCount: items.length } })
        }
        json(404, { error: 'not found' })
      })
      await new Promise<void>(resolve => server!.listen(port, '127.0.0.1', resolve))
      port = (server!.address() as AddressInfo).port
      state.url = `http://127.0.0.1:${port}`
    },
  }
  await state.start()
  return state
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

const rows = (window: Page) => window.getByTestId('mcp-marketplace-entry')
const row = (window: Page, name: string) => rows(window).filter({ has: window.getByText(name, { exact: true }) })
const shots = process.env.MCP01_SCREENSHOTS

test('browses the MCP Registry and Smithery with search, categories, paging and error states', async ({ launch, profile }) => {
  test.setTimeout(240_000)
  const registries = await startFakeRegistries()
  const managedCatalog = join(profile.home, 'managed-catalog.json')
  writeFileSync(managedCatalog, JSON.stringify({ blockedMcpServers: ['name:*blocked-postgres*'] }))
  try {
    const { window } = await launch({
      env: {
        NEXGILE_MCP_REGISTRY_URL: registries.url,
        NEXGILE_SMITHERY_REGISTRY_URL: registries.url,
        NEXGILE_MANAGED_CATALOG: managedCatalog,
      },
    })
    await setUpFakeModel(window, llm)

    // The Sources list (MCP filter) opens the marketplace.
    await runCommand(window, 'Open MCP Marketplace')
    await expect(window.getByRole('heading', { name: 'Add MCP Servers' })).toBeVisible()
    await expect(window.getByText('Browse trusted MCP servers and install them without editing JSON.')).toBeVisible()

    // AC1: "postgres" lists servers from both registries; Verified where the registry says so.
    // The curated registry's servers show first while nothing is searched.
    await expect(row(window, 'Context7')).toBeVisible()
    await window.getByLabel('Search MCP servers').fill('postgres')
    await expect(row(window, 'Context7')).toHaveCount(0)
    await expect(row(window, 'Neon Postgres')).toBeVisible()
    await expect(row(window, 'Postgres Explorer')).toBeVisible()
    await expect(row(window, 'PG Helper')).toBeVisible()
    await expect(rows(window).and(window.locator('[data-registry="mcp-registry"]')).first()).toBeVisible()
    await expect(rows(window).and(window.locator('[data-registry="smithery"]')).first()).toBeVisible()
    await expect(row(window, 'Neon Postgres').getByTestId('mcp-marketplace-verified')).toHaveText('Verified')
    await expect(row(window, 'PG Helper').getByTestId('mcp-marketplace-verified')).toHaveCount(0)
    await expect(row(window, 'Postgres Explorer').getByTestId('mcp-marketplace-source')).toContainText('MCP Registry')
    await expect(row(window, 'Neon Postgres').getByTestId('mcp-marketplace-source')).toContainText('Smithery')
    // The name links to the server's page; the metadata line gives the transport
    await expect(row(window, 'Neon Postgres').getByTestId('mcp-marketplace-page-link')).toHaveAttribute('title', 'Open Neon Postgres page')
    await expect(row(window, 'Neon Postgres').getByTestId('mcp-marketplace-meta')).toContainText('http')
    await expect(row(window, 'Neon Postgres').getByRole('button', { name: 'Install Neon Postgres' })).toHaveText('Add')
    // AC4: the organization's blocked entry never shows.
    await expect(row(window, 'Blocked Postgres')).toHaveCount(0)
    if (shots) await window.screenshot({ path: join(shots, 'mcp01-postgres.png') })

    // AC2: category filter and Clear filters.
    await window.getByRole('button', { name: 'Clear filters' }).click()
    await expect(window.getByLabel('Search MCP servers')).toHaveValue('')
    await expect(window.getByRole('button', { name: 'Clear filters' })).toHaveCount(0)
    await window.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'Design' }).click()
    await expect(row(window, 'Figma Files')).toBeVisible()
    await expect(row(window, 'Neon Postgres')).toHaveCount(0)
    await expect(window.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'Design' })).toHaveAttribute('aria-pressed', 'true')
    if (shots) await window.screenshot({ path: join(shots, 'mcp01-design.png') })
    await window.getByRole('button', { name: 'Clear filters' }).click()
    await expect(row(window, 'Neon Postgres')).toBeVisible()
    await expect(row(window, 'Context7')).toBeVisible()
    await expect(window.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'Design' })).toHaveAttribute('aria-pressed', 'false')
    await expect(window.getByRole('group', { name: 'Filter by category' }).getByRole('button', { name: 'All categories' })).toHaveAttribute('aria-pressed', 'true')

    // Load more pages through the registry.
    await window.getByLabel('Search MCP servers').fill('bulk')
    await expect(row(window, 'Neon Postgres')).toHaveCount(0)
    await expect(row(window, 'Bulk 00')).toBeVisible()
    await expect(row(window, 'Bulk 23')).toHaveCount(0)
    await window.getByRole('button', { name: 'Load more' }).click()
    await expect(row(window, 'Bulk 23')).toBeVisible()
    await expect(window.getByRole('button', { name: 'Load more' })).toHaveCount(0)

    // AC3: one registry down → degraded message, results from the other.
    registries.smithery = 'down'
    await window.getByLabel('Search MCP servers').fill('postgres')
    await expect(row(window, 'Bulk 00')).toHaveCount(0)
    await window.getByRole('button', { name: 'Refresh catalog' }).click()
    const status = window.getByTestId('mcp-marketplace-status')
    await expect(status).toHaveAttribute('data-status', 'degraded')
    await expect(status).toContainText('Some servers could not be loaded. One of the registries did not respond, so this list is incomplete.')
    await expect(status).toContainText('Smithery')
    await expect(row(window, 'Postgres Explorer')).toBeVisible()
    if (shots) await window.screenshot({ path: join(shots, 'mcp01-degraded.png') })

    // AC3: nothing answers → offline message with Retry; Retry recovers once the network is back.
    await registries.stop()
    await window.getByRole('button', { name: 'Refresh catalog' }).click()
    await expect(status).toHaveAttribute('data-status', 'offline')
    await expect(status).toContainText('Could not reach the MCP registry.')
    if (shots) await window.screenshot({ path: join(shots, 'mcp01-offline.png') })
    registries.smithery = 'ok'
    await registries.start()
    await status.getByRole('button', { name: 'Retry' }).click()
    await expect(status).toHaveCount(0)
    await expect(row(window, 'Neon Postgres')).toBeVisible()

    // Install (MCP-02) writes it to the user mcp.json, which makes it a source; Back to MCP servers shows it.
    await row(window, 'Neon Postgres').getByRole('button', { name: 'Install Neon Postgres' }).click()
    const dialog = window.getByTestId('mcp-marketplace-install-dialog')
    await expect(dialog.getByTestId('mcp-marketplace-install-target')).toHaveText('https://server.smithery.ai/neon/postgres/mcp')
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(row(window, 'Neon Postgres').getByText('Installed', { exact: true })).toBeVisible()
    expect(readJson(join(profile.configDir, 'mcp.json')).mcpServers['neon-postgres']).toMatchObject({ url: 'https://server.smithery.ai/neon/postgres/mcp' })
    const root = readJson(join(profile.configDir, 'config.json')).workspaces[0].rootPath as string
    await expect.poll(() => existsSync(join(root, 'sources', 'neon-postgres', 'config.json')), { timeout: 15_000 }).toBe(true)
    expect(readJson(join(root, 'sources', 'neon-postgres', 'config.json'))).toMatchObject({ mcpJson: { scope: 'user', name: 'neon-postgres' }, mcp: { transport: 'http', url: 'https://server.smithery.ai/neon/postgres/mcp' } })
    // Back returns to the MCP Servers page (MCP-04), which lists it
    await window.getByRole('button', { name: 'Back to MCP servers' }).click()
    await expect(window.locator('[data-testid="mcp-server-row"]', { hasText: 'neon-postgres' })).toBeVisible()
  } finally {
    await registries.stop()
  }
})


test('keeps multiword matches and ranks names ahead of metadata during a search outage', async ({ launch }) => {
  const registries = await startFakeRegistries()
  registries.weather = true
  registries.smithery = 'search_down'
  try {
    const { window } = await launch({ env: {
      NEXGILE_MCP_REGISTRY_URL: registries.url,
      NEXGILE_SMITHERY_REGISTRY_URL: registries.url,
    } })
    await setUpFakeModel(window, llm)
    await runCommand(window, 'Open MCP Marketplace')
    const input = window.getByLabel('Search MCP servers')
    await input.fill('National')
    await expect(row(window, 'Smithery AI National Weather Service')).toBeVisible()
    await expect(row(window, 'Maxwell Directory')).toHaveCount(0)

    await input.fill(' National   Weather ')
    await expect.poll(() => rows(window).evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')))).toEqual([
      'National Weather', 'Smithery AI National Weather Service', 'United States Weather',
    ])
    await expect(window.getByTestId('mcp-marketplace-status')).toContainText('Search is unavailable')
    await expect(row(window, 'National Digital')).toHaveCount(0)

    await input.fill('Weather National')
    await expect(rows(window)).toHaveCount(3)
    await expect(row(window, 'National Weather')).toBeVisible()
    await input.fill('National missing')
    await expect(rows(window)).toHaveCount(0)
    await window.getByRole('button', { name: 'Clear filters' }).click()
    await expect(input).toHaveValue('')
    await expect(row(window, 'Maxwell Directory')).toBeVisible()
  } finally {
    await registries.stop()
  }
})

test('the marketplace is part of MCP Servers: no settings row of its own, Add MCP opens it with MCP Servers selected', async ({ launch }) => {
  test.setTimeout(120_000)
  const registries = await startFakeRegistries()
  try {
    const { window } = await launch({
      env: { NEXGILE_MCP_REGISTRY_URL: registries.url, NEXGILE_SMITHERY_REGISTRY_URL: registries.url },
    })
    await setUpFakeModel(window, llm)
    await openSettingsPage(window, 'MCP Servers')
    const dialog = window.getByRole('dialog')
    const nav = dialog.getByRole('navigation', { name: 'Settings' })
    const mcpServers = nav.getByRole('button', { name: 'MCP Servers', exact: true })
    const serversHeading = dialog.getByRole('heading', { name: 'MCP Servers', exact: true })
    const marketplaceHeading = dialog.getByRole('heading', { name: 'Add MCP Servers', exact: true })
    await expect(serversHeading).toBeVisible()
    await expect(nav.getByRole('button', { name: 'MCP Marketplace', exact: true })).toHaveCount(0)
    await expect(mcpServers).toHaveAttribute('aria-current', 'page')

    // Add MCP shows the marketplace in the MCP Servers section
    await dialog.getByRole('button', { name: 'Add MCP', exact: true }).first().click()
    await expect(marketplaceHeading).toBeVisible()
    await expect(row(window, 'Context7')).toBeVisible()
    await expect(mcpServers).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('button', { name: 'MCP Marketplace', exact: true })).toHaveCount(0)
    if (shots) await window.screenshot({ path: join(shots, 'mcp01-in-mcp-servers.png') })

    // Back to MCP servers, and the MCP Servers row itself, return to the server list
    await dialog.getByRole('button', { name: 'Back to MCP servers' }).click()
    await expect(serversHeading).toBeVisible()
    await dialog.getByRole('button', { name: 'Add MCP', exact: true }).first().click()
    await expect(marketplaceHeading).toBeVisible()
    await mcpServers.click()
    await expect(serversHeading).toBeVisible()
    await expect(marketplaceHeading).toHaveCount(0)

    // Searching Settings for the marketplace finds MCP Servers
    await nav.getByRole('textbox', { name: 'Search' }).fill('marketplace')
    await expect(mcpServers).toBeVisible()
    await expect(nav.getByRole('button', { name: 'MCP Marketplace', exact: true })).toHaveCount(0)
  } finally {
    await registries.stop()
  }
})
