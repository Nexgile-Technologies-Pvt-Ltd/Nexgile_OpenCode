/**
 * The unread badge in a browser (WEB-02): the number of unread sessions of this tab's workspace,
 * as a `(N) ` prefix of the tab's title, kept current by the runner's
 * `sessions:unreadSummaryChanged` push. `refreshBadge` reads the count once and starts listening;
 * `setDockIconWithBadge` (the desktop's drawn dock icon) has nothing to draw on and only refreshes.
 */
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import type { WebHostMethodContext, WebHostMethods } from './types'

interface UnreadSummaryLike {
  totalUnreadSessions?: number
  byWorkspace?: Record<string, number>
}

const PREFIX = /^\(\d+\+?\) /

/** The title with the count in front, or without one at 0 (99+ above 99). */
export function titleWithCount(title: string, count: number): string {
  const bare = title.replace(PREFIX, '')
  if (!Number.isFinite(count) || count <= 0) return bare
  return `(${count > 99 ? '99+' : Math.floor(count)}) ${bare}`
}

function countOf(summary: unknown, workspaceId: string | null): number {
  if (!summary || typeof summary !== 'object') return 0
  const { byWorkspace, totalUnreadSessions } = summary as UnreadSummaryLike
  const forWorkspace = workspaceId ? byWorkspace?.[workspaceId] : undefined
  const count = typeof forWorkspace === 'number' ? forWorkspace : totalUnreadSessions
  return typeof count === 'number' ? count : 0
}

export function badgeMethods(): WebHostMethods {
  let listening = false
  return ({ client, page, workspace, log }: WebHostMethodContext) => {
    const apply = (summary: unknown) => page.setTitle(titleWithCount(page.getTitle(), countOf(summary, workspace.id)))
    const refresh = async () => {
      if (!listening) {
        listening = true
        client.on(RPC_CHANNELS.sessions.UNREAD_SUMMARY_CHANGED, apply)
      }
      try {
        apply(await client.invoke(RPC_CHANNELS.sessions.GET_UNREAD_SUMMARY))
      } catch (error) {
        log('[web-host] Could not read the unread count for the tab title', error)
      }
    }
    return {
      refreshBadge: refresh,
      setDockIconWithBadge: refresh,
    }
  }
}
