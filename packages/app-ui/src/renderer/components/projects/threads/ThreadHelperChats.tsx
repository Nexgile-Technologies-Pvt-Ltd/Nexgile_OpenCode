/**
 * The chats a thread started (its helper sessions, `spawn_session`), in its pane: they belong to the
 * thread, so they are listed here rather than in Recents. Each opens as a chat.
 */

import { useMemo } from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { MessageCircle } from 'lucide-react'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { navigate, routes } from '@/lib/navigate'
import { getSessionTitle, hasUnreadMeta } from '@/utils/session'
import { cn } from '@/lib/utils'

export function ThreadHelperChats({ sessionId }: { sessionId?: string }) {
  const { t } = useTranslation()
  const metas = useAtomValue(sessionMetaMapAtom)
  const helpers = useMemo(() => {
    if (!sessionId) return []
    return [...metas.values()]
      .filter(m => m.parentSessionId === sessionId && !m.hidden)
      .sort((a, b) => (b.lastMessageAt ?? b.createdAt ?? 0) - (a.lastMessageAt ?? a.createdAt ?? 0))
  }, [metas, sessionId])
  if (helpers.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid="thread-helper-chats">
      <span className="text-label-sm font-medium text-tertiary">{t('threads.helperChats.heading')}</span>
      {helpers.map(h => {
        const name = getSessionTitle(h)
        return (
          <button
            key={h.id}
            type="button"
            onClick={() => navigate(routes.view.allSessions(h.id))}
            aria-label={t('threads.helperChats.open', { name })}
            data-testid="thread-helper-chat"
            data-session-id={h.id}
            className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-label text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <MessageCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span className={cn('truncate', hasUnreadMeta(h) && 'font-medium text-foreground')}>{name}</span>
          </button>
        )
      })}
    </div>
  )
}
