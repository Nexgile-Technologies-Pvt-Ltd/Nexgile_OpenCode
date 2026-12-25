/**
 * The checkout a thread's worktree was made from. The app keeps the worktrees of threads and batches in
 * `<config>/worktrees/<name>`, away from the checkout, and what a person decided for the checkout's folder (its trust,
 * RUN-05; the approval of its `.nexgile/browser.json`) has to reach them.
 *
 * It is read from Git's two links, and both must agree: the worktree's `.git` file
 * (`gitdir: <checkout>/.git/worktrees/<id>`) and that folder's `gitdir` file pointing back at the worktree's `.git`.
 */
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveConfigDir } from './paths.ts'
import { isPathInside, normalizeFolderPath } from './trusted-folders.ts'

/** The checkout the worktree at `root` was made from, or null when Git's links do not say so both ways. */
export function checkoutOfWorktree(root: string): string | null {
  try {
    const dotGit = join(root, '.git')
    const st = lstatSync(dotGit)
    if (!st.isFile()) return null
    const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]
    if (!pointer) return null
    const gitdir = resolve(root, pointer)
    // <checkout>/.git/worktrees/<id>
    const worktrees = dirname(gitdir)
    const commonDir = dirname(worktrees)
    if (!worktrees.endsWith(`${sep}worktrees`) || !commonDir.endsWith(`${sep}.git`)) return null
    const back = readFileSync(join(gitdir, 'gitdir'), 'utf8').trim()
    if (normalizeFolderPath(isAbsolute(back) ? back : resolve(gitdir, back)) !== normalizeFolderPath(dotGit)) return null
    return normalizeFolderPath(dirname(commonDir))
  } catch {
    return null
  }
}

/**
 * The folder of the checkout that `folder`, a worktree in `<config>/worktrees` or a folder inside one, stands for:
 * `<config>/worktrees/thread-shop-1a2b/apps/web` is the checkout's `apps/web`. Null for any other folder.
 */
export function checkoutFolderOf(folder: string): string | null {
  const base = normalizeFolderPath(join(resolveConfigDir(), 'worktrees'))
  const target = normalizeFolderPath(folder)
  if (!isPathInside(base, target)) return null
  const [name, ...inside] = relative(base, target).split(/[\\/]/)
  const checkout = name ? checkoutOfWorktree(join(base, name)) : null
  return checkout ? normalizeFolderPath(join(checkout, ...inside)) : null
}

/**
 * True for a path in a worktree of `<config>/worktrees` that is no longer there: its thread was finished (merged,
 * archived or deleted) and the app removed the folder. A file that is missing there was not deleted by anybody.
 */
export function isInRemovedWorktree(path: string): boolean {
  const base = normalizeFolderPath(join(resolveConfigDir(), 'worktrees'))
  const target = normalizeFolderPath(path)
  if (!isPathInside(base, target)) return false
  const name = relative(base, target).split(/[\\/]/)[0]
  return !!name && !existsSync(join(base, name))
}
