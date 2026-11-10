/**
 * Agent ignore files (`.nexgileignore`, the global ignore file and the `agentIgnoreFiles`
 * setting, E6-4) applied to the composer's `#token` context providers.
 *
 * `#folder`, `#repository`, `#git diff` and `#codebase` read files straight from disk in the
 * main process, outside the agent's tools, so the pre-tool-use ignore guard never sees them.
 * Without this, `#folder secret` sent the content of files the agent's own Read, Grep and shell
 * tools refuse. Every provider that lists or reads project files asks `ContextIgnore` first.
 *
 * A path is excluded when the ignore files of any folder it belongs to exclude it: the session's
 * project root (working directory, else the workspace default, as the agent tools use), each of
 * the session's other folders (multi-root) and, for `#folder` / `#repository`, the git repository
 * the target lives in. Files are also checked by their real path, so a symbolic link cannot reach
 * an ignored file under another name.
 */

import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  getAgentIgnoreChecker,
  type AgentIgnoreChecker,
  type AgentIgnoreMatch,
} from '@nexgile/shared/ignore'

export interface ContextIgnore {
  /** False when no ignore file has a pattern: nothing is ever excluded. */
  readonly active: boolean
  /** The ignore match that keeps `absPath` from the model, or null when it may be used (path as written). */
  check(absPath: string, isDir: boolean): AgentIgnoreMatch | null
  /** Like `check`, and also by its real path: use it before reading a file or folder (links). */
  checkRead(absPath: string, isDir: boolean): AgentIgnoreMatch | null
  /** The same rules plus the ignore files of `root` (a repository or folder outside the session folders). */
  withRoot(root: string): ContextIgnore
}

export interface ContextIgnoreInput {
  /** Workspace folder (`<config dir>/workspaces/<slug>`), when the session's workspace is known */
  workspaceRootPath?: string
  /** The session's working directory */
  workingDirectory?: string
  /** Multi-root: the session's other folders */
  additionalDirectories?: string[]
}


function realPathOrNull(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

class CheckerSet implements ContextIgnore {
  constructor(
    private readonly checkers: readonly AgentIgnoreChecker[],
    private readonly build: (root: string) => AgentIgnoreChecker | null,
  ) {}

  get active(): boolean {
    return this.checkers.length > 0
  }

  check(absPath: string, isDir: boolean): AgentIgnoreMatch | null {
    return this.checkers.length === 0 ? null : this.first(absPath, isDir)
  }

  checkRead(absPath: string, isDir: boolean): AgentIgnoreMatch | null {
    if (this.checkers.length === 0) return null
    const direct = this.first(absPath, isDir)
    if (direct) return direct
    // A symbolic link (or a junction on Windows) may point into an ignored folder.
    const real = realPathOrNull(absPath)
    return real && real !== absPath ? this.first(real, isDir) : null
  }

  withRoot(root: string): ContextIgnore {
    const key = resolve(root)
    if (this.checkers.some(checker => checker.projectRoot === key)) return this
    const extra = this.build(key)
    return extra ? new CheckerSet([...this.checkers, extra], this.build) : this
  }

  private first(absPath: string, isDir: boolean): AgentIgnoreMatch | null {
    for (const checker of this.checkers) {
      const match = checker.check(absPath, { isDir })
      if (match) return match
    }
    return null
  }
}

function safeChecker(build: () => AgentIgnoreChecker): AgentIgnoreChecker | null {
  try {
    const checker = build()
    return checker.hasRules ? checker : null
  } catch {
    return null
  }
}

/** The ignore rules for a session's `#token` context. */
export function createContextIgnore(input: ContextIgnoreInput): ContextIgnore {
  const checkers: AgentIgnoreChecker[] = []
  const build = (root: string) => safeChecker(() => getAgentIgnoreChecker({
    projectRoot: root,
    ...(input.workspaceRootPath ? { workspaceRootPath: input.workspaceRootPath } : {}),
  }))
  // The project root exactly as the agent's tools resolve it.
  const main = input.workspaceRootPath
    ? safeChecker(() => getAgentIgnoreChecker({ workspaceRootPath: input.workspaceRootPath, workingDirectory: input.workingDirectory ?? null }))
    : input.workingDirectory ? build(input.workingDirectory) : null
  if (main) checkers.push(main)
  for (const dir of input.additionalDirectories ?? []) {
    if (checkers.some(checker => checker.projectRoot === resolve(dir))) continue
    const extra = build(dir)
    if (extra) checkers.push(extra)
  }
  return new CheckerSet(checkers, build)
}

/** The message shown when a `#token` names something the ignore files exclude. */
export function ignoredTargetMessage(what: string, match: AgentIgnoreMatch): string {
  return `${what} is excluded by ${match.source} (pattern ${match.pattern}), so it was not added. Files the agent ignore files exclude are never sent to the model.`
}

/** The note added under a listing when ignored files were left out. */
export function ignoredFilesNote(count: number): string {
  return `[${count} ${count === 1 ? 'path' : 'paths'} left out: excluded by the agent ignore files]`
}
