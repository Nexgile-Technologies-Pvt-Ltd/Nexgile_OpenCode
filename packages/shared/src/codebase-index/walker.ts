/**
 * Lists the files of a workspace folder that belong in the codebase index.
 *
 * The whole folder is listed first, by name: without VCS and dependency folders, symbolic links and what a
 * `.gitignore` at any level (with negation, as git does), a `.ignore` (what the searches leave out: a cloud workspace names
 * its own copies of the repositories there) or `.git/info/exclude` names. `RepositoryRules`
 * (repository-rules.ts) then says from that list which files are the repository's own code; only those use up the
 * index's room. When there is not room for all of them, the project's areas come first (`areas`). In a folder that holds
 * nothing but a commit's files (the hosted index's worktree) no `.gitignore` is read: what is committed is the
 * repository's, whatever a `.gitignore` says, and platform-api counts the same files from the host's list.
 */

import { giveWay } from '../utils/give-way.ts'
import { readdir, readFile, stat } from '../utils/guarded-fs-promises.ts'
import { join } from 'node:path'
import ignore from 'ignore'
import { byArea } from './areas.ts'
import { ALWAYS_SKIPPED_DIRS, canBeMember } from './file-rules.ts'
import type { Members } from './members.ts'
import { NO_CODE_RULES, RepositoryRules, RULE_FILE_MAX_BYTES, ruleFilesOf, type CodeRules, type RuleFile } from './repository-rules.ts'
import { readProjectFile } from '../agent/core/project-files.ts'

export { ALWAYS_SKIPPED_DIRS, INDEXED_FILE_MAX_BYTES, isAlwaysSkippedDir, isIndexableFileName, isIndexedPath } from './file-rules.ts'

type Ignore = ReturnType<typeof ignore>

export interface WalkLimits {
  /** The index takes at most this many files (it reports itself as truncated). */
  maxFiles: number
  /** Skip files larger than this; null for the limit of each file's type (`indexedMaxBytes`). */
  maxFileBytes: number | null
  /** Stop descending after this many folders. */
  maxDirs: number
  /** Stop listing after this many files of any kind. */
  maxListed: number
}

export const DEFAULT_WALK_LIMITS: WalkLimits = {
  maxFiles: 20_000,
  maxFileBytes: null,
  maxDirs: 50_000,
  maxListed: 500_000,
}

export interface WalkedFile {
  /** Path relative to the root, with forward slashes. */
  rel: string
  size: number
  mtimeMs: number
}

export interface WalkResult {
  /** The files that belong in the index, in the order in which it takes them. */
  paths: string[]
  /** Files that their folder, their name or the attributes say a tool wrote. */
  generated: string[]
  /** Relative folder paths that can hold such a file ('' is the root). */
  dirs: string[]
  /** More files or folders than the listing takes: some are not in `paths`. */
  truncated: boolean
  /** What the folder's list, its rule files and the project's choices say of each path. */
  rules: RepositoryRules
}

/** The files whose rules a local folder's index follows, the later over the earlier (`.ignore` as ripgrep reads it). */
export const LOCAL_IGNORE_FILES: readonly string[] = ['.gitignore', '.ignore', '.nexgileignore']

interface IgnoreLayer {
  /** Relative folder the rules apply to ('' for root). */
  base: string
  ig: Ignore
}

/**
 * The ignore rules of a folder tree, loaded lazily per folder and cached. Rules of deeper
 * `.gitignore` files override shallower ones, like git.
 */
export class IgnoreRules {
  private readonly layers = new Map<string, IgnoreLayer | null>()

  constructor(private readonly root: string) {}

  /** Forget cached rules (after a `.gitignore` changed). */
  clear(): void {
    this.layers.clear()
  }

  private async layerFor(dirRel: string): Promise<IgnoreLayer | null> {
    if (this.layers.has(dirRel)) return this.layers.get(dirRel) ?? null
    const contents: string[] = []
    const abs = dirRel ? join(this.root, dirRel) : this.root
    for (const name of LOCAL_IGNORE_FILES) {
      try {
        contents.push((await readProjectFile(join(abs, name))).toString('utf8'))
      } catch {
        // no such file
      }
    }
    if (!dirRel) {
      try {
        contents.push(await readFile(join(this.root, '.git', 'info', 'exclude'), 'utf8'))
      } catch {
        // not a git checkout, or no excludes
      }
    }
    const layer = contents.length > 0 ? { base: dirRel, ig: ignore().add(contents.join('\n')) } : null
    this.layers.set(dirRel, layer)
    return layer
  }

  /** Ancestor folders of a relative path, root first ('' then 'a' then 'a/b'). */
  private static ancestors(relPath: string): string[] {
    const parts = relPath.split('/')
    parts.pop()
    const out = ['']
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      out.push(acc)
    }
    return out
  }

  /**
   * Whether a path is ignored. Checks the always-skipped folders along the path and the
   * `.gitignore` rules of every ancestor folder.
   */
  async isIgnored(relPath: string, isDir: boolean): Promise<boolean> {
    if (!relPath) return false
    const parts = relPath.split('/')
    if (parts.some((part, i) => (i < parts.length - 1 || isDir) && ALWAYS_SKIPPED_DIRS.has(part))) return true
    // A path inside an ignored folder is ignored (git does not look inside it)
    let acc = ''
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i]!
      if (await this.matches(acc, true)) return true
    }
    return this.matches(relPath, isDir)
  }

  /** The rules' verdict for one path, without looking at its parents. */
  async matches(relPath: string, isDir: boolean): Promise<boolean> {
    let ignored = false
    for (const dir of IgnoreRules.ancestors(relPath)) {
      const layer = await this.layerFor(dir)
      if (!layer) continue
      const sub = layer.base ? relPath.slice(layer.base.length + 1) : relPath
      const result = layer.ig.test(isDir ? `${sub}/` : sub)
      if (result.ignored) ignored = true
      else if (result.unignored) ignored = false
    }
    return ignored
  }
}

/** Every file and folder below `root`, breadth first; what is ignored is never entered. */
async function listTree(root: string, ignores: IgnoreRules | null, limits: WalkLimits): Promise<{ files: string[]; dirs: string[]; truncated: boolean }> {
  const files: string[] = []
  const dirs: string[] = []
  let queue = ['']
  while (queue.length > 0) {
    const next: string[] = []
    for (const dirRel of queue) {
      if (dirs.length >= limits.maxDirs) return { files, dirs, truncated: true }
      dirs.push(dirRel)
      if (dirs.length % 100 === 0) await giveWay()
      let entries: import('node:fs').Dirent[]
      try {
        entries = await readdir(dirRel ? join(root, dirRel) : root, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (ALWAYS_SKIPPED_DIRS.has(entry.name) || (ignores && await ignores.matches(rel, true))) continue
          next.push(rel)
        } else if (entry.isFile()) {
          if (ignores && await ignores.matches(rel, false)) continue
          if (files.length >= limits.maxListed) return { files, dirs, truncated: true }
          files.push(rel)
        }
      }
    }
    queue = next
  }
  return { files, dirs, truncated: false }
}

/** The rule files among `files` with their texts; one that is too large or vanished is left out. */
async function readRuleFiles(root: string, files: readonly string[]): Promise<RuleFile[]> {
  const out: RuleFile[] = []
  for (const path of ruleFilesOf(files)) {
    try {
      const bytes = await readProjectFile(join(root, path))
      if (bytes.length <= RULE_FILE_MAX_BYTES) out.push({ path, text: bytes.toString('utf8') })
    } catch {
      // vanished meanwhile
    }
  }
  return out
}

const YIELD_EVERY = 5_000

/**
 * The files of `root` that belong in the index, by their names: those of `areas` first, in the order of the areas, then
 * the ones nearest the root. `ignores` is null for a folder that holds a commit's files only. `codeRules` are the
 * project's choices. The files whose names do not say what they are are looked at, and `members` keeps which of them are
 * mainframe code. How many of them the index takes, and which are too large, it finds out itself (`walkedFile`).
 */
export async function walkIndexableFiles(
  root: string,
  ignores: IgnoreRules | null,
  limits: Partial<WalkLimits> = {},
  codeRules: CodeRules = NO_CODE_RULES,
  areas: readonly string[] = [],
  members?: Members,
): Promise<WalkResult> {
  const max = { ...DEFAULT_WALK_LIMITS, ...limits }
  const tree = await listTree(root, ignores, max)
  const rules = new RepositoryRules({ files: tree.files, ruleFiles: await readRuleFiles(root, tree.files), rules: codeRules, ...(members ? { content: members } : {}), ...(max.maxFileBytes === null ? {} : { maxBytes: max.maxFileBytes }) })
  members?.keepOnly(new Set(tree.files))
  const paths: string[] = []
  const generated: string[] = []
  let seen = 0
  for (const rel of tree.files) {
    if (++seen % YIELD_EVERY === 0) await giveWay()
    if (members && canBeMember(rel) && rules.asksContent(rel)) await members.look(rel, codeRules.plainFiles ? undefined : codeRules.codePage)
    const { verdict } = rules.verdict(rel, null)
    if (verdict === 'indexed') paths.push(rel)
    else if (verdict === 'generated') generated.push(rel)
  }
  return {
    paths: areas.length > 0 ? byArea(paths, areas) : paths,
    generated,
    dirs: tree.dirs.filter(dir => !dir || !rules.leavesOutFolder(dir)),
    truncated: tree.truncated,
    rules,
  }
}

/** The file at `rel` as it is now; null when it is gone or larger than the index reads. */
export async function walkedFile(root: string, rel: string, maxBytes: number): Promise<WalkedFile | null> {
  try {
    const info = await stat(join(root, rel))
    return info.size > maxBytes ? null : { rel, size: info.size, mtimeMs: info.mtimeMs }
  } catch {
    return null
  }
}

/** Whether a buffer looks like text (no NUL bytes in its first 8 KB). */
export function looksLikeText(buffer: Buffer): boolean {
  const n = Math.min(buffer.length, 8192)
  for (let i = 0; i < n; i++) if (buffer[i] === 0) return false
  return true
}
