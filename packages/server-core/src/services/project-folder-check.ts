/**
 * "Before you start" for a project folder (New project form, PRJ-01).
 *
 * Runs where the workspace lives, so a remote workspace checks the folder on its own
 * server: the folder must exist, be a folder and be listable, and when it sits inside a
 * Git repository, `git` must run there. Folder problems block Create; Git problems are
 * reported but do not (a project needs no Git to answer questions).
 */

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { expandPath } from '@nexgile/shared/utils'
import type { ProjectFolderCheck, ProjectFolderProblem } from '@nexgile/shared/projects/types'

const GIT_TIMEOUT_MS = 5_000

export interface GitProbeResult {
  /** `git` could not be started at all (not installed, not on PATH). */
  unavailable: boolean
  ok: boolean
  stderr: string
}

export type GitProbe = (dir: string) => Promise<GitProbeResult>

/** `git -C dir rev-parse --is-inside-work-tree`, telling "no git" apart from "git refused". */
export const probeGit: GitProbe = (dir) =>
  new Promise((done) => {
    execFile(
      programOnPath('git'),
      ['-C', dir, 'rev-parse', '--is-inside-work-tree'],
      { timeout: GIT_TIMEOUT_MS, windowsHide: true },
      (error, _stdout, stderr) => {
        if (!error) return done({ unavailable: false, ok: true, stderr: '' })
        const code = (error as NodeJS.ErrnoException).code
        done({
          unavailable: code === 'ENOENT',
          ok: false,
          stderr: String(stderr).trim() || error.message,
        })
      },
    )
  })

/** The nearest folder at or above `dir` holding a `.git` entry (folder, or file for worktrees). */
export function findGitRoot(dir: string): string | null {
  let current = resolve(dir)
  for (;;) {
    if (existsSync(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

export async function checkProjectFolder(rawPath: string, gitProbe: GitProbe = probeGit): Promise<ProjectFolderCheck> {
  const trimmed = (rawPath ?? '').trim()
  const path = trimmed ? expandPath(trimmed) : ''
  const problems: ProjectFolderProblem[] = []
  const result = (readable: boolean, isGitRepository: boolean): ProjectFolderCheck => ({
    path,
    readable,
    isGitRepository,
    problems,
    checkedAt: Date.now(),
  })

  // A relative path would resolve against the server's cwd, which means nothing to the user.
  const fromHome = trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')
  if (!path || (!fromHome && !isAbsolute(trimmed)) || !isAbsolute(path)) {
    problems.push({ code: 'not-absolute' })
    return result(false, false)
  }

  let isDirectory: boolean
  try {
    isDirectory = statSync(path).isDirectory()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    problems.push(code === 'ENOENT' || code === 'ENOTDIR'
      ? { code: 'missing' }
      : { code: 'not-readable', detail: (error as Error).message })
    return result(false, false)
  }
  if (!isDirectory) {
    problems.push({ code: 'not-directory' })
    return result(false, false)
  }

  try {
    readdirSync(path)
  } catch (error) {
    problems.push({ code: 'not-readable', detail: (error as Error).message })
    return result(false, false)
  }

  const isGitRepository = findGitRoot(path) !== null
  if (isGitRepository) {
    const git = await gitProbe(path)
    if (git.unavailable) problems.push({ code: 'git-unavailable' })
    else if (!git.ok) problems.push({ code: 'git-error', detail: git.stderr })
  }
  return result(true, isGitRepository)
}

/** True when the check found a problem that must be fixed before Create. */
export function folderCheckBlocksCreate(check: ProjectFolderCheck): boolean {
  return !check.readable
}
