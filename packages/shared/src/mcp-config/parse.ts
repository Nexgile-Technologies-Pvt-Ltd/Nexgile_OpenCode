/**
 * Parsing mcp.json text (#69). No source or workspace imports, so the sources layer can use it
 * (project mcp.json approval, MCP-03) without an import cycle.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from '../utils/guarded-fs.ts'
import { dirname } from 'node:path'
import { stripJsonComments } from '../keybindings/format.ts'
import { normalizeServerEntry, type McpJsonServer } from './entry.ts'

export * from './entry.ts'

/** What a new mcp.json holds. */
export const MCP_CONFIG_TEMPLATE = '{\n  "mcpServers": {}\n}\n'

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


/** A declared server's MCP-05 settings as a source keeps them (undefined when the file sets none). */
export function mcpSettingsOf(server: Pick<McpJsonServer, 'disabledTools' | 'timeout'>): { disabledTools?: string[]; timeoutSeconds?: number } | undefined {
  if (!server.disabledTools?.length && server.timeout === undefined) return undefined
  return {
    ...(server.disabledTools?.length ? { disabledTools: server.disabledTools } : {}),
    ...(server.timeout !== undefined ? { timeoutSeconds: server.timeout } : {}),
  }
}
