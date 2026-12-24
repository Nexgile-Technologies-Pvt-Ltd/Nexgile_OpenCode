/**
 * The workspace root takes its trust from its checkouts. A chat in a workspace with several repositories works in the
 * folder that holds them all (bootstrap-workspace.ts), which nobody can trust: only a repository can be. Every command
 * there asked, even after each repository was trusted. The runner installs this rule with `setHostFolderTrustRule`: the
 * root itself, and nothing below it, is trusted while every connected repository is checked out and trusted. One whose
 * clone failed does not count: nothing of it is there, nobody could trust it, and while a sync tries it again it counts.
 */
import { listTrustedFolders, normalizeFolderPath } from '@nexgile/shared/config'

export function workspaceRootTrustRule(workspaceRoot: string, checkouts: () => readonly { path: string; failed?: true }[]): (target: string) => boolean {
  return target => {
    if (target !== normalizeFolderPath(workspaceRoot)) return false
    const connected = checkouts().filter(c => !c.failed)
    if (connected.length === 0) return false
    const trusted = new Set(listTrustedFolders().map(f => normalizeFolderPath(f.path)))
    return connected.every(c => trusted.has(normalizeFolderPath(c.path)))
  }
}
