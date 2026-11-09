/**
 * mcp.json files and MCP install links (#69, KR-110 / KR-116).
 *
 * Two files configure MCP servers, in the format Kiro, Claude Code and Cursor use
 * (`{ "mcpServers": { "<name>": { "command", "args", "env" } | { "url", "headers" } } }`):
 * - the user file, `~/.nexgile/mcp.json`: servers for every workspace;
 * - the workspace file, `{workspace}/mcp.json`: servers for one workspace. A server
 *   here replaces a user server of the same name.
 *
 * Each server becomes a workspace source (`mcpJson` marks it), so it shows in Sources
 * and sessions use it like any other source. The files stay the source of truth:
 * editing an entry updates its source, removing it removes the source, and
 * `"disabled": true` turns the source off. A file that does not parse leaves its
 * sources as they are until it is fixed.
 *
 * `nexgilecode://mcp/install?name=<name>&config=<JSON or base64 JSON>` links add a
 * server to one of the files after the user confirms it in a dialog.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CONFIG_DIR } from '../config/paths.ts'
import { stripJsonComments } from '../keybindings/format.ts'
import { mcpEntryToSourceConfig } from '../plugins/sources.ts'
import type { PluginMcpServerEntry } from '../plugins/types.ts'
import {
  deleteSource,
  generateSourceSlug,
  getSourcePath,
  loadSourceConfig,
  saveSourceConfig,
  saveSourceGuide,
} from '../sources/storage.ts'
import type { FolderSourceConfig } from '../sources/types.ts'
import { getWorkspaceSourcesPath } from '../workspaces/storage.ts'

import type { McpConfigScope } from './types.ts'
export type { McpConfigScope } from './types.ts'

export const MCP_CONFIG_FILE_NAME = 'mcp.json'

/** What a new mcp.json holds. */
export const MCP_CONFIG_TEMPLATE = '{\n  "mcpServers": {}\n}\n'

/** The URL scheme and path of install links. */
export const MCP_INSTALL_LINK_PREFIX = 'nexgilecode://mcp/install'

export function getUserMcpConfigPath(configDir: string = CONFIG_DIR): string {
  return join(configDir, MCP_CONFIG_FILE_NAME)
}

export function getWorkspaceMcpConfigPath(workspaceRoot: string): string {
  return join(workspaceRoot, MCP_CONFIG_FILE_NAME)
}

export function getMcpConfigPath(scope: McpConfigScope, workspaceRoot: string, configDir: string = CONFIG_DIR): string {
  return scope === 'user' ? getUserMcpConfigPath(configDir) : getWorkspaceMcpConfigPath(workspaceRoot)
}

// ============================================================
// Parsing
// ============================================================

export interface McpJsonServer {
  name: string
  entry: PluginMcpServerEntry
  disabled: boolean
}

export type NormalizeResult = { ok: true; server: McpJsonServer } | { ok: false; error: string }

const MAX_NAME_LENGTH = 64

function stringList(value: unknown): string[] | undefined | null {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) return null
  return value as string[]
}

function stringRecord(value: unknown): Record<string, string> | undefined | null {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.some(([, v]) => typeof v !== 'string')) return null
  return Object.fromEntries(entries) as Record<string, string>
}

/** One `mcpServers` entry, checked and brought to the shape sources are built from. */
export function normalizeServerEntry(rawName: string, value: unknown): NormalizeResult {
  const name = rawName.trim()
  if (!name) return { ok: false, error: 'A server needs a name' }
  if (name.length > MAX_NAME_LENGTH) return { ok: false, error: `Server name "${name.slice(0, 20)}…" is longer than ${MAX_NAME_LENGTH} characters` }
  if (/[\u0000-\u001f]/.test(name)) return { ok: false, error: 'Server names cannot contain control characters' }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: `"${name}": the server must be an object` }
  const v = value as Record<string, unknown>

  const rawType = typeof v.type === 'string' ? v.type.toLowerCase() : undefined
  const type = rawType === 'stdio' ? 'stdio'
    : rawType === 'sse' ? 'sse'
    : rawType === 'http' || rawType === 'streamable-http' || rawType === 'streamablehttp' ? 'http'
    : undefined
  if (rawType !== undefined && !type) return { ok: false, error: `"${name}": unknown type "${String(v.type)}" (use stdio, http or sse)` }

  const command = typeof v.command === 'string' ? v.command.trim() : undefined
  const url = typeof v.url === 'string' ? v.url.trim() : typeof v.serverUrl === 'string' ? v.serverUrl.trim() : undefined
  if (command && url) return { ok: false, error: `"${name}": set either "command" (a local server) or "url" (a remote server), not both` }
  if (!command && !url) return { ok: false, error: `"${name}": set "command" for a local server or "url" for a remote one` }
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) return { ok: false, error: `"${name}": "url" must be an http or https URL` }

  const args = stringList(v.args)
  if (args === null) return { ok: false, error: `"${name}": "args" must be a list of strings` }
  const env = stringRecord(v.env)
  if (env === null) return { ok: false, error: `"${name}": "env" must map names to strings` }
  const headers = stringRecord(v.headers)
  if (headers === null) return { ok: false, error: `"${name}": "headers" must map names to strings` }
  if (v.disabled !== undefined && typeof v.disabled !== 'boolean') return { ok: false, error: `"${name}": "disabled" must be true or false` }

  const entry: PluginMcpServerEntry = command
    ? { type: 'stdio', command, ...(args ? { args } : {}), ...(env ? { env } : {}) }
    : { type: type === 'sse' ? 'sse' : 'http', url: url!, ...(headers ? { headers } : {}) }
  return { ok: true, server: { name, entry, disabled: v.disabled === true } }
}

export interface ParsedMcpConfig {
  /** False when the text is not a usable mcp.json (then `servers` is empty). */
  valid: boolean
  servers: McpJsonServer[]
  /** Problems: the whole file (when not valid) or single entries that were skipped. */
  errors: string[]
}

/** Parses mcp.json text (comments allowed). Bad entries are skipped and reported. */
export function parseMcpConfig(text: string): ParsedMcpConfig {
  let raw: unknown
  try {
    raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) : {}
  } catch (error) {
    return { valid: false, servers: [], errors: [`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, servers: [], errors: ['The file must hold an object with "mcpServers"'] }
  }
  const servers = (raw as { mcpServers?: unknown }).mcpServers
  if (servers === undefined) return { valid: true, servers: [], errors: [] }
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    return { valid: false, servers: [], errors: ['"mcpServers" must be an object of named servers'] }
  }
  const out: McpJsonServer[] = []
  const errors: string[] = []
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    const result = normalizeServerEntry(name, value)
    if (result.ok) out.push(result.server)
    else errors.push(result.error)
  }
  return { valid: true, servers: out, errors }
}

export interface McpConfigFileState extends ParsedMcpConfig {
  path: string
  exists: boolean
}

export function readMcpConfig(path: string): McpConfigFileState {
  if (!existsSync(path)) return { path, exists: false, valid: true, servers: [], errors: [] }
  try {
    return { path, exists: true, ...parseMcpConfig(readFileSync(path, 'utf-8')) }
  } catch (error) {
    return { path, exists: true, valid: false, servers: [], errors: [`Cannot read the file: ${error instanceof Error ? error.message : String(error)}`] }
  }
}

/** Creates the file with an empty server list when it does not exist. Returns its path. */
export function ensureMcpConfigFile(path: string): string {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, MCP_CONFIG_TEMPLATE, 'utf-8')
  }
  return path
}

// ============================================================
// mcp.json → workspace sources
// ============================================================

export interface McpJsonSyncResult {
  created: string[]
  updated: string[]
  removed: string[]
  /** Problems in the files, prefixed with the file they come from. */
  errors: string[]
  changed: boolean
}

function mcpJsonSources(workspaceRoot: string): FolderSourceConfig[] {
  let slugs: string[] = []
  try {
    slugs = readdirSync(getWorkspaceSourcesPath(workspaceRoot))
  } catch {
    return []
  }
  const out: FolderSourceConfig[] = []
  for (const slug of slugs) {
    const config = loadSourceConfig(workspaceRoot, slug)
    if (config?.mcpJson) out.push(config)
  }
  return out
}

/** The parts of a source that come from its mcp.json entry (to tell whether it changed). */
function managedFields(config: FolderSourceConfig): string {
  return JSON.stringify({ name: config.name, tagline: config.tagline, mcp: config.mcp, mcpJson: config.mcpJson, enabled: config.enabled })
}

/**
 * Brings the workspace's mcp.json sources in line with the user and workspace files.
 * @param options.userConfigPath - override for tests (default ~/.nexgile/mcp.json)
 */
export function syncMcpJsonSources(workspaceRoot: string, options: { userConfigPath?: string } = {}): McpJsonSyncResult {
  const files: Record<McpConfigScope, McpConfigFileState> = {
    user: readMcpConfig(options.userConfigPath ?? getUserMcpConfigPath()),
    workspace: readMcpConfig(getWorkspaceMcpConfigPath(workspaceRoot)),
  }
  const result: McpJsonSyncResult = { created: [], updated: [], removed: [], errors: [], changed: false }
  for (const scope of ['user', 'workspace'] as const) {
    for (const error of files[scope].errors) result.errors.push(`${files[scope].path}: ${error}`)
  }

  // Workspace entries replace user entries of the same name.
  const desired = new Map<string, { scope: McpConfigScope; server: McpJsonServer }>()
  for (const scope of ['user', 'workspace'] as const) {
    for (const server of files[scope].servers) desired.set(server.name, { scope, server })
  }

  const existing = mcpJsonSources(workspaceRoot)
  const byName = new Map(existing.map(config => [config.mcpJson!.name, config]))

  for (const [name, { scope, server }] of desired) {
    const current = byName.get(name)
    const slug = current?.slug ?? generateSourceSlug(workspaceRoot, name)
    const built = mcpEntryToSourceConfig(name, server.entry, 'mcp.json', '', slug)
    const next: FolderSourceConfig = {
      ...(current ?? {}),
      ...built,
      id: current?.id ?? built.id,
      createdAt: current?.createdAt ?? built.createdAt,
      plugin: undefined,
      provider: 'mcp.json',
      // Which file it comes from, under its name in Sources
      tagline: scope === 'user' ? 'User mcp.json' : 'Workspace mcp.json',
      // `"disabled": true` in the file turns the source off, and removing it turns it back on.
      // Otherwise a new source starts on and an existing one keeps what the user chose in Sources.
      enabled: server.disabled ? false : current && current.mcpJson?.disabled !== true ? current.enabled : true,
      mcpJson: { scope, name, ...(server.disabled ? { disabled: true } : {}) },
    }
    if (current && managedFields(current) === managedFields(next)) continue
    saveSourceConfig(workspaceRoot, next)
    if (!current) {
      saveSourceGuide(workspaceRoot, slug, {
        raw: `# ${name}\n\nMCP server from the ${scope === 'user' ? 'user' : 'workspace'} mcp.json (${scope === 'user' ? '~/.nexgile/mcp.json' : '{workspace}/mcp.json'}). Edit that file to change it.\n`,
      })
      result.created.push(slug)
    } else {
      result.updated.push(slug)
    }
  }

  for (const config of existing) {
    const { name, scope } = config.mcpJson!
    if (desired.has(name)) continue
    // A file that does not parse keeps its sources until it is fixed.
    if (!files[scope].valid) continue
    deleteSource(workspaceRoot, config.slug)
    result.removed.push(config.slug)
  }

  result.changed = result.created.length + result.updated.length + result.removed.length > 0
  return result
}

export function isMcpJsonSourceDir(workspaceRoot: string, slug: string): boolean {
  return existsSync(getSourcePath(workspaceRoot, slug)) && !!loadSourceConfig(workspaceRoot, slug)?.mcpJson
}

// ============================================================
// Install links
// ============================================================

/** The entry as it is written to mcp.json. */
export function serializeServerEntry(entry: PluginMcpServerEntry): Record<string, unknown> {
  if (entry.command) {
    return { command: entry.command, ...(entry.args?.length ? { args: entry.args } : {}), ...(entry.env && Object.keys(entry.env).length ? { env: entry.env } : {}) }
  }
  return { ...(entry.type === 'sse' ? { type: 'sse' } : { type: 'http' }), url: entry.url, ...(entry.headers && Object.keys(entry.headers).length ? { headers: entry.headers } : {}) }
}

function decodeBase64Json(text: string): unknown {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')
  if (!/^[A-Za-z0-9+/]+=*$/.test(normalized)) throw new Error('not base64')
  return JSON.parse(Buffer.from(normalized, 'base64').toString('utf-8'))
}

/**
 * The server an install link asks for. `config` is the server's JSON (URL-encoded, as Kiro and
 * VS Code links carry it) or the same JSON base64-encoded (as Cursor links carry it). A whole
 * mcp.json with one server is accepted too.
 */
export function parseInstallLinkConfig(name: string | undefined, config: string | undefined): NormalizeResult {
  if (!config?.trim()) return { ok: false, error: 'The link has no server configuration' }
  let value: unknown
  try {
    value = JSON.parse(config)
  } catch {
    try {
      value = decodeBase64Json(config)
    } catch {
      return { ok: false, error: 'The link\'s server configuration is not valid JSON' }
    }
  }
  let serverName = name?.trim() ?? ''
  if (value && typeof value === 'object' && !Array.isArray(value) && 'mcpServers' in value) {
    const servers = (value as { mcpServers?: Record<string, unknown> }).mcpServers ?? {}
    const names = Object.keys(servers)
    if (names.length !== 1) return { ok: false, error: 'An install link adds one server at a time' }
    if (!serverName) serverName = names[0]!
    value = servers[names[0]!]
  } else if (!serverName && value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string') {
    serverName = (value as { name: string }).name
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const { name: _ignored, ...rest } = value as Record<string, unknown>
    value = rest
  }
  return normalizeServerEntry(serverName, value)
}

/** An install link for `name` (config base64url-encoded, so it survives any URL handling). */
export function buildMcpInstallLink(name: string, entry: PluginMcpServerEntry): string {
  const config = Buffer.from(JSON.stringify(serializeServerEntry(entry)), 'utf-8').toString('base64url')
  return `${MCP_INSTALL_LINK_PREFIX}?name=${encodeURIComponent(name)}&config=${config}`
}

/**
 * Adds (or replaces) a server in an mcp.json, keeping everything else in the file. Throws when
 * the file exists but does not parse, so a broken file is never overwritten.
 */
export function addServerToMcpConfig(path: string, server: Pick<McpJsonServer, 'name' | 'entry'>): { replaced: boolean } {
  let raw: Record<string, unknown> = {}
  if (existsSync(path)) {
    const text = readFileSync(path, 'utf-8')
    const parsed = parseMcpConfig(text)
    if (!parsed.valid) throw new Error(`${path} has errors; fix it before adding a server (${parsed.errors[0]})`)
    raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) as Record<string, unknown> : {}
  }
  const servers = { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) }
  const replaced = server.name in servers
  servers[server.name] = serializeServerEntry(server.entry)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ ...raw, mcpServers: servers }, null, 2)}\n`, 'utf-8')
  return { replaced }
}

export type { McpInstallPreview, McpInstallResult } from './types.ts'
