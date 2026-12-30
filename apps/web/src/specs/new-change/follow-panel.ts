/**
 * QAL-1: the agent's panel can show the chat of this page too ("Go on in the chat"), and what is asked or agreed there is about this page:
 * without this it went on to say "The agent made no page" beside the card that the agent had made meanwhile.
 */
import type { AgentChatMessage } from '@nexgile/platform-client'
import { messagesInPanel, streamingAnswer, subscribeToChatStores, type ChatStore } from '../agent/chat/store'
import { stateKey } from './new-change'

export interface PanelChat {
  /** What the panel shows of a chat; null: it shows another one. */
  messages(chatId: string): readonly AgentChatMessage[] | null
  subscribe(listener: () => void): () => void
}

export const panelOf = (orgId: string, projectId: string): PanelChat => ({ messages: (chatId) => messagesInPanel(orgId, projectId, chatId), subscribe: subscribeToChatStores })

/** Reads the page's chat again, once for each thing that came in the panel and is not on the page. Returns what stops it. */
export function followPanel(store: Pick<ChatStore, 'snapshot' | 'subscribe' | 'open'>, panel: PanelChat): () => void {
  let read = ''
  const look = () => {
    const { chatId, messages, opening, busy } = store.snapshot()
    // while the page asks or reads itself it is told anyway
    if (!chatId || opening || busy || streamingAnswer(messages)) return
    const there = panel.messages(chatId)
    if (!there || there.length === 0) return
    const key = stateKey(there)
    if (key === read || key === stateKey(messages)) return
    read = key
    void store.open(chatId)
  }
  const stops = [panel.subscribe(look), store.subscribe(look)]
  look()
  return () => stops.forEach((stop) => stop())
}
