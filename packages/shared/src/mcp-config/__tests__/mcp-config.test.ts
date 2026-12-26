import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSourceConfig, loadSourceGuide } from '../../sources/storage.ts'
import {
  addServerToMcpConfig,
  buildMcpInstallLink,
  ensureMcpConfigFile,
  getWorkspaceMcpConfigPath,
  MCP_CONFIG_TEMPLATE,
  parseInstallLinkConfig,
  parseMcpConfig,
  syncMcpJsonSources,
} from '../index.ts'

let root: string
let workspace: string
let userFile: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcp-config-'))
  workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  userFile = join(root, 'config', 'mcp.json')
  mkdirSync(join(root, 'config'), { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const writeJson = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2))
const sync = () => syncMcpJsonSources(workspace, { userConfigPath: userFile })
const source = (slug: string) => loadSourceConfig(workspace, slug)

describe('parseMcpConfig (KR-110)', () => {
  it('reads local and remote servers in the Kiro / Claude Code format, with comments', () => {
    const parsed = parseMcpConfig(`{
      // local
      "mcpServers": {
        "fetch": { "command": "uvx", "args": ["mcp-server-fetch"], "env": { "LOG": "1" }, "disabled": true },
        "docs": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer x" } },
        "events": { "type": "sse", "url": "https://example.com/sse" },
        "stream": { "type": "streamable-http", "url": "https://example.com/stream" }
      }
    }`)
    expect(parsed.valid).toBe(true)
    expect(parsed.errors).toEqual([])
    expect(parsed.servers).toEqual([
      { name: 'fetch', entry: { type: 'stdio', command: 'uvx', args: ['mcp-server-fetch'], env: { LOG: '1' } }, disabled: true },
      { name: 'docs', entry: { type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer x' } }, disabled: false },
      { name: 'events', entry: { type: 'sse', url: 'https://example.com/sse' }, disabled: false },
      { name: 'stream', entry: { type: 'http', url: 'https://example.com/stream' }, disabled: false },
    ])
  })

  it('skips bad entries with a reason and rejects files that are not mcp.json', () => {
    const parsed = parseMcpConfig(JSON.stringify({ mcpServers: {
      ok: { command: 'node' },
      none: {},
      both: { command: 'x', url: 'https://x' },
      ftp: { url: 'ftp://x' },
      args: { command: 'x', args: 'no' },
      kind: { type: 'pipe', command: 'x' },
    } }))
    expect(parsed.valid).toBe(true)
    expect(parsed.servers.map(s => s.name)).toEqual(['ok'])
    expect(parsed.errors).toHaveLength(5)
    expect(parseMcpConfig('{ nope').valid).toBe(false)
    expect(parseMcpConfig('[]').valid).toBe(false)
    expect(parseMcpConfig('{"mcpServers": []}').valid).toBe(false)
    expect(parseMcpConfig('').valid).toBe(true)
  })
})

describe('syncMcpJsonSources', () => {
  it('turns user and workspace servers into sources; workspace entries win', () => {
    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx', args: ['mcp-server-fetch'] }, docs: { url: 'https://user.example/mcp' } } })
    writeJson(getWorkspaceMcpConfigPath(workspace), { mcpServers: { docs: { url: 'https://workspace.example/mcp' } } })

    const first = sync()
    expect(first.created.sort()).toEqual(['docs', 'fetch'])
    expect(source('fetch')).toMatchObject({ name: 'fetch', type: 'mcp', enabled: true, provider: 'mcp.json', tagline: 'User mcp.json', mcpJson: { scope: 'user', name: 'fetch' }, mcp: { transport: 'stdio', command: 'uvx', args: ['mcp-server-fetch'] } })
    expect(source('docs')).toMatchObject({ tagline: 'Workspace mcp.json', mcpJson: { scope: 'workspace', name: 'docs' }, mcp: { transport: 'http', url: 'https://workspace.example/mcp' } })

    // Nothing changed: nothing written
    expect(sync().changed).toBe(false)
  })

  it('names the file to edit in the guide of a source, with its real path', () => {
    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx' } } })
    writeJson(getWorkspaceMcpConfigPath(workspace), { mcpServers: { '库存 😀': { command: 'node' } } })
    const { created } = sync()
    const guideOf = (name: string) => loadSourceGuide(workspace, created.find(slug => source(slug)?.name === name)!)?.raw ?? ''
    expect(guideOf('fetch')).toContain(`\`${userFile}\``)
    expect(guideOf('库存 😀')).toContain(`\`${getWorkspaceMcpConfigPath(workspace)}\``)
  })

  it('follows edits, "disabled", and removals; keeps the user\'s on/off choice otherwise', () => {
    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx', args: ['a'] } } })
    sync()

    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx', args: ['b'] } } })
    expect(sync().updated).toEqual(['fetch'])
    expect(source('fetch')!.mcp!.args).toEqual(['b'])

    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx', args: ['b'], disabled: true } } })
    sync()
    expect(source('fetch')!.enabled).toBe(false)
    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx', args: ['b'] } } })
    sync()
    expect(source('fetch')!.enabled).toBe(true)

    // Switched off in Sources: stays off while the entry is unchanged
    const { saveSourceConfig } = require('../../sources/storage.ts')
    saveSourceConfig(workspace, { ...source('fetch')!, enabled: false })
    expect(sync().changed).toBe(false)
    expect(source('fetch')!.enabled).toBe(false)

    writeJson(userFile, { mcpServers: {} })
    expect(sync().removed).toEqual(['fetch'])
    expect(source('fetch')).toBeNull()
  })

  it('keeps sources while their file does not parse, and never touches other sources', () => {
    writeJson(userFile, { mcpServers: { fetch: { command: 'uvx' } } })
    const { saveSourceConfig } = require('../../sources/storage.ts')
    saveSourceConfig(workspace, { id: 'mine_1', name: 'Mine', slug: 'mine', enabled: true, provider: 'custom', type: 'mcp', mcp: { transport: 'stdio', command: 'node' } })
    sync()
    writeFileSync(userFile, '{ broken')
    const result = sync()
    expect(result.removed).toEqual([])
    expect(result.errors[0]).toContain('Not valid JSON')
    expect(source('fetch')).not.toBeNull()
    rmSync(userFile)
    expect(sync().removed).toEqual(['fetch'])
    expect(source('mine')).not.toBeNull()
  })

  it('gives a server whose name is taken by another source its own slug', () => {
    const { saveSourceConfig } = require('../../sources/storage.ts')
    saveSourceConfig(workspace, { id: 'gh_1', name: 'GitHub', slug: 'github', enabled: true, provider: 'custom', type: 'mcp', mcp: { transport: 'http', url: 'https://a', authType: 'none' } })
    writeJson(getWorkspaceMcpConfigPath(workspace), { mcpServers: { github: { url: 'https://b' } } })
    expect(sync().created).toEqual(['github-2'])
    expect(source('github')!.mcp!.url).toBe('https://a')
  })
})

describe('install links (KR-116)', () => {
  const entry = { type: 'stdio' as const, command: 'npx', args: ['-y', '@acme/mcp@1.2.3'], env: { TOKEN: 'abc' } }

  it('round-trips a link built for a server', () => {
    const link = new URL(buildMcpInstallLink('acme tools', entry))
    expect(link.protocol).toBe('nexgilecode:')
    expect(link.hostname).toBe('mcp')
    expect(link.pathname).toBe('/install')
    const parsed = parseInstallLinkConfig(link.searchParams.get('name') ?? undefined, link.searchParams.get('config') ?? undefined)
    expect(parsed).toEqual({ ok: true, server: { name: 'acme tools', entry, disabled: false } })
  })

  it('accepts URL-encoded JSON, base64 JSON and a one-server mcp.json', () => {
    expect(parseInstallLinkConfig('docs', '{"url":"https://example.com/mcp"}')).toMatchObject({ ok: true, server: { name: 'docs', entry: { url: 'https://example.com/mcp' } } })
    const base64 = Buffer.from(JSON.stringify({ command: 'uvx', args: ['x'] })).toString('base64')
    expect(parseInstallLinkConfig('x', base64)).toMatchObject({ ok: true, server: { entry: { command: 'uvx', args: ['x'] } } })
    expect(parseInstallLinkConfig(undefined, JSON.stringify({ mcpServers: { solo: { command: 'node' } } }))).toMatchObject({ ok: true, server: { name: 'solo' } })
    expect(parseInstallLinkConfig(undefined, JSON.stringify({ name: 'named', command: 'node' }))).toMatchObject({ ok: true, server: { name: 'named' } })
  })

  it('refuses links without a usable server', () => {
    expect(parseInstallLinkConfig('x', undefined)).toMatchObject({ ok: false })
    expect(parseInstallLinkConfig('x', 'not json at all!')).toMatchObject({ ok: false })
    expect(parseInstallLinkConfig('', '{"command":"node"}')).toMatchObject({ ok: false, error: 'A server needs a name' })
    expect(parseInstallLinkConfig('x', JSON.stringify({ mcpServers: { a: { command: 'a' }, b: { command: 'b' } } }))).toMatchObject({ ok: false })
  })

  it('adds the server to an mcp.json, keeping what is there, and refuses broken files', () => {
    const path = getWorkspaceMcpConfigPath(workspace)
    writeFileSync(path, JSON.stringify({ mcpServers: { keep: { command: 'node' } }, other: 1 }))
    expect(addServerToMcpConfig(path, { name: 'acme', entry })).toEqual({ replaced: false })
    expect(addServerToMcpConfig(path, { name: 'acme', entry })).toEqual({ replaced: true })
    const written = JSON.parse(readFileSync(path, 'utf-8'))
    expect(written).toEqual({ mcpServers: { keep: { command: 'node' }, acme: { command: 'npx', args: ['-y', '@acme/mcp@1.2.3'], env: { TOKEN: 'abc' } } }, other: 1 })
    writeFileSync(path, '{ broken')
    expect(() => addServerToMcpConfig(path, { name: 'acme', entry })).toThrow('fix it before adding')
    expect(readFileSync(path, 'utf-8')).toBe('{ broken')
  })

  it('creates a missing mcp.json from the template', () => {
    const path = join(root, 'new', 'mcp.json')
    ensureMcpConfigFile(path)
    expect(readFileSync(path, 'utf-8')).toBe(MCP_CONFIG_TEMPLATE)
  })
})
