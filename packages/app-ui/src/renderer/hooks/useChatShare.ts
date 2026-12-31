/** **Share** for one chat of a cloud workspace (SHW-4, docs/cloud/share-a-chat.md). The host knows with whom, so it draws what stands in the panel. */
import * as React from 'react'
import { useSetAtom, useStore } from 'jotai'
import { chatSharePaneAtom } from '@/atoms/chat-share'
import type { SessionMeta } from '@/atoms/sessions'
import { useChatShareOffered } from '@/host'
import { navigate, routes } from '@/lib/navigate'
import { hasMessagesMeta } from '@/utils/session'

/** Whether the person can share this chat from here. One without a message has nothing to read; one that works on its first answer has. */
export function useCanShareChat(item: Pick<SessionMeta, 'id' | 'hidden' | 'isProcessing' | 'messageCount' | 'lastFinalMessageId'> | undefined): boolean {
  const hasWords = !!item && (!!item.isProcessing || !!item.messageCount || hasMessagesMeta(item as SessionMeta))
  return useChatShareOffered(item && !item.hidden && hasWords ? item.id : undefined)
}

/** Opens the panel beside the chat, and the chat with it. */
export function useOpenChatShare(): (sessionId: string) => void {
  const open = useSetAtom(chatSharePaneAtom)
  const store = useStore()
  return React.useCallback((sessionId: string) => {
    open(sessionId)
    // The panel stands in the chat's page
    queueMicrotask(() => { if (store.get(chatSharePaneAtom) === sessionId) navigate(routes.view.allSessions(sessionId)) })
  }, [open, store])
}
