/**
 * Explorer view (gap analysis E2-2, KR-10): a folder's entries for the code editor's file tree,
 * with the files git ignores marked, and the git status of every changed file under the
 * explorer's folder, keyed by path relative to it so the tree can decorate its rows.
 */

import { readdir, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import {
  WORKBENCH_MAX_DIR_ENTRIES,
  type SourceControlFileStatus,
  type WorkbenchDirEntry,
  type WorkbenchDirListing,
  type WorkbenchExplorerStatus,
  type WorkbenchGitDecoration,
} from '@nexgile/shared/protocol'
import { git } from '../source-control/git-exec'
import { parsePorcelainV2, type ParsedStatus } from '../source-control/status'

/** Explorer reads must stay quick; a slow git just means no decorations this time */
const EXPLORER_GIT_TIMEOUT_MS = 15_000

/** Never listed: git's own folder */
const HIDDEN_NAMES = new Set(['.git'])

/** Names that are not listed in one folder: what the host itself keeps there (a cloud runner's index and code graph). */
const hostEntries = new Map<string, ReadonlySet<string>>()

/** The explorer leaves these entries of `folder` out. Entries of the same names in other folders are listed. */
export function hideExplorerEntries(folder: string, names: readonly string[]): void {
  hostEntries.set(resolve(folder), new Set(names))
}

/** Whether the host itself keeps this entry in `folder` (a normalized path): no folder to work in, so none to offer. */
export function isHostEntry(folder: string, name: string): boolean {
  return hostEntries.get(folder)?.has(name) ?? false
}

function assertFolder(dir: unknown): asserts dir is string {
  if (typeof dir !== 'string' || !dir || !isAbsolute(dir)) throw new Error('A folder path is required')
}

/** Folders first, then files; names in natural order ("file2" before "file10"), case-insensitive. */
export function compareEntries(a: WorkbenchDirEntry, b: WorkbenchDirEntry): number {
  if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
}

/** Names (of entries in `dir`) that git ignores. Empty outside a repository or without git. */
export async function ignoredNames(dir: string, names: string[]): Promise<Set<string>> {
  if (names.length === 0) return new Set()
  // Exit 0: some are ignored; 1: none; 128: not a repository (or git failed)
  const run = await git(dir, ['check-ignore', '-z', '--stdin'], { input: names.join('\0') + '\0', timeoutMs: EXPLORER_GIT_TIMEOUT_MS })
  if (!run.ok) return new Set()
  return new Set(run.stdout.split('\0').filter(Boolean))
}

/** Lists one folder for the explorer tree. */
export async function readExplorerDirectory(dir: string): Promise<WorkbenchDirListing> {
  assertFolder(dir)
  const folder = resolve(dir)
  const raw = await readdir(folder, { withFileTypes: true })
  const kept = hostEntries.get(folder)
  const entries: WorkbenchDirEntry[] = []
  await Promise.all(raw.map(async (entry) => {
    if (HIDDEN_NAMES.has(entry.name) || kept?.has(entry.name)) return
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      entries.push({ name: entry.name, path, kind: 'directory' })
    } else if (entry.isSymbolicLink()) {
      // Show a link as what it points to; a broken link as a file (opening it reports the error)
      const target = await stat(path).catch(() => null)
      entries.push({ name: entry.name, path, kind: target?.isDirectory() ? 'directory' : 'file', isSymlink: true })
    } else {
      entries.push({ name: entry.name, path, kind: 'file' })
    }
  }))
  entries.sort(compareEntries)
  const truncated = entries.length > WORKBENCH_MAX_DIR_ENTRIES
  if (truncated) entries.length = WORKBENCH_MAX_DIR_ENTRIES
  const ignored = await ignoredNames(folder, entries.map(e => e.name))
  for (const entry of entries) if (ignored.has(entry.name)) entry.ignored = true
  return { path: folder, entries, ...(truncated ? { truncated: true } : {}) }
}

/** Which mark wins when a file has several changes (staged and unstaged) */
const DECORATION_RANK: WorkbenchGitDecoration[] = ['conflicted', 'deleted', 'added', 'renamed', 'modified', 'untracked']

function toDecoration(status: SourceControlFileStatus): WorkbenchGitDecoration {
  switch (status) {
    case 'copied': return 'added'
    case 'type-changed': return 'modified'
    default: return status
  }
}

/**
 * The changed files of a parsed status as explorer marks, keyed by path relative to the folder at
 * `prefix` in the repository (`git rev-parse --show-prefix`: '' for the top, else `dir/sub/`).
 * Changes outside that folder are left out. Exported for tests.
 */
export function explorerDecorations(parsed: Pick<ParsedStatus, 'staged' | 'unstaged' | 'conflicts'>, prefix: string): Record<string, WorkbenchGitDecoration> {
  const files: Record<string, WorkbenchGitDecoration> = {}
  const add = (path: string, decoration: WorkbenchGitDecoration) => {
    if (prefix && !path.startsWith(prefix)) return
    const key = path.slice(prefix.length)
    if (!key) return
    const current = files[key]
    if (!current || DECORATION_RANK.indexOf(decoration) < DECORATION_RANK.indexOf(current)) files[key] = decoration
  }
  for (const change of parsed.conflicts) add(change.path, 'conflicted')
  for (const change of parsed.staged) add(change.path, toDecoration(change.status))
  for (const change of parsed.unstaged) add(change.path, toDecoration(change.status))
  return files
}

/** git status of the changed files under `dir`, for the explorer's marks. */
export async function getExplorerStatus(dir: string): Promise<WorkbenchExplorerStatus> {
  assertFolder(dir)
  const folder = resolve(dir)
  if (!(await stat(folder).then(s => s.isDirectory(), () => false))) return { repo: false, reason: 'The folder does not exist' }
  const where = await git(folder, ['rev-parse', '--show-toplevel', '--git-dir', '--show-prefix'], { timeoutMs: EXPLORER_GIT_TIMEOUT_MS })
  if (where.missing) return { repo: false, reason: 'git is not installed' }
  if (!where.ok) return { repo: false }
  const [repoRoot = '', gitDirRaw = '', prefix = ''] = where.stdout.split(/\r?\n/)
  if (!repoRoot) return { repo: false }
  const gitDir = isAbsolute(gitDirRaw) ? gitDirRaw : resolve(folder, gitDirRaw)
  const status = await git(
    folder,
    // --no-optional-locks: a refresh must not take the index lock from a command that is running
    ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'],
    { timeoutMs: EXPLORER_GIT_TIMEOUT_MS },
  )
  if (!status.ok) return { repo: false, reason: status.stderr }
  const parsed = parsePorcelainV2(status.stdout)
  return {
    repo: true,
    repoRoot,
    gitDir,
    branch: parsed.branch,
    files: explorerDecorations(parsed, prefix.trim()),
    ...(parsed.truncated ? { truncated: true } : {}),
  }
}
