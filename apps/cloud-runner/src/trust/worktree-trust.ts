/**
 * Thread worktrees follow their checkout's trust (RUN-05). The engine makes a thread's worktree, and a batch's, in
 * `<config>/worktrees/<name>`, inside the app's own folder, which `isFolderTrusted` counts as trusted. In the cloud
 * that would leave a worktree trusted after its repository was untrusted, so the runner installs this rule with
 * `setConfigFolderTrustRule`: a path inside `<config>/worktrees/<name>` is trusted only while the checkout that
 * worktree belongs to is on the engine's trusted list. Every other path inside the app's folder stays trusted.
 *
 * Which checkout a worktree belongs to is read from Git's two links, and both must agree: the worktree's `.git`
 * file (`gitdir: <checkout>/.git/worktrees/<id>`) and that folder's `gitdir` file pointing back at the worktree's
 * `.git`. Anything else (no `.git` file, a folder that is not a worktree, links that disagree) is not trusted.
 */
import { lstatSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isPathInside, listTrustedFolders, normalizeFolderPath } from '@nexgile/shared/config'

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

/** The rule for `setConfigFolderTrustRule`: worktrees under `<configDir>/worktrees` follow their checkout. */
export function worktreeTrustRule(configDir: string): (target: string) => boolean {
  const base = normalizeFolderPath(join(configDir, 'worktrees'))
  return target => {
    if (!isPathInside(base, target)) return true
    const name = relative(base, target).split(/[\\/]/)[0]
    // The worktrees folder itself holds nothing the engine loads
    if (!name) return true
    const checkout = checkoutOfWorktree(join(base, name))
    if (!checkout) return false
    return listTrustedFolders().some(f => isPathInside(normalizeFolderPath(f.path), checkout))
  }
}
