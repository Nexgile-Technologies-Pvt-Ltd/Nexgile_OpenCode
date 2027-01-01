/**
 * Project MCP servers as workspace sources (MCP-03).
 *
 * Each server a project folder declares (see project-files.ts) becomes a workspace source marked
 * `projectMcp`, so Sources lists it ("Declared by .cursor/mcp.json (Cursor)") and the user can
 * review it. The source exists before approval, but `isSourceUsable` refuses it and the server
 * builder skips it until the folder's files are approved, so no server process starts. Sessions
 * only get the servers of their own folder (`projectSourceFor`); the worktrees of one repository
 * share one source for each server.
 */

import { existsSync, readdirSync } from '../utils/guarded-fs.ts'
import { join } from 'node:path'
import { loadRawSourcePermissions, setConnectorToolRule } from '../agent/permissions-config.ts'
import { resolveConfigDir } from '../config/paths.ts'
import { isPathInside, normalizeFolderPath } from '../config/trusted-folders.ts'
import { mcpEntryToSourceConfig } from '../plugins/sources.ts'
import { keepSignIn, sharesSignIn } from '../sources/server-sign-in.ts'
import {
  deleteSource,
  generateSourceSlug,
  loadSourceConfig,
  saveSourceConfig,
  saveSourceGuide,
} from '../sources/storage.ts'
import type { FolderSourceConfig, LoadedSource } from '../sources/types.ts'
import { getWorkspaceSourcesPath } from '../workspaces/storage.ts'
import { foldersOfApprovalKey, mainCheckoutFolder, projectMcpApprovalKey, readProjectMcpState, type ProjectMcpServer, type ProjectMcpState } from './project-files.ts'
import { mcpSettingsOf } from './parse.ts'

export interface ProjectMcpSyncResult {
  created: string[]
  updated: string[]
  removed: string[]
  /** Of the removed ones: the source of the same server that a chat or a workstream's switch goes on with. */
  replaced: Record<string, string>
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

/** The approval key of the folder a source is from: the same for all worktrees of its repository. */
function repositoryOf(config: FolderSourceConfig): string {
  return config.projectMcp!.repository ?? projectMcpApprovalKey(config.projectMcp!.projectRoot)
}

function builtFrom(server: ProjectMcpServer, slug: string): FolderSourceConfig {
  return mcpEntryToSourceConfig(server.name, server.entry, 'mcp.json', '', slug)
}

function infoOf(server: ProjectMcpServer, projectRoot: string): NonNullable<FolderSourceConfig['projectMcp']> {
  const repository = projectMcpApprovalKey(projectRoot)
  return {
    projectRoot,
    file: server.file,
    tool: server.tool,
    readOnly: server.readOnly,
    name: server.name,
    ...(repository.startsWith('git:') ? { repository } : {}),
    ...(mainCheckoutFolder(projectRoot) ? { worktree: true as const } : {}),
    ...(server.disabled ? { disabled: true } : {}),
    ...(server.alwaysAllow?.length ? { alwaysAllow: server.alwaysAllow } : {}),
  }
}

/** The source of `server`: its own of before, else one of another worktree of the repository that is the same server. */
function sourceOfServer(sources: readonly FolderSourceConfig[], projectRoot: string, repository: string, server: ProjectMcpServer): FolderSourceConfig | undefined {
  const named = sources.filter(c => c.projectMcp!.name === server.name)
  return named.find(c => samePath(c.projectMcp!.projectRoot, projectRoot))
    ?? (repository.startsWith('git:') ? named.find(c => repositoryOf(c) === repository && sharesSignIn(c.mcp, builtFrom(server, c.slug).mcp)) : undefined)
}

/**
 * Brings the workspace's sources for `projectRoot` in line with that folder's MCP files.
 * A file that does not parse keeps its sources until it is fixed (they stay unusable while the
 * contents are not approved).
 *
 * A repository has one source for each server, whatever the number of its worktrees: a thread's worktree
 * uses the source of the main checkout, with the person's switch, rules and sign-in (`projectSourceFor`
 * gives it the worktree's own folder and settings). Only a server the main checkout does not declare gets
 * a source from a worktree, which the main checkout takes over once it declares it too.
 */
export function syncProjectMcpSources(workspaceRoot: string, projectRootInput: string): ProjectMcpSyncResult {
  const state = readProjectMcpState(projectRootInput)
  const { projectRoot } = state
  const result: ProjectMcpSyncResult = { created: [], updated: [], removed: [], replaced: {}, errors: [], changed: false, state }
  for (const file of state.files) for (const error of file.errors) result.errors.push(`${file.path}: ${error}`)

  const main = mainCheckoutFolder(projectRoot)
  if (main && readProjectMcpState(main).servers.length > 0) {
    const first = syncProjectMcpSources(workspaceRoot, main)
    result.created.push(...first.created)
    result.updated.push(...first.updated)
    result.removed.push(...first.removed)
    Object.assign(result.replaced, first.replaced)
  }

  const repository = projectMcpApprovalKey(projectRoot)
  const known = listProjectMcpSources(workspaceRoot)
  const existing = known.filter(c => samePath(c.projectMcp!.projectRoot, projectRoot))
  const desired = new Set<string>()

  for (const server of state.servers) {
    desired.add(server.name)
    const current = sourceOfServer(known, projectRoot, repository, server)
    // Another folder of the repository has it: used from there, but the main checkout takes one over from a worktree
    if (current && main && !samePath(current.projectMcp!.projectRoot, projectRoot)) continue
    const slug = current?.slug ?? generateSourceSlug(workspaceRoot, server.name)
    const changed = saveServerSource(workspaceRoot, current, server, projectRoot, slug)
    if (changed) (current ? result.updated : result.created).push(slug)
    applyAlwaysAllow(workspaceRoot, slug, [...(current?.projectMcp?.alwaysAllow ?? []), ...(server.alwaysAllow ?? [])], state.status === 'approved' ? server.alwaysAllow ?? [] : [])
  }

  for (const config of existing) {
    const { name, file } = config.projectMcp!
    if (desired.has(name)) continue
    const fileState = state.files.find(f => f.file === file)
    if (fileState && fileState.exists && !fileState.valid) continue
    const goesOn = moveToOtherWorktree(workspaceRoot, config)
    if (goesOn === config.slug) {
      result.updated.push(config.slug)
      continue
    }
    deleteSource(workspaceRoot, config.slug)
    result.removed.push(config.slug)
    if (goesOn) result.replaced[config.slug] = goesOn
  }

  result.changed = result.created.length + result.updated.length + result.removed.length > 0
  return result
}

/** Writes the source of a declared server; false when nothing differs from `current`. */
function saveServerSource(workspaceRoot: string, current: FolderSourceConfig | undefined, server: ProjectMcpServer, projectRoot: string, slug: string): boolean {
  const built = builtFrom(server, slug)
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
    projectMcp: infoOf(server, projectRoot),
    mcpSettings: mcpSettingsOf(server),
  }
  if (current && managedFields(current) === managedFields(next)) return false
  saveSourceConfig(workspaceRoot, next)
  if (!current) {
    saveSourceGuide(workspaceRoot, slug, {
      raw: `# ${server.name}\n\nMCP server declared by ${server.file} (${server.tool}) in ${projectRoot}. It runs only after the folder's MCP servers are approved. Edit that file to change it.\n`,
    })
  }
  return true
}

/**
 * A server its folder no longer declares, but another folder of the repository does: the source goes on there.
 * Returns the slug it goes on under: its own, or that of a source the repository has for this server already.
 */
function moveToOtherWorktree(workspaceRoot: string, config: FolderSourceConfig): string | undefined {
  const { name, projectRoot } = config.projectMcp!
  const repository = repositoryOf(config)
  const other = listProjectMcpSources(workspaceRoot).find(c => c.slug !== config.slug && c.projectMcp!.name === name && repositoryOf(c) === repository && existsSync(c.projectMcp!.projectRoot))
  if (other) return sharesSignIn(config.mcp, other.mcp) ? other.slug : undefined
  for (const folder of foldersOfApprovalKey(repository)) {
    if (samePath(folder, projectRoot)) continue
    const server = readProjectMcpState(folder).servers.find(s => s.name === name)
    if (!server || !sharesSignIn(config.mcp, builtFrom(server, config.slug).mcp)) continue
    saveServerSource(workspaceRoot, config, server, folder, config.slug)
    return config.slug
  }
  return undefined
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

/**
 * Removes the sources of worktrees that are gone (a resolved thread's), unless another folder of the repository
 * declares the server. A checkout that is not there now, such as one on another disk, keeps its sources.
 */
export function pruneProjectMcpSources(workspaceRoot: string): Pick<ProjectMcpSyncResult, 'removed' | 'replaced'> {
  const removed: string[] = []
  const replaced: Record<string, string> = {}
  for (const config of listProjectMcpSources(workspaceRoot)) {
    const { projectRoot, worktree } = config.projectMcp!
    if (existsSync(projectRoot) || !(worktree || isPathInside(join(resolveConfigDir(), 'worktrees'), projectRoot))) continue
    const goesOn = moveToOtherWorktree(workspaceRoot, config)
    if (goesOn === config.slug) continue
    deleteSource(workspaceRoot, config.slug)
    removed.push(config.slug)
    if (goesOn) replaced[config.slug] = goesOn
  }
  return { removed, replaced }
}

/**
 * The source as a session working in `projectRoot` uses it, or null when it is not for that folder (another
 * folder's project servers never are). In another worktree of the same repository it is the same source, run
 * in that worktree with what the worktree's own file declares, once these contents are approved.
 */
export function projectSourceFor<T extends LoadedSource>(source: T, projectRoot: string | undefined): T | null {
  const config = projectConfigFor(source.config, projectRoot)
  return config === null ? null : config === source.config ? source : { ...source, config }
}

function projectConfigFor(config: FolderSourceConfig, projectRoot: string | undefined): FolderSourceConfig | null {
  if (!config.projectMcp) return config
  if (!projectRoot) return null
  if (samePath(config.projectMcp.projectRoot, projectRoot)) return config
  const repository = projectMcpApprovalKey(projectRoot)
  if (!repository.startsWith('git:') || repositoryOf(config) !== repository) return null
  const server = readProjectMcpState(projectRoot).servers.find(s => s.name === config.projectMcp!.name)
  if (!server) return null
  const { mcp } = builtFrom(server, config.slug)
  if (!mcp || !sharesSignIn(config.mcp, mcp)) return null
  return {
    ...config,
    mcp: { ...mcp, ...(config.mcp?.authType ? { authType: config.mcp.authType } : {}) },
    enabled: server.disabled ? false : config.enabled,
    projectMcp: infoOf(server, normalizeFolderPath(projectRoot)),
    mcpSettings: mcpSettingsOf(server),
  }
}

/** A session working in `projectRoot` may use this source (other folders' project servers never). */
export function isSourceForProject(source: LoadedSource | FolderSourceConfig, projectRoot: string | undefined): boolean {
  return projectConfigFor('config' in source ? source.config : source, projectRoot) !== null
}

/** The sources of the servers `projectRoot` declares, as a session working there uses them: one for each server. */
export function projectSourcesOf(workspaceRoot: string, projectRoot: string): FolderSourceConfig[] {
  const found = new Map<string, FolderSourceConfig>()
  for (const stored of listProjectMcpSources(workspaceRoot)) {
    const config = projectConfigFor(stored, projectRoot)
    if (!config) continue
    const { name } = config.projectMcp!
    if (!found.has(name) || config === stored) found.set(name, config)
  }
  return [...found.values()]
}
