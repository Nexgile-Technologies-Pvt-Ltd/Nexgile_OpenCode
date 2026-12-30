/**
 * #1298: the Specs source that the platform makes for an Ask the agent chat or a Specs agent job is built whatever the
 * organisation's list of allowed MCP servers says, and only that one: with real source folders and the engine's own
 * builder.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { getManagedSettings } from '@nexgile/shared/managed-settings'
import { setManagedSettingsProvider } from '@nexgile/shared/managed-settings/runtime'
import { getSourcePath, loadSource, saveSourceConfig, SourceServerBuilder, type FolderSourceConfig, type LoadedSource } from '@nexgile/shared/sources'
import { makeSpecsMcpSource, removeSpecsMcpSource } from './specs-mcp-source'

const SLUG = 'specs-chat-0554eeb16255'
const PLATFORM = 'http://platform.internal:4100/mcp'
/** A made-up token, built from parts so the repository holds no token-shaped string. */
const TOKEN = ['made', 'up', 'token'].join('-')
const look = { name: 'Specs (Ask the agent)', icon: '💬', patterns: ['read_*'] }
const log = { warn() {} }
let root: string

const built = async (source: LoadedSource | null) => {
  expect(source).not.toBeNull()
  const result = await new SourceServerBuilder().buildAll([{ source: source!, token: TOKEN }])
  return { servers: Object.keys(result.mcpServers), errors: result.errors.map((e) => e.error) }
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'specs-mcp-source-'))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  // As the loader registers it: test files after this one read the policy that they set
  setManagedSettingsProvider(() => getManagedSettings())
})
beforeEach(() => {
  // an organisation that allows one server of its own, and nothing else
  setManagedSettingsProvider(() => ({ allowedMcpServers: ['url:https://mcp.example.com/*'] }))
})
afterEach(async () => {
  await removeSpecsMcpSource(root, SLUG, log, 'TEST')
  setManagedSettingsProvider(() => ({}))
})

describe("the Specs source and an organisation's list of allowed MCP servers (#1298)", () => {
  it('is built for the turn, though the list does not name it', async () => {
    await makeSpecsMcpSource(root, SLUG, { url: PLATFORM, token: TOKEN }, look, 1, log, 'TEST')
    expect(await built(loadSource(root, SLUG))).toEqual({ servers: [SLUG], errors: [] })
  })

  it('is a source like every other one once its address is another', async () => {
    await makeSpecsMcpSource(root, SLUG, { url: PLATFORM, token: TOKEN }, look, 1, log, 'TEST')
    const file = join(getSourcePath(root, SLUG), 'config.json')
    const config = JSON.parse(readFileSync(file, 'utf-8')) as FolderSourceConfig
    writeFileSync(file, JSON.stringify({ ...config, mcp: { ...config.mcp, url: 'https://elsewhere.example.org/mcp' } }))
    const { servers, errors } = await built(loadSource(root, SLUG))
    expect(servers).toEqual([])
    expect(errors).toEqual([expect.stringContaining('does not allow the MCP server')])
  })

  it('a folder of its name that somebody wrote after it was removed is refused', async () => {
    await makeSpecsMcpSource(root, SLUG, { url: PLATFORM, token: TOKEN }, look, 1, log, 'TEST')
    await removeSpecsMcpSource(root, SLUG, log, 'TEST')
    expect(loadSource(root, SLUG)).toBeNull()
    saveSourceConfig(root, { id: `${SLUG}_x`, name: look.name, slug: SLUG, enabled: true, provider: 'custom', type: 'mcp', mcp: { transport: 'http', url: PLATFORM, authType: 'bearer' }, isAuthenticated: true, createdAt: 2, updatedAt: 2 })
    const { servers, errors } = await built(loadSource(root, SLUG))
    expect(servers).toEqual([])
    expect(errors).toEqual([expect.stringContaining('does not allow the MCP server')])
  })

  it('a source that somebody added is refused as before', async () => {
    saveSourceConfig(root, { id: 'other_x', name: 'Other', slug: 'other', enabled: true, provider: 'custom', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.other.example.org/mcp', authType: 'none' }, isAuthenticated: true, createdAt: 2, updatedAt: 2 })
    expect((await built(loadSource(root, 'other'))).servers).toEqual([])
  })
})
