/**
 * Thread worktrees follow their checkout's trust (RUN-05). The engine makes a thread's worktree, and a batch's, in
 * `<config>/worktrees/<name>`, inside the app's own folder, which `isFolderTrusted` counts as trusted. In the cloud
 * that would leave a worktree trusted after its repository was untrusted, so the runner installs this rule with
 * `setConfigFolderTrustRule`: a path inside `<config>/worktrees/<name>` is trusted only while the checkout that
 * worktree belongs to is on the engine's trusted list. Every other path inside the app's folder stays trusted.
 *
 * Which checkout a worktree belongs to is `checkoutOfWorktree` (packages/shared): Git's two links, which must agree.
 * Anything else (no `.git` file, a folder that is not a worktree, links that disagree) is not trusted.
 */
import { join, relative } from 'node:path'
import { checkoutOfWorktree, isPathInside, listTrustedFolders, normalizeFolderPath } from '@nexgile/shared/config'

export { checkoutOfWorktree }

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
