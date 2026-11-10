/**
 * The MCP Servers page (MCP-04): the Enable MCP Servers switch, the `"disabled"` flag the row
 * switch writes, and the cached tool list behind "Tools cached; starts on first use".
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR } from '../../config/paths.ts'
import { setMcpServersEnabled } from '../../config/storage.ts'
import { CONFIG_FILE } from '../../config/storage/config-file.ts'
import { isSourceUsable } from '../../sources/storage.ts'
import type { LoadedSource } from '../../sources/types.ts'
import { isMcpServersEnabled, resetMcpServersEnabledCache } from '../servers-enabled.ts'
import { setServerDisabledInMcpConfig, parseMcpConfig, syncMcpJsonSources, updateServerEntryInMcpConfig } from '../index.ts'
import { loadSourceConfig } from '../../sources/storage.ts'
import { readMcpServerSettings } from '../server-settings.ts'
import { countEnabledMcpTools, isOverMcpToolsThreshold, MAX_MCP_TOOLS_THRESHOLD, type McpServerRow } from '../servers.ts'
import { clearMcpServerCache, getMcpServerCachePath, readMcpServerCache, writeMcpServerCache } from '../server-cache.ts'

let root: string
let savedConfig: string | null = null

beforeAll(() => {
  savedConfig = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null
})

afterAll(() => {
  if (savedConfig === null) rmSync(CONFIG_FILE, { force: true })
  else writeFileSync(CONFIG_FILE, savedConfig)
  resetMcpServersEnabledCache()
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-servers-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }))
  resetMcpServersEnabledCache()
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function source(type: 'mcp' | 'api', extra: Record<string, unknown> = {}): LoadedSource {
  return {
    config: { id: `${type}-1`, name: type, slug: type, enabled: true, provider: 'test', type, ...(type === 'mcp' ? { mcp: { transport: 'stdio', command: 'node', authType: 'none' } } : { api: { baseUrl: 'https://x.test', authType: 'none' } }), ...extra },
    guide: null,
    folderPath: join(root, type),
    workspaceRootPath: root,
    workspaceId: 'ws',
  } as unknown as LoadedSource
}

describe('Enable MCP Servers', () => {
  it('is on by default and follows config.json mcpEnabled', () => {
    const dir = join(root, 'cfg')
    mkdirSync(dir)
    expect(isMcpServersEnabled(dir)).toBe(true)
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ mcpEnabled: false }))
    expect(isMcpServersEnabled(dir)).toBe(false)
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ mcpEnabled: true, other: 1 }))
    resetMcpServersEnabledCache()
    expect(isMcpServersEnabled(dir)).toBe(true)
    writeFileSync(join(dir, 'config.json'), '{ broken')
    resetMcpServersEnabledCache()
    expect(isMcpServersEnabled(dir)).toBe(true)
  })

  it('off makes every MCP source unusable and leaves API sources alone', () => {
    setMcpServersEnabled(false)
    expect(JSON.parse(readFileSync(join(CONFIG_DIR, 'config.json'), 'utf-8')).mcpEnabled).toBe(false)
    expect(isMcpServersEnabled()).toBe(false)
    expect(isSourceUsable(source('mcp'))).toBe(false)
    expect(isSourceUsable(source('api'))).toBe(true)
    setMcpServersEnabled(true)
    expect(isMcpServersEnabled()).toBe(true)
    expect(isSourceUsable(source('mcp'))).toBe(true)
  })
})

describe('setServerDisabledInMcpConfig', () => {
  it('sets and clears "disabled" on one server and keeps the rest of the file', () => {
    const path = join(root, 'mcp.json')
    writeFileSync(path, JSON.stringify({ mcpServers: { fetch: { command: 'uvx', args: ['mcp-server-fetch'] }, docs: { url: 'https://docs.test/mcp' } }, extra: true }, null, 2))
    setServerDisabledInMcpConfig(path, 'fetch', true)
    let file = JSON.parse(readFileSync(path, 'utf-8'))
    expect(file.mcpServers.fetch).toEqual({ command: 'uvx', args: ['mcp-server-fetch'], disabled: true })
    expect(file.mcpServers.docs).toEqual({ url: 'https://docs.test/mcp' })
    expect(file.extra).toBe(true)
    expect(parseMcpConfig(readFileSync(path, 'utf-8')).servers.find(s => s.name === 'fetch')!.disabled).toBe(true)

    setServerDisabledInMcpConfig(path, 'fetch', false)
    file = JSON.parse(readFileSync(path, 'utf-8'))
    expect(file.mcpServers.fetch).toEqual({ command: 'uvx', args: ['mcp-server-fetch'] })
  })

  it('changes nothing for a server or file that is not there', () => {
    const path = join(root, 'mcp.json')
    expect(setServerDisabledInMcpConfig(path, 'missing', true)).toBe(false)
    writeFileSync(path, JSON.stringify({ mcpServers: {} }))
    expect(setServerDisabledInMcpConfig(path, 'missing', true)).toBe(false)
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({ mcpServers: {} })
  })
})

describe('MCP server tool cache', () => {
  it('keeps the last tool list next to the source and merges counts into it', () => {
    const workspace = join(root, 'ws')
    expect(writeMcpServerCache(workspace, 'docs', { tools: [{ name: 'a' }] })).toBeNull()
    mkdirSync(join(workspace, 'sources', 'docs'), { recursive: true })

    writeMcpServerCache(workspace, 'docs', { tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object' } }], cachedAt: 5 })
    writeMcpServerCache(workspace, 'docs', { promptCount: 2, resourceCount: 3, cachedAt: 6 })
    expect(readMcpServerCache(workspace, 'docs')).toEqual({
      tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object' } }],
      promptCount: 2,
      resourceCount: 3,
      cachedAt: 6,
    })

    writeFileSync(getMcpServerCachePath(workspace, 'docs'), '{ broken')
    expect(readMcpServerCache(workspace, 'docs')).toBeNull()
    clearMcpServerCache(workspace, 'docs')
    expect(existsSync(getMcpServerCachePath(workspace, 'docs'))).toBe(false)
  })
})

describe('disabledTools and timeout in mcp.json (MCP-05)', () => {
  it('reads them, rejects a bad timeout and carries them into the source', () => {
    const parsed = parseMcpConfig(JSON.stringify({ mcpServers: {
      db: { command: 'node', disabledTools: ['drop'], timeout: 15 },
      bad: { command: 'node', timeout: 0 },
      worse: { command: 'node', disabledTools: 'drop' },
    } }))
    expect(parsed.servers).toEqual([{ name: 'db', entry: { type: 'stdio', command: 'node' }, disabled: false, disabledTools: ['drop'], timeout: 15 }])
    expect(parsed.errors).toHaveLength(2)

    const workspace = join(root, 'ws')
    mkdirSync(workspace, { recursive: true })
    const file = join(workspace, 'mcp.json')
    writeFileSync(file, JSON.stringify({ mcpServers: { db: { command: 'node', disabledTools: ['drop'], timeout: 15 } } }))
    syncMcpJsonSources(workspace, { userConfigPath: join(root, 'none.json') })
    expect(loadSourceConfig(workspace, 'db')!.mcpSettings).toEqual({ disabledTools: ['drop'], timeoutSeconds: 15 })
    expect(readMcpServerSettings(workspace, 'db')).toEqual({ disabledTools: ['drop'], timeoutSeconds: 15 })

    // Removing them from the file clears them
    expect(updateServerEntryInMcpConfig(file, 'db', { disabledTools: undefined, timeout: undefined })).toBe(true)
    expect(JSON.parse(readFileSync(file, 'utf-8')).mcpServers.db).toEqual({ command: 'node' })
    syncMcpJsonSources(workspace, { userConfigPath: join(root, 'none.json') })
    expect(loadSourceConfig(workspace, 'db')!.mcpSettings).toBeUndefined()
    expect(updateServerEntryInMcpConfig(file, 'missing', { timeout: 30 })).toBe(false)
  })
})

describe('Too many tools enabled (MCP-04)', () => {
  const row = (extra: Partial<McpServerRow>): McpServerRow => ({
    slug: 's', name: 's', origin: 'workspace', readOnly: false, deletable: true, enabled: true, status: 'connected',
    transport: 'stdio', toolCount: 0, enabledToolCount: 0, promptCount: 0, sessionCount: 0, ...extra,
  })

  it('counts the prompt-enabled tools of switched-on servers that run or start on first use', () => {
    const count = countEnabledMcpTools([
      row({ slug: 'a', toolCount: 40, enabledToolCount: 38 }),
      row({ slug: 'b', status: 'cached', toolCount: 30, enabledToolCount: 30 }),
      row({ slug: 'c', enabled: false, status: 'disabled', toolCount: 50, enabledToolCount: 50 }),
      row({ slug: 'd', status: 'disconnected', toolCount: 20, enabledToolCount: 20 }),
      row({ slug: 'e', status: 'not-started' }),
    ])
    expect(count).toEqual({ enabledToolCount: 68, enabledServerCount: 2 })
  })

  it('warns over the threshold, unless scripting or tool search Always keeps the tools out of requests', () => {
    const over = { enabledToolCount: MAX_MCP_TOOLS_THRESHOLD + 1, enabledServerCount: 1 }
    const at = { enabledToolCount: MAX_MCP_TOOLS_THRESHOLD, enabledServerCount: 1 }
    expect(MAX_MCP_TOOLS_THRESHOLD).toBe(60)
    expect(isOverMcpToolsThreshold(over, { toolScripting: false, toolSearch: 'auto' })).toBe(true)
    expect(isOverMcpToolsThreshold(over, { toolScripting: false, toolSearch: 'off' })).toBe(true)
    expect(isOverMcpToolsThreshold(at, { toolScripting: false, toolSearch: 'auto' })).toBe(false)
    expect(isOverMcpToolsThreshold(over, { toolScripting: true, toolSearch: 'auto' })).toBe(false)
    expect(isOverMcpToolsThreshold(over, { toolScripting: false, toolSearch: 'on' })).toBe(false)
  })
})
