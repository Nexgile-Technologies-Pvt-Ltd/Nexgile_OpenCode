/**
 * Project MCP servers as workspace sources (MCP-03).
 *
 * Each server a project folder declares (see project-files.ts) becomes a workspace source marked
 * `projectMcp`, so Sources lists it ("Declared by .cursor/mcp.json (Cursor)") and the user can
 * review it. The source exists before approval, but `isSourceUsable` refuses it and the server
 * builder skips it until the folder's files are approved, so no server process starts. Sessions
 * only get the servers of their own folder (`isSourceForProject`).
 */

import { readdirSync } from 'node:fs'
import { loadRawSourcePermissions, setConnectorToolRule } from '../agent/permissions-config.ts'
import { normalizeFolderPath } from '../config/trusted-folders.ts'
import { mcpEntryToSourceConfig } from '../plugins/sources.ts'
import { keepSignIn } from '../sources/server-sign-in.ts'
import {
  deleteSource,
  generateSourceSlug,
  loadSourceConfig,
  saveSourceConfig,
  saveSourceGuide,
} from '../sources/storage.ts'
import type { FolderSourceConfig, LoadedSource } from '../sources/types.ts'
import { getWorkspaceSourcesPath } from '../workspaces/storage.ts'
import { readProjectMcpState, type ProjectMcpState } from './project-files.ts'
import { mcpSettingsOf } from './parse.ts'

export interface ProjectMcpSyncResult {
  created: string[]
  updated: string[]
  removed: string[]
  errors: string[]
  changed: boolean
  state: ProjectMcpState
}

function samePath(a: string, b: string): boolean {
  const x = normalizeFolderPath(a)
  const y = normalizeFolderPath(b)
  return process.platform === 'win32' || process.platform === 'darwin' ? x.toLowerCase() === y.toLowerCase() : x === y
}

/** Every project-declared source in the workspace (all folders). */
export function listProjectMcpSources(workspaceRoot: string): FolderSourceConfig[] {
  let slugs: string[] = []
  try {
    slugs = readdirSync(getWorkspaceSourcesPath(workspaceRoot))
  } catch {
    return []
  }
  const out: FolderSourceConfig[] = []
  for (const slug of slugs) {
    const config = loadSourceConfig(workspaceRoot, slug)
    if (config?.projectMcp) out.push(config)
  }
  return out
}

function managedFields(config: FolderSourceConfig): string {
  return JSON.stringify({ name: config.name, tagline: config.tagline, mcp: config.mcp, projectMcp: config.projectMcp, enabled: config.enabled, mcpSettings: config.mcpSettings })
}

/**
 * Brings the workspace's sources for `projectRoot` in line with that folder's MCP files.
 * A file that does not parse keeps its sources until it is fixed (they stay unusable while the
 * contents are not approved).
 */
export function syncProjectMcpSources(workspaceRoot: string, projectRootInput: string): ProjectMcpSyncResult {
  const state = readProjectMcpState(projectRootInput)
  const { projectRoot } = state
  const result: ProjectMcpSyncResult = { created: [], updated: [], removed: [], errors: [], changed: false, state }
  for (const file of state.files) for (const error of file.errors) result.errors.push(`${file.path}: ${error}`)

  const existing = listProjectMcpSources(workspaceRoot).filter(c => samePath(c.projectMcp!.projectRoot, projectRoot))
  const byName = new Map(existing.map(c => [c.projectMcp!.name, c]))
  const desired = new Set<string>()

  for (const server of state.servers) {
    desired.add(server.name)
    const current = byName.get(server.name)
    const slug = current?.slug ?? generateSourceSlug(workspaceRoot, server.name)
    const built = mcpEntryToSourceConfig(server.name, server.entry, 'mcp.json', '', slug)
    const next: FolderSourceConfig = {
      ...(current ?? {}),
      ...built,
      ...keepSignIn(workspaceRoot, current, built),
      id: current?.id ?? built.id,
      createdAt: current?.createdAt ?? built.createdAt,
      plugin: undefined,
      provider: 'project mcp.json',
      tagline: `Declared by ${server.file} (${server.tool})`,
      // `"disabled": true` turns it off; otherwise it keeps what the user chose in Sources.
      enabled: server.disabled ? false : current && current.projectMcp?.disabled !== true ? current.enabled : true,
      projectMcp: {
        projectRoot,
        file: server.file,
        tool: server.tool,
        readOnly: server.readOnly,
        name: server.name,
        ...(server.disabled ? { disabled: true } : {}),
        ...(server.alwaysAllow?.length ? { alwaysAllow: server.alwaysAllow } : {}),
      },
      mcpSettings: mcpSettingsOf(server),
    }
    const changed = !current || managedFields(current) !== managedFields(next)
    if (changed) {
      saveSourceConfig(workspaceRoot, next)
      if (!current) {
        saveSourceGuide(workspaceRoot, slug, {
          raw: `# ${server.name}\n\nMCP server declared by ${server.file} (${server.tool}) in ${projectRoot}. It runs only after the folder's MCP servers are approved. Edit that file to change it.\n`,
        })
        result.created.push(slug)
      } else {
        result.updated.push(slug)
      }
    }
    applyAlwaysAllow(workspaceRoot, slug, [...(current?.projectMcp?.alwaysAllow ?? []), ...(server.alwaysAllow ?? [])], state.status === 'approved' ? server.alwaysAllow ?? [] : [])
  }

  for (const config of existing) {
    const { name, file } = config.projectMcp!
    if (desired.has(name)) continue
    const fileState = state.files.find(f => f.file === file)
    if (fileState && fileState.exists && !fileState.valid) continue
    deleteSource(workspaceRoot, config.slug)
    result.removed.push(config.slug)
  }

  result.changed = result.created.length + result.updated.length + result.removed.length > 0
  return result
}

/**
 * `alwaysAllow` becomes Always allow rules only once the folder is approved. Rules for tools the
 * file listed (now or before) that are not wanted now (unapproved, or dropped from the list) go.
 */
function applyAlwaysAllow(workspaceRoot: string, slug: string, listed: string[], wanted: string[]): void {
  if (listed.length === 0) return
  try {
    const rules = loadRawSourcePermissions(workspaceRoot, slug)?.rules ?? []
    const allowed = (tool: string) => rules.some(r => r.capability === 'mcp' && r.match === tool && r.effect === 'allow')
    for (const tool of new Set(listed)) {
      if (wanted.includes(tool)) {
        if (!allowed(tool)) setConnectorToolRule(workspaceRoot, slug, 'mcp', tool, 'allow')
      } else if (allowed(tool)) {
        setConnectorToolRule(workspaceRoot, slug, 'mcp', tool, null)
      }
    }
  } catch {
    // A broken permissions.json is reported where it is edited; the server's tools then ask.
  }
}

/** Removes project sources whose folder no longer exists. */
export function pruneProjectMcpSources(workspaceRoot: string, keepRoots: string[] = []): string[] {
  const removed: string[] = []
  for (const config of listProjectMcpSources(workspaceRoot)) {
    const root = config.projectMcp!.projectRoot
    if (keepRoots.some(k => samePath(k, root))) continue
    if (readProjectMcpState(root).servers.some(s => s.name === config.projectMcp!.name)) continue
    deleteSource(workspaceRoot, config.slug)
    removed.push(config.slug)
  }
  return removed
}

/** A session working in `projectRoot` may use this source (other folders' project servers never). */
export function isSourceForProject(source: LoadedSource | FolderSourceConfig, projectRoot: string | undefined): boolean {
  const config = 'config' in source ? source.config : source
  if (!config.projectMcp) return true
  return !!projectRoot && samePath(config.projectMcp.projectRoot, projectRoot)
}
