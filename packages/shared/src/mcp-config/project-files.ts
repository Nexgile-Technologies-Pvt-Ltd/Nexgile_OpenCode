/**
 * Project MCP files and their approval (MCP-03).
 *
 * A repository can declare MCP servers in its own folder:
 * - `.nexgile/mcp.json` (Nexgile Code's own project file, editable in the app);
 * - read-only, the files other tools use: `.mcp.json` (Claude Code), `.cursor/mcp.json`
 *   (Cursor) and `.kiro/settings/mcp.json` (Kiro).
 *
 * Anyone who can push to the repository can write these files, and a local server runs with
 * the user's permissions, so none of their servers starts until the user approves them
 * ("Review MCP servers" → Approve / Keep disabled). An approval is bound to what the files
 * declare (a hash of the parsed servers), so a pulled change asks again, while the user's own
 * edits in the app keep it (`carryProjectMcpApproval`). It is shared by the worktrees of one
 * repository while their files are identical (the key is the git common dir). Keep disabled is
 * remembered for that folder, and for the worktrees made from it. `alwaysAllow` lists in the files do nothing until approved.
 *
 * Approvals live in `<config>/mcp-project-approvals.json`, outside every repository. This module
 * has no source imports, so `sources/storage.ts` can gate on it.
 */

import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { existsSync, mkdirSync, readFileSync, readdirSync } from '../utils/guarded-fs.ts'
import { saveFileSync } from '../utils/files.ts'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { resolveConfigDir } from '../config/paths.ts'
import { normalizeFolderPath, isPathInside } from '../config/trusted-folders.ts'
import { readProjectText } from '../agent/core/project-files.ts'
import { parseMcpConfig, type McpJsonServer } from './parse.ts'

export interface ProjectMcpFileKind {
  /** Relative to the project folder, with forward slashes. */
  file: string
  /** The tool the file belongs to (a product name, never translated). */
  tool: string
  /** Another tool's file: shown, never written. */
  readOnly: boolean
}

/** In precedence order: a name declared by several files is taken from the first. */
export const PROJECT_MCP_FILES: readonly ProjectMcpFileKind[] = [
  { file: '.nexgile/mcp.json', tool: 'Nexgile Code', readOnly: false },
  { file: '.mcp.json', tool: 'Claude Code', readOnly: true },
  { file: '.cursor/mcp.json', tool: 'Cursor', readOnly: true },
  { file: '.kiro/settings/mcp.json', tool: 'Kiro', readOnly: true },
]

/** `.nexgile/mcp.json` under a project folder: the file "This project" installs write to. */
export function getProjectMcpConfigPath(projectRoot: string): string {
  return join(projectRoot, '.nexgile', 'mcp.json')
}

export interface ProjectMcpServer extends McpJsonServer, ProjectMcpFileKind {}

export interface ProjectMcpFileState extends ProjectMcpFileKind {
  path: string
  exists: boolean
  valid: boolean
  errors: string[]
}

export type ProjectMcpStatus =
  /** No file declares a server. */
  | 'none'
  /** Servers declared and not reviewed for these contents: none of them runs. */
  | 'pending'
  | 'approved'
  /** The user chose Keep disabled for this folder. */
  | 'disabled'

export interface ProjectMcpState {
  projectRoot: string
  files: ProjectMcpFileState[]
  servers: ProjectMcpServer[]
  /** Names declared by a later file too (the first file's entry is used). */
  shadowed: Array<{ name: string; file: string }>
  /** Bound to the declared servers: any change to what they run changes it. */
  hash: string
  status: ProjectMcpStatus
}

// ============================================================
// Reading the files
// ============================================================

/** Keyed by path; valid while the file's (nanosecond) mtime, ctime, size and inode are unchanged. */
type FileCacheEntry = { stamp: string; state: ProjectMcpFileState; servers: McpJsonServer[] }
const fileCache = new Map<string, FileCacheEntry>()

function readProjectFile(projectRoot: string, kind: ProjectMcpFileKind): { state: ProjectMcpFileState; servers: McpJsonServer[] } {
  const path = join(projectRoot, ...kind.file.split('/'))
  let stat: import('node:fs').BigIntStats | null = null
  try {
    stat = statSync(path, { bigint: true })
  } catch {
    stat = null
  }
  if (!stat || !stat.isFile()) {
    fileCache.delete(path)
    return { state: { ...kind, path, exists: false, valid: true, errors: [] }, servers: [] }
  }
  const stamp = `${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}:${stat.ino}`
  const cached = fileCache.get(path)
  if (cached && cached.stamp === stamp) return cached
  let entry: FileCacheEntry
  try {
    const parsed = parseMcpConfig(readProjectText(path))
    entry = { stamp, state: { ...kind, path, exists: true, valid: parsed.valid, errors: parsed.errors }, servers: parsed.servers }
  } catch (error) {
    entry = { stamp, state: { ...kind, path, exists: true, valid: false, errors: [`Cannot read the file: ${error instanceof Error ? error.message : String(error)}`] }, servers: [] }
  }
  fileCache.set(path, entry)
  return entry
}

/** What a set of declared servers hashes to (order-independent). */
export function hashProjectMcpServers(servers: ProjectMcpServer[]): string {
  const canonical = servers
    .map(s => ({ file: s.file, name: s.name, entry: s.entry, disabled: s.disabled, alwaysAllow: s.alwaysAllow ?? [] }))
    .sort((a, b) => (a.file + '\u0000' + a.name).localeCompare(b.file + '\u0000' + b.name))
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

/** Reads the project's MCP files and the folder's approval status. Never throws. */
export function readProjectMcpState(projectRootInput: string): ProjectMcpState {
  const projectRoot = normalizeFolderPath(projectRootInput)
  const files: ProjectMcpFileState[] = []
  const servers: ProjectMcpServer[] = []
  const shadowed: Array<{ name: string; file: string }> = []
  const seen = new Set<string>()
  for (const kind of PROJECT_MCP_FILES) {
    const { state, servers: declared } = readProjectFile(projectRoot, kind)
    files.push(state)
    for (const server of declared) {
      if (seen.has(server.name)) {
        shadowed.push({ name: server.name, file: kind.file })
        continue
      }
      seen.add(server.name)
      servers.push({ ...server, ...kind })
    }
  }
  const hash = hashProjectMcpServers(servers)
  return { projectRoot, files, servers, shadowed, hash, status: statusFor(projectRoot, servers.length, hash) }
}

// ============================================================
// Approvals
// ============================================================

export const PROJECT_MCP_APPROVALS_FILE_NAME = 'mcp-project-approvals.json'

/** Approved hashes kept per repository (worktrees on other branches may differ). */
const MAX_APPROVED_HASHES = 20

interface ApprovalsFile {
  version: 1
  /** Repository key → hashes of approved contents. */
  approved: Record<string, Array<{ hash: string; at: string; folder: string }>>
  /** Folder → Keep disabled. */
  disabled: Record<string, { at: string }>
}

export function getProjectMcpApprovalsPath(): string {
  return join(resolveConfigDir(), PROJECT_MCP_APPROVALS_FILE_NAME)
}

let approvalsCache: { path: string; mtimeMs: number; data: ApprovalsFile } | null = null

function emptyApprovals(): ApprovalsFile {
  return { version: 1, approved: {}, disabled: {} }
}

function readApprovals(): ApprovalsFile {
  const path = getProjectMcpApprovalsPath()
  try {
    if (!existsSync(path)) return emptyApprovals()
    const { mtimeMs } = statSync(path)
    if (approvalsCache && approvalsCache.path === path && approvalsCache.mtimeMs === mtimeMs) return approvalsCache.data
    const raw = JSON.parse(readFileSync(path, 'utf-8')) as Partial<ApprovalsFile>
    const data: ApprovalsFile = {
      version: 1,
      approved: raw.approved && typeof raw.approved === 'object' ? raw.approved : {},
      disabled: raw.disabled && typeof raw.disabled === 'object' ? raw.disabled : {},
    }
    approvalsCache = { path, mtimeMs, data }
    return data
  } catch {
    // An unreadable file approves nothing.
    return emptyApprovals()
  }
}

function writeApprovals(data: ApprovalsFile): void {
  const path = getProjectMcpApprovalsPath()
  mkdirSync(dirname(path), { recursive: true })
  saveFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
  approvalsCache = null
}

/** The git common dir of the repository holding `folder` (shared by its worktrees), or null. */
function findRepository(folder: string): { commonDir: string; repoRoot: string } | null {
  let dir = folder
  for (;;) {
    const git = join(dir, '.git')
    try {
      const stat = statSync(git)
      if (stat.isDirectory()) return { commonDir: normalizeFolderPath(git), repoRoot: dir }
      if (stat.isFile()) {
        // A worktree (or submodule): `.git` names its git dir, whose `commondir` names the shared one.
        const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, 'utf-8'))
        if (match) {
          const gitDir = resolve(dir, match[1]!.trim())
          let commonDir = gitDir
          const commonFile = join(gitDir, 'commondir')
          if (existsSync(commonFile)) commonDir = resolve(gitDir, readFileSync(commonFile, 'utf-8').trim())
          return { commonDir: normalizeFolderPath(commonDir), repoRoot: dir }
        }
      }
    } catch {
      // no .git here
    }
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** What approvals of `projectRoot` are filed under: its repository (plus the path inside it), else the folder. */
export function projectMcpApprovalKey(projectRootInput: string): string {
  const projectRoot = normalizeFolderPath(projectRootInput)
  const repo = findRepository(projectRoot)
  if (!repo) return `folder:${projectRoot}`
  const inside = relative(repo.repoRoot, projectRoot).split(/[\\/]+/).filter(Boolean).join('/')
  return `git:${repo.commonDir}#${inside}`
}

/** The same folder in the repository's main checkout, when `projectRoot` is in a worktree made with `git worktree add`. */
export function mainCheckoutFolder(projectRootInput: string): string | null {
  const projectRoot = normalizeFolderPath(projectRootInput)
  const repo = findRepository(projectRoot)
  if (!repo || basename(repo.commonDir) !== '.git') return null
  const main = dirname(repo.commonDir)
  return main === normalizeFolderPath(repo.repoRoot) ? null : join(main, relative(repo.repoRoot, projectRoot))
}

/**
 * The folders that share an approval key: the one in the main checkout first, then the same folder in each of the
 * repository's worktrees. Only those that are there. None for a folder outside a repository.
 */
export function foldersOfApprovalKey(key: string): string[] {
  const parts = /^git:(.*)#([^#]*)$/s.exec(key)
  if (!parts || basename(parts[1]!) !== '.git') return []
  const [, commonDir, inside] = parts as unknown as [string, string, string]
  const tops = [dirname(commonDir)]
  try {
    for (const name of readdirSync(join(commonDir, 'worktrees'))) {
      try {
        tops.push(dirname(resolve(join(commonDir, 'worktrees', name), readFileSync(join(commonDir, 'worktrees', name, 'gitdir'), 'utf-8').trim())))
      } catch { /* half removed */ }
    }
  } catch { /* no worktrees */ }
  return tops.map(top => join(top, inside)).filter(folder => existsSync(folder)).map(normalizeFolderPath)
}

function folderKey(projectRoot: string): string {
  const path = normalizeFolderPath(projectRoot)
  return process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path
}

function statusFor(projectRoot: string, serverCount: number, hash: string): ProjectMcpStatus {
  if (serverCount === 0) return 'none'
  const data = readApprovals()
  if (data.disabled[folderKey(projectRoot)]) return 'disabled'
  const approved = data.approved[projectMcpApprovalKey(projectRoot)] ?? []
  if (approved.some(a => a.hash === hash)) return 'approved'
  // A worktree of a folder whose servers were kept disabled does not ask again
  const main = mainCheckoutFolder(projectRoot)
  return main && data.disabled[folderKey(main)] ? 'disabled' : 'pending'
}

/** True when the folder's servers may run: approved for exactly what the files declare now. */
export function isProjectMcpApproved(projectRoot: string): boolean {
  return readProjectMcpState(projectRoot).status === 'approved'
}

/** Approve the folder's servers as the files declare them now. Clears Keep disabled. */
export function approveProjectMcp(projectRootInput: string): ProjectMcpState {
  const state = readProjectMcpState(projectRootInput)
  const data = structuredClone(readApprovals())
  delete data.disabled[folderKey(state.projectRoot)]
  const key = projectMcpApprovalKey(state.projectRoot)
  const list = (data.approved[key] ?? []).filter(a => a.hash !== state.hash)
  list.push({ hash: state.hash, at: new Date().toISOString(), folder: state.projectRoot })
  data.approved[key] = list.slice(-MAX_APPROVED_HASHES)
  writeApprovals(data)
  return readProjectMcpState(state.projectRoot)
}

/**
 * Keep disabled: remembered for this folder until the user approves it. Also withdraws an earlier
 * approval of the current contents, so a running server stops at its next call.
 */
export function keepProjectMcpDisabled(projectRootInput: string): ProjectMcpState {
  const state = readProjectMcpState(projectRootInput)
  const data = structuredClone(readApprovals())
  data.disabled[folderKey(state.projectRoot)] = { at: new Date().toISOString() }
  const key = projectMcpApprovalKey(state.projectRoot)
  const list = (data.approved[key] ?? []).filter(a => a.hash !== state.hash)
  if (list.length) data.approved[key] = list
  else delete data.approved[key]
  writeApprovals(data)
  return readProjectMcpState(state.projectRoot)
}

/**
 * The user changed a project file in the app (the editor, or an install into "This project").
 * When the contents before were approved, or declared no server at all, the new contents are
 * approved, so the user's own edits never ask again. A folder waiting for review or kept
 * disabled stays so. Call with the state read before the write.
 */
export function carryProjectMcpApproval(projectRootInput: string, before: Pick<ProjectMcpState, 'hash' | 'status'>): boolean {
  const projectRoot = normalizeFolderPath(projectRootInput)
  const data = readApprovals()
  if (data.disabled[folderKey(projectRoot)]) return false
  const approved = data.approved[projectMcpApprovalKey(projectRoot)] ?? []
  if (before.status !== 'none' && !approved.some(a => a.hash === before.hash)) return false
  const after = readProjectMcpState(projectRoot)
  if (after.servers.length === 0 || after.status === 'approved') return after.status === 'approved'
  approveProjectMcp(projectRoot)
  return true
}

/**
 * When `filePath` is one of the project MCP files, the project folder it belongs to, else null.
 * Only `.nexgile/mcp.json` counts by default: the others are read-only in the app.
 */
export function projectRootOfMcpFile(filePath: string, options: { includeReadOnly?: boolean } = {}): string | null {
  if (!isAbsolute(filePath)) return null
  const path = resolve(filePath)
  for (const kind of PROJECT_MCP_FILES) {
    if (kind.readOnly && !options.includeReadOnly) continue
    const parts = kind.file.split('/')
    let root = path
    let matches = true
    for (let i = parts.length - 1; i >= 0; i--) {
      const base = root.slice(Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')) + 1)
      const same = process.platform === 'win32' || process.platform === 'darwin' ? base.toLowerCase() === parts[i]!.toLowerCase() : base === parts[i]
      if (!same) {
        matches = false
        break
      }
      root = dirname(root)
    }
    if (matches && root !== path && isPathInside(root, path)) return root
  }
  return null
}
