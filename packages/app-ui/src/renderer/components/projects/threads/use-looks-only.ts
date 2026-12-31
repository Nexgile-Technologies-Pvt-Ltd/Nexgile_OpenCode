import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { useRoleAllows } from '@/host'

/** The thread has a machine of its own, and this person only looks at the workspace: nothing here does anything there. */
export function useLooksOnly(thread: ThreadRecord): boolean {
  const mayWrite = useRoleAllows('threads:sendToThread')
  return !!thread.machine && !mayWrite
}
