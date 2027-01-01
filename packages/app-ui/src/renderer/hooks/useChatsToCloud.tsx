/**
 * Chats of this computer that go on in the cloud (CLI-5). Only the desktop app has it, and only for a chat that is on this
 * computer: in the web app, and in a cloud workspace that the desktop app opened, the chat is in the cloud already.
 */
import * as React from 'react'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { chatsToCloudAtom, chatToCloudPaneAtom, moveOfChat } from '@/atoms/chats-to-cloud'
import type { SessionMeta } from '@/atoms/sessions'
import { useActiveWorkspace } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'
import { hasMessagesMeta } from '@/utils/session'
import { useChannelAvailable } from './useChannelAvailable'
import { PROBLEM_WORDS } from '@/components/chat-to-cloud/words'

/** Once for each window: what the desktop's engine says, and a word when a chat arrived or stopped while nobody looked. */
export function useWatchChatsToCloud(): void {
  const { t } = useTranslation()
  const isThere = useChannelAvailable('chatToCloud:getOverview')
  const store = useStore()
  const setOverview = useSetAtom(chatsToCloudAtom)
  const openPane = useOpenChatToCloud()
  React.useEffect(() => {
    const api = window.electronAPI
    if (!isThere || typeof api?.getChatsToCloud !== 'function') return
    let isOver = false
    const ask = () => void api.getChatsToCloud().then(overview => { if (!isOver) setOverview(overview) }, () => {})
    const off = api.onChatsToCloudChanged(overview => {
      const before = store.get(chatsToCloudAtom)
      setOverview(overview)
      for (const move of overview.moves) {
        const was = before.moves.find(one => one.id === move.id)
        // Whoever has the panel open sees it there
        if (!was || was.step === move.step || store.get(chatToCloudPaneAtom) === move.sessionId) continue
        if (move.step === 'done' && move.url) toast.success(t('chat.toCloud.arrived', { workspace: move.target.workspace }), { action: { label: t('chat.toCloud.openThere'), onClick: () => void api.openUrl(move.url!) } })
        else if (move.step === 'failed') toast.error(t('chat.toCloud.stoppedToast'), { description: t(PROBLEM_WORDS[move.problem ?? 'failed']), action: { label: t('chat.toCloud.look'), onClick: () => openPane(move.sessionId) } })
      }
    })
    ask()
    // Turned on or off for the organisation in the meantime
    window.addEventListener('focus', ask)
    return () => {
      isOver = true
      off()
      window.removeEventListener('focus', ask)
    }
  }, [isThere, setOverview, store, t, openPane])
}

/** Opens the panel beside the chat, and the chat with it. */
export function useOpenChatToCloud(): (sessionId: string) => void {
  const open = useSetAtom(chatToCloudPaneAtom)
  const store = useStore()
  return React.useCallback((sessionId: string) => {
    open(sessionId)
    // The panel stands in the chat's page
    queueMicrotask(() => { if (store.get(chatToCloudPaneAtom) === sessionId) navigate(routes.view.allSessions(sessionId)) })
  }, [open, store])
}

/** Whether this chat can go to the cloud from here. A task and the chats that it started stay together, on this computer. */
export function useCanGoToCloud(item: Pick<SessionMeta, 'id' | 'hidden' | 'taskSlug' | 'parentSessionId' | 'lastFinalMessageId'> | undefined): boolean {
  const overview = useAtomValue(chatsToCloudAtom)
  const workspace = useActiveWorkspace()
  if (!item || !workspace || workspace.cloud) return false
  if (moveOfChat(overview, item.id)) return true
  return overview.isOffered && !item.hidden && !item.taskSlug && !item.parentSessionId && hasMessagesMeta(item as SessionMeta)
}
