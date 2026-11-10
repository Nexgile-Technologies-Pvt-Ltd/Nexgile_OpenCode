/**
 * Parsing mcp.json text (#69). No source or workspace imports, so the sources layer can use it
 * (project mcp.json approval, MCP-03) without an import cycle.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { stripJsonComments } from '../keybindings/format.ts'
import type { PluginMcpServerEntry } from '../plugins/types.ts'

/** What a new mcp.json holds. */
export const MCP_CONFIG_TEMPLATE = '{\n  "mcpServers": {}\n}\n'

export interface McpJsonServer {
  name: string
  entry: PluginMcpServerEntry
  disabled: boolean
  /**
   * Tools the file says to run without asking (Kiro / Cline `alwaysAllow`). Only a project file
   * (MCP-03) carries it into the app, and only once the user approved that file.
   */
  alwaysAllow?: string[]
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
  const alwaysAllow = stringList(v.alwaysAllow)
  if (alwaysAllow === null) return { ok: false, error: `"${name}": "alwaysAllow" must be a list of tool names` }

  const entry: PluginMcpServerEntry = command
    ? { type: 'stdio', command, ...(args ? { args } : {}), ...(env ? { env } : {}) }
    : { type: type === 'sse' ? 'sse' : 'http', url: url!, ...(headers ? { headers } : {}) }
  return { ok: true, server: { name, entry, disabled: v.disabled === true, ...(alwaysAllow?.length ? { alwaysAllow } : {}) } }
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

