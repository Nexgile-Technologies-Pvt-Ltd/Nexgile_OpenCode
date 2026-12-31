/**
 * Chats of the cloud that go on at the person's computer (CLI-6). The desktop app brings them, asked in a window of a cloud workspace, at the
 * card of a chat that went out, or by a link; the web app opens the desktop app with such a link, and says what to do without one.
 */
import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { ComingChat } from '@nexgile/shared/chat-moves/to-computer'
import { askedChatAtom, chatsToComputerAtom, type AskedChat } from '@/atoms/chats-to-computer'
import type { SessionMeta } from '@/atoms/sessions'
import { PROBLEM_WORDS } from '@/components/chat-to-computer/words'
import { useActiveWorkspace } from '@/context/AppShellContext'
import { useComputerOffered, useRoleAllows } from '@/host'
import { navigate, routes } from '@/lib/navigate'
import { hasMessagesMeta } from '@/utils/session'
import { useChannelAvailable } from './useChannelAvailable'

/** Opens a chat that came, in the window of its workspace. */
export async function openCome({ spaceId, sessionId }: NonNullable<ComingChat['here']>, workspaceId: string | undefined): Promise<void> {
  if (workspaceId === spaceId) navigate(routes.view.allSessions(sessionId))
  else await window.electronAPI.openSessionInNewWindow(spaceId, sessionId)
}

/** Once for each window: what the desktop's engine says, and a word when a chat came or stopped while nobody looked. */
export function useWatchChatsToComputer(): void {
  const { t } = useTranslation()
  const isThere = useChannelAvailable('chatToComputer:getOverview')
  const store = useStore()
  const setOverview = useSetAtom(chatsToComputerAtom)
  const ask = useSetAtom(askedChatAtom)
  const workspaceId = useActiveWorkspace()?.id
  React.useEffect(() => {
    const api = window.electronAPI
    if (!isThere || typeof api?.getChatsToComputer !== 'function') return
    let isOver = false
    const read = () => void api.getChatsToComputer().then(overview => { if (!isOver) setOverview(overview) }, () => {})
    const off = api.onChatsToComputerChanged(overview => {
      const before = store.get(chatsToComputerAtom)
      setOverview(overview)
      for (const coming of overview.coming) {
        const was = before.coming.find(one => one.id === coming.id)
        // Whoever has the question open sees it there
        if (!was || was.step === coming.step || store.get(askedChatAtom)) continue
        const { here } = coming
        if (coming.step === 'done' && here) toast.success(t('chat.toComputer.hereToast', { name: coming.name }), { action: { label: t('chat.toComputer.openIt'), onClick: () => void openCome(here, workspaceId) } })
        else if (coming.step === 'failed') toast.error(t('chat.toComputer.stoppedToast', { name: coming.name }), { description: t(PROBLEM_WORDS[coming.problem ?? 'failed']), action: { label: t('chat.toCloud.look'), onClick: () => ask({ chat: coming.chat }) } })
      }
    })
    read()
    // Turned on or off for the organisation in the meantime
    window.addEventListener('focus', read)
    return () => {
      isOver = true
      off()
      window.removeEventListener('focus', read)
    }
  }, [isThere, setOverview, store, t, ask, workspaceId])
}

/** What "Go on on my computer" asks about for this chat of a cloud workspace; null where it is not offered. */
export function useAskedToComputer(item: Pick<SessionMeta, 'id' | 'hidden' | 'taskSlug' | 'parentSessionId' | 'lastFinalMessageId'> | undefined): AskedChat | null {
  const cloud = useActiveWorkspace()?.cloud
  const { offeredBy } = useAtomValue(chatsToComputerAtom)
  const isOfferedByHost = useComputerOffered()
  // The same two rights that the platform asks for
  const mayStart = useRoleAllows('sessions:create')
  const mayChange = useRoleAllows('git:createWorktree')
  if (!item || !mayStart || !mayChange || item.hidden || item.taskSlug || item.parentSessionId || !hasMessagesMeta(item as SessionMeta)) return null
  if (isOfferedByHost) return { sessionId: item.id }
  return cloud && offeredBy.includes(cloud.orgId) ? { chat: { address: new URL(cloud.apiUrl).origin, organisation: cloud.orgId, workspaceId: cloud.workspaceId, chatId: item.id } } : null
}

export const useAskToComputer = (): ((asked: AskedChat) => void) => useSetAtom(askedChatAtom)
