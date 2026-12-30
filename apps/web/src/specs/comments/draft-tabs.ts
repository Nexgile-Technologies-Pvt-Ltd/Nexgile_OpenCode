/**
 * A tab that the browser copied begins with the drafts of the one it was copied from (`sessionStorage` is copied too). When a comment is sent in
 * one of them, the other still offers the same words, and they are easily sent twice. So the tab that sends says which draft it was, and the
 * others forget that draft while it still has the same words. The words stay in this browser and are the person's own.
 */

export interface SentDraft {
  key: string
  text: string
}

export interface DraftTabs {
  tell(sent: SentDraft): void
  subscribe(listener: (sent: SentDraft) => void): () => void
}

export const DRAFT_TABS_CHANNEL = 'nexgile-comment-drafts'

const isSent = (value: unknown): value is SentDraft => {
  const said = value as SentDraft | null
  return !!said && typeof said.key === 'string' && typeof said.text === 'string'
}

/** `forget`: takes the draft out of this tab's storage, before the boxes hear of it. */
export function createDraftTabs(channel: Pick<BroadcastChannel, 'postMessage' | 'addEventListener'> | null, forget: (sent: SentDraft) => void): DraftTabs {
  const listeners = new Set<(sent: SentDraft) => void>()
  channel?.addEventListener('message', (event) => {
    const sent: unknown = (event as MessageEvent).data
    if (!isSent(sent)) return
    forget(sent)
    for (const listener of [...listeners]) listener(sent)
  })
  return {
    tell(sent) {
      try {
        channel?.postMessage(sent)
      } catch {
        // a closed channel: the copied tab offers the words again, as a tab of another browser would
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function forgetIn(storage: Pick<Storage, 'getItem' | 'removeItem'> | null): (sent: SentDraft) => void {
  return ({ key, text }) => {
    try {
      if (storage?.getItem(key) === text) storage.removeItem(key)
    } catch {
      // a storage that refuses holds nothing to forget
    }
  }
}
