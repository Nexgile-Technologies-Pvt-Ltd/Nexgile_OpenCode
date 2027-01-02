/**
 * Which graph a folder is answered from. A repository has one graph, whatever number of worktrees and threads work in
 * it: the graph is built from the repository's main checkout, and a worktree's questions read source from the worktree.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from '@nexgile/shared/utils/guarded-fs'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, resolve, sep } from 'node:path'

export interface GraphFolder {
  /** The folder the graph is built from. */
  root: string
  /** The asker's checkout of the same repository: source is read from here, paths are relative to it. */
  view: string
}

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** The checkout `folder` is in: its top folder, and the repository's main checkout when it is a linked worktree. */
export function checkoutOf(folder: string): { top: string; main: string } | null {
  for (let dir = real(folder); ; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    if (existsSync(dotGit)) {
      try {
        if (statSync(dotGit).isDirectory()) return { top: dir, main: dir }
        const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
        const linked = gitDir ? /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(dir, gitDir))?.[1] : undefined
        // A worktree of a bare clone and a submodule have no other checkout to share a graph with
        return { top: dir, main: linked && existsSync(join(linked, '.git')) ? real(linked) : dir }
      } catch {
        return null
      }
    }
    if (dirname(dir) === dir) return null
  }
}

/** Folders that are no project: a drive's root, the home folder and what holds it. */
export function isUnsafeRoot(folder: string, home = homedir()): boolean {
  const path = real(folder)
  const homePath = real(home)
  return parse(path).root === path || path === homePath || homePath.startsWith(path.endsWith(sep) ? path : path + sep)
}

/** The graph of the folder a chat works in; null for a folder that is not a project. */
export function graphFolderOf(folder: string): GraphFolder | null {
  if (!existsSync(folder)) return null
  const checkout = checkoutOf(folder)
  const found = checkout ? { root: checkout.main, view: checkout.top } : { root: real(folder), view: real(folder) }
  return isUnsafeRoot(found.root) || isUnsafeRoot(found.view) ? null : found
}

/** The name of a graph's folder in the store: readable, and different for every root. */
export function storeName(root: string): string {
  const name = basename(root).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 40) || 'project'
  return `${name}-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`
}
