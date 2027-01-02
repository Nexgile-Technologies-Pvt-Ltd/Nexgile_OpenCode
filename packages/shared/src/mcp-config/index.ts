/**
 * mcp.json files and MCP install links (#69, KR-110 / KR-116).
 *
 * Two files configure MCP servers, in the format Kiro, Claude Code and Cursor use
 * (`{ "mcpServers": { "<name>": { "command", "args", "env" } | { "url", "headers" } } }`):
 * - the user file, `~/.nexgile-opencode/mcp.json`: servers for every workspace;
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

import { existsSync, mkdirSync, readFileSync, readdirSync } from '../utils/guarded-fs.ts'
import { saveFileSync } from '../utils/files.ts'
import { dirname, join } from 'node:path'
import { CONFIG_DIR } from '../config/paths.ts'
import { stripJsonComments } from '../keybindings/format.ts'
import { mcpEntryToSourceConfig } from '../plugins/sources.ts'
import { keepSignIn } from '../sources/server-sign-in.ts'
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
import {
  parseMcpConfig,
  readMcpConfig,
  type McpConfigFileState,
  type McpJsonServer,
  type NormalizeResult,
  normalizeServerEntry,
  mcpSettingsOf,
} from './parse.ts'
import { makeProjectFolder, readProjectText, writeProjectFile } from '../agent/core/project-files.ts'
export * from './parse.ts'
export * from './project-files.ts'
export * from './project.ts'
export type { McpConfigScope } from './types.ts'

export const MCP_CONFIG_FILE_NAME = 'mcp.json'

/** The person's own file is one of the app's settings; every other one is in a folder that a command can change. */
function writeServers(path: string, raw: Record<string, unknown>, servers: Record<string, unknown>): void {
  const text = `${JSON.stringify({ ...raw, mcpServers: servers }, null, 2)}\n`
  if (path === getUserMcpConfigPath()) {
    mkdirSync(dirname(path), { recursive: true })
    return saveFileSync(path, text)
  }
  makeProjectFolder(dirname(path))
  writeProjectFile(path, text)
}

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

/** The person's own file is one of the runner's. Every other one lies in a folder that commands write to, where it can be a link. */
function readConfigText(path: string): string {
  return path === getUserMcpConfigPath() ? readFileSync(path, 'utf-8') : readProjectText(path)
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
  return JSON.stringify({ name: config.name, tagline: config.tagline, mcp: config.mcp, mcpJson: config.mcpJson, enabled: config.enabled, mcpSettings: config.mcpSettings })
}

/**
 * Brings the workspace's mcp.json sources in line with the user and workspace files.
 * @param options.userConfigPath - override for tests (default ~/.nexgile-opencode/mcp.json)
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
      ...keepSignIn(workspaceRoot, current, built),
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
      mcpSettings: mcpSettingsOf(server),
    }
    if (current && managedFields(current) === managedFields(next)) continue
    saveSourceConfig(workspaceRoot, next)
    if (!current) {
      saveSourceGuide(workspaceRoot, slug, {
        raw: `# ${name}\n\nMCP server from the ${scope === 'user' ? 'user' : 'workspace'} file \`${files[scope].path}\`. Edit that file to change it.\n`,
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
  return { ...(entry.type === 'sse' ? { type: 'sse' } : { type: 'http' }), url: entry.url, ...(entry.headers && Object.keys(entry.headers).length ? { headers: entry.headers } : {}), ...(entry.authType ? { authType: entry.authType } : {}) }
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
    const text = readConfigText(path)
    const parsed = parseMcpConfig(text)
    if (!parsed.valid) throw new Error(`${path} has errors; fix it before adding a server (${parsed.errors[0]})`)
    raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^﻿/, ''))) as Record<string, unknown> : {}
  }
  const servers = { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) }
  const replaced = server.name in servers
  servers[server.name] = serializeServerEntry(server.entry)
  writeServers(path, raw, servers)
  return { replaced }
}

/**
 * Removes a server from an mcp.json, keeping everything else in the file. Returns false when the
 * file or the server is not there. Throws when the file does not parse.
 */
export function removeServerFromMcpConfig(path: string, name: string): boolean {
  if (!existsSync(path)) return false
  const text = readConfigText(path)
  const parsed = parseMcpConfig(text)
  if (!parsed.valid) throw new Error(`${path} has errors; fix it before removing a server (${parsed.errors[0]})`)
  const raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, ''))) as Record<string, unknown> : {}
  const servers = { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) }
  if (!(name in servers)) return false
  delete servers[name]
  writeServers(path, raw, servers)
  return true
}

/**
 * Sets or clears a server's `"disabled": true` in an mcp.json, keeping everything else in the
 * file (MCP-04's switch). Returns false when the file or the server is not there. Throws when
 * the file does not parse.
 */
export function setServerDisabledInMcpConfig(path: string, name: string, disabled: boolean): boolean {
  if (!existsSync(path)) return false
  const text = readConfigText(path)
  const parsed = parseMcpConfig(text)
  if (!parsed.valid) throw new Error(`${path} has errors; fix it before changing a server (${parsed.errors[0]})`)
  const raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, ''))) as Record<string, unknown> : {}
  const servers = { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) }
  const entry = servers[name]
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const { disabled: _previous, ...rest } = entry as Record<string, unknown>
  servers[name] = disabled ? { ...rest, disabled: true } : rest
  writeServers(path, raw, servers)
  return true
}

/**
 * Set or remove fields of one server's entry in an mcp.json (MCP-05: `disabledTools`, `timeout`,
 * `alwaysAllow`), keeping the rest of the file. `undefined` removes a field. Returns false when
 * the file or the server is not there.
 */
export function updateServerEntryInMcpConfig(path: string, name: string, patch: Record<string, unknown>): boolean {
  if (!existsSync(path)) return false
  const text = readConfigText(path)
  const parsed = parseMcpConfig(text)
  if (!parsed.valid) throw new Error(`${path} has errors; fix it before changing a server (${parsed.errors[0]})`)
  const raw = text.trim() ? JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, ''))) as Record<string, unknown> : {}
  const servers = { ...((raw.mcpServers as Record<string, unknown> | undefined) ?? {}) }
  const entry = servers[name]
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const next: Record<string, unknown> = { ...(entry as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  servers[name] = next
  writeServers(path, raw, servers)
  return true
}

/** One server's entry as written in an mcp.json (raw JSON), or null. */
export function readRawServerEntry(path: string, name: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null
  try {
    const raw = JSON.parse(stripJsonComments(readConfigText(path).replace(/^\uFEFF/, ''))) as { mcpServers?: Record<string, unknown> }
    const entry = raw.mcpServers?.[name]
    return entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null
  } catch {
    return null
  }
}

export type { McpInstallPreview, McpInstallResult } from './types.ts'
