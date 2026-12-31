/**
 * DOR-3 (#2308): an agent of a workspace can be connected to the platform's own MCP server like any other tool, and start threads there. Such
 * a call says from which thread it comes, so that the platform can end the chain: a thread that a thread started starts no further one
 * (`apps/platform-api/src/mcp/cowork/`). AUT-2: the run of a task says which start it came from too, so that what it changes in Specs does not
 * start its task again (`apps/platform-api/src/cowork/task-triggers/origin.ts`). Only the platform hears it; the calls to any other server carry
 * nothing of ours.
 */
import { OUTSIDE_THREAD_HEADER } from '@nexgile/shared/threads/outside'
import { TASK_START_HEADER } from '@nexgile/shared/threads/task-starts'
import type { ManagedSession } from './managed-session'
import { sessionRuntimeHooks } from './runtime'

type Chat = Pick<ManagedSession, 'id' | 'parentSessionId' | 'triggeredBy'> & { workspace: Pick<ManagedSession['workspace'], 'id'> }

const originOf = (address: string | null | undefined): string | null => (address && URL.canParse(address) ? new URL(address).origin : null)

/** What the calls of this chat to this address carry. A helper's chat counts as the one that it works for. */
export async function headersForPlatform(chat: Chat, url: string, chatOf: (id: string) => Chat | undefined): Promise<Record<string, string>> {
  const platform = originOf(sessionRuntimeHooks.platformAddress?.())
  if (!platform || originOf(url) !== platform) return {}
  const { getThreadsService, threadsServiceConfigured } = await import('../../threads/service')
  const threads = threadsServiceConfigured() ? getThreadsService() : undefined
  const seen = new Set<string>()
  let thread: string | undefined
  let start: string | undefined
  for (let one: Chat | undefined = chat; one && !seen.has(one.id); one = one.parentSessionId ? chatOf(one.parentSessionId) : undefined) {
    seen.add(one.id)
    thread ??= threads?.outsideOf(one.workspace.id, one.id)
    start ??= one.triggeredBy?.startId ?? threads?.startOf(one.workspace.id, one.id)
  }
  return { ...(thread ? { [OUTSIDE_THREAD_HEADER]: thread } : {}), ...(start ? { [TASK_START_HEADER]: start } : {}) }
}
