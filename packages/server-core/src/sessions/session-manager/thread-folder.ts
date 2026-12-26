import { existsSync } from 'node:fs'
import type { ManagedSession } from './managed-session'

/**
 * A thread's chat written to from the list of chats, after its worktree went with the resolved thread: the worktree comes
 * back before the agent starts, as with a message in the thread's own pane. Throws when it cannot come back. A folder of
 * another chat that is gone is left to the agent, which says which one it is.
 */
export async function bringBackThreadFolder(managed: { id: string; workingDirectory?: string; workspace: Pick<ManagedSession['workspace'], 'id'> }): Promise<void> {
  if (!managed.workingDirectory || existsSync(managed.workingDirectory)) return
  const { getThreadsService, threadsServiceConfigured } = await import('../../threads/service')
  if (threadsServiceConfigured()) await getThreadsService().chatFolderBack(managed.workspace.id, managed.id)
}
