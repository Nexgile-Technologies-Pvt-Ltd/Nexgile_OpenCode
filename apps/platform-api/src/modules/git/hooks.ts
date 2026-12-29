/**
 * What other issues plug into Git installations (PLT-05):
 *
 * - `registerRepositoriesRemovedHook(name, hook)`: called when repositories stop being reachable, because an admin
 *   detached the installation, the App was uninstalled on GitHub (`installation.deleted`), or repositories were
 *   removed from it (`installation_repositories.removed`, a sync, `repository.deleted`). PLT-07 registers one that
 *   stops the workspaces using them. The hook runs after the rows are marked removed and committed; one that throws
 *   fails the webhook job (retried with backoff) or is logged by the detach route, so every hook must be safe to
 *   run again with the same repositories.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'

export interface RepositoriesRemoved {
  orgId: string
  installationId: string
  /** Our repository ids, now marked removed. */
  repositoryIds: string[]
  /** When, as their rows have it. */
  removedAt: Date
  /** Who did it in Nexgile; null when it was done at the host, or found by a sync. */
  byUserId: string | null
  reason: 'detached' | 'uninstalled' | 'removed_from_installation' | 'deleted_on_github' | 'sync'
}

export interface RepositoriesRemovedContext {
  db: Db
  log: Logger
}

export type RepositoriesRemovedHook = (event: RepositoriesRemoved, ctx: RepositoriesRemovedContext) => Promise<void>

const HOOKS = new Map<string, RepositoriesRemovedHook>()

/** Register a hook under a unique name. Returns a function that removes it (tests). */
export function registerRepositoriesRemovedHook(name: string, hook: RepositoriesRemovedHook): () => void {
  if (HOOKS.has(name)) throw new Error(`a repositories-removed hook named "${name}" is already registered`)
  HOOKS.set(name, hook)
  return () => {
    if (HOOKS.get(name) === hook) HOOKS.delete(name)
  }
}

/** Runs every hook in registration order (nothing when no repository was removed). */
export async function runRepositoriesRemovedHooks(event: RepositoriesRemoved, ctx: RepositoriesRemovedContext): Promise<void> {
  if (event.repositoryIds.length === 0) return
  for (const [name, hook] of HOOKS) {
    try {
      await hook(event, ctx)
    } catch (err) {
      throw new Error(`repositories-removed hook "${name}" failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
  }
}
