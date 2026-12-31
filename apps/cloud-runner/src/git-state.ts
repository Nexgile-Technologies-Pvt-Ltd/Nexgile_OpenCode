/**
 * The branch and the commit that a folder is at (SHW-2), read from git's own files: it is asked with each page that a visitor opens, so no process is
 * started for it. The files are the workspace's, so everything that comes out of them is checked before anybody shows it.
 */
import { readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export interface GitState {
  /** Null: no branch is checked out. */
  branch: string | null
  commit: string
}

const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
/** What git allows in a name of a branch, without what a header or a page could trip over. */
const BRANCH = /^(?!.*(?:\.\.|\/\/|@\{|\.lock(?:\/|$)))[^\s\u0000-\u0020\u007f~^:?*[\\<>"'`]{1,300}$/u
const MOST_BYTES = 4 * 1024 * 1024
const KNOWN_MS = 2_000

const read = (path: string): string | null => {
  try {
    const { size } = statSync(path)
    return size > MOST_BYTES ? null : readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** The folder with `HEAD`, and the one with the branches: they differ in a worktree. */
function gitDirsOf(folder: string): { own: string; common: string } | null {
  for (let at = resolve(folder); ; at = dirname(at)) {
    const dot = join(at, '.git')
    let isFolder: boolean | null = null
    try {
      isFolder = statSync(dot).isDirectory()
    } catch {
      // not here: one further up
    }
    if (isFolder === true) return { own: dot, common: dot }
    if (isFolder === false) {
      const target = /^gitdir: (.+)$/m.exec(read(dot) ?? '')?.[1]?.trim()
      if (!target) return null
      const own = isAbsolute(target) ? target : resolve(at, target)
      const common = read(join(own, 'commondir'))?.trim()
      return { own, common: common ? resolve(own, common) : own }
    }
    if (dirname(at) === at) return null
  }
}

export function gitStateOf(folder: string): GitState | null {
  const dirs = gitDirsOf(folder)
  const head = dirs && read(join(dirs.own, 'HEAD'))?.trim()
  if (!dirs || !head) return null
  if (COMMIT.test(head)) return { branch: null, commit: head }
  const ref = /^ref: (refs\/heads\/(.+))$/.exec(head)
  if (!ref || !BRANCH.test(ref[2]!)) return null
  const loose = read(join(dirs.own, ref[1]!))?.trim() ?? read(join(dirs.common, ref[1]!))?.trim()
  const packed = loose ? null : read(join(dirs.common, 'packed-refs'))?.split('\n').find(line => line.endsWith(` ${ref[1]}`))?.split(' ')[0]
  const commit = loose || packed
  return commit && COMMIT.test(commit) ? { branch: ref[2]!, commit } : null
}

/** The same answer for a moment, for the many requests of one page. */
export function rememberedGitState(now: () => number = Date.now): (folder: string) => GitState | null {
  const known = new Map<string, { at: number; state: GitState | null }>()
  return (folder) => {
    const before = known.get(folder)
    if (before && now() - before.at < KNOWN_MS) return before.state
    const state = gitStateOf(folder)
    if (known.size > 500) known.clear()
    known.set(folder, { at: now(), state })
    return state
  }
}
