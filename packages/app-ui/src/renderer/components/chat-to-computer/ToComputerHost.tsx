/** The question "Go on on my computer" (CLI-6), in the window in which it was asked. Its parts are loaded only then. */
import * as React from 'react'
import { useAtom } from 'jotai'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { askedChatAtom } from '@/atoms/chats-to-computer'
import { computerOfHost } from '@/host'
import { useWatchChatsToComputer } from '@/hooks/useChatsToComputer'

const BringChatDialog = lazyPart(() => import('./BringChatDialog'))

export function ToComputerHost() {
  useWatchChatsToComputer()
  const [asked, ask] = useAtom(askedChatAtom)
  const close = React.useCallback(() => ask(null), [ask])
  if (!asked) return null
  if ('sessionId' in asked) {
    const Question = computerOfHost()?.Question
    return Question ? <Question sessionId={asked.sessionId} onClose={close} /> : null
  }
  return <React.Suspense fallback={null}><BringChatDialog key={asked.chat.chatId} chat={asked.chat} onClose={close} /></React.Suspense>
}
