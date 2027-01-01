/** What **Open in VS Code** opens for a thread (SHW-6): its own copy of the project, or the folder that its chat works in. */
import { useAtomValue } from 'jotai'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import type { HostEditorPlace } from '@/host'

export function threadEditorPlace(thread: Pick<ThreadRecord, 'worktree' | 'worktreeRemovedAt' | 'machine'>, chatFolder: string | undefined): HostEditorPlace | null {
  // Its files are on a machine of its own (MCH-2), and the editor runs in the workspace
  if (thread.machine) return null
  // Its copy is gone with the thread: the chat still names it
  if (thread.worktree) return thread.worktreeRemovedAt ? null : { folder: thread.worktree }
  return chatFolder ? { folder: chatFolder } : null
}

export function useThreadEditorPlace(thread: Pick<ThreadRecord, 'worktree' | 'worktreeRemovedAt' | 'machine' | 'sessionId'>): HostEditorPlace | null {
  const metas = useAtomValue(sessionMetaMapAtom)
  return threadEditorPlace(thread, thread.sessionId ? metas.get(thread.sessionId)?.workingDirectory : undefined)
}
