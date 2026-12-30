/**
 * One person with two tabs in the same project: what one tab does in a chat of the agent (a question, one that waits, Remove, Cancel, Delete,
 * another title or model), the other tabs of the browser hear at once. The stream of a chat is open only while an answer is written, so a tab
 * whose chat rests would show the old state, and refuse the next question without a word of the answer that is being written.
 *
 * Only ids go from tab to tab. Each tab reads the chat from the platform, with the rights of its own session.
 */

export interface ChatChange {
  orgId: string
  projectId: string
  chatId: string
  /** The chat was deleted: there is nothing to read again. */
  deleted?: boolean
}

export interface ChatTabs {
  tell(change: ChatChange): void
  /** The same from somewhere else than the chat, such as the page **Take over**: the chat that stands open beside it in this tab hears it too. */
  tellAll(change: ChatChange): void
  subscribe(listener: (change: ChatChange) => void): () => void
}

/** The part of a `BroadcastChannel` that this needs. */
export type TabChannel = Pick<BroadcastChannel, 'postMessage' | 'addEventListener'>

export const CHAT_TABS_CHANNEL = 'nexgile-specs-agent-chats'

const isChange = (value: unknown): value is ChatChange => {
  const said = value as ChatChange | null
  return !!said && typeof said.orgId === 'string' && typeof said.projectId === 'string' && typeof said.chatId === 'string'
}

/** `channel`: null in a browser without `BroadcastChannel`, where a tab reads the chat again when somebody looks at it. */
export function createChatTabs(channel: TabChannel | null): ChatTabs {
  const listeners = new Set<(change: ChatChange) => void>()
  channel?.addEventListener('message', (event) => {
    const change: unknown = (event as MessageEvent).data
    if (isChange(change)) for (const listener of [...listeners]) listener(change)
  })
  const tell = (change: ChatChange) => {
    try {
      channel?.postMessage(change)
    } catch {
      // a closed channel: the other tabs read it when somebody looks at them
    }
  }
  return {
    tell,
    tellAll(change) {
      for (const listener of [...listeners]) listener(change)
      tell(change)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let shared: ChatTabs | null = null

/** The tabs of this browser. */
export function chatTabs(): ChatTabs {
  shared ??= createChatTabs(typeof window === 'undefined' || typeof BroadcastChannel !== 'function' ? null : new BroadcastChannel(CHAT_TABS_CHANNEL))
  return shared
}
