/**
 * What stands in a message box is kept by the server, and the page tells it on its way out. When the connection is gone at that moment (somebody changed the
 * person's role: the connection ends, and the page loads again), the server cannot be told. Then the words wait in this tab, and the page that comes puts them
 * back. Only what the server did not confirm is here, only for the same person, and only until the next page has read it.
 */
import type { SessionDraft } from '@nexgile/shared/config'
import { keptOverReload } from './kept-over-reload'

export const DRAFTS_OVER_RELOAD_KEY = 'nexgile:drafts-over-reload'

type Drafts = Record<string, SessionDraft>
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface DraftsOverReload {
  keep(drafts: Iterable<readonly [sessionId: string, draft: SessionDraft]>): void
  /** The server has it, or a newer one. */
  forget(sessionId: string): void
  /** What the page before kept for this person; it is gone from here afterwards. */
  take(): Drafts
}

const withoutFiles = (drafts: Drafts): Drafts =>
  Object.fromEntries(Object.entries(drafts).map(([id, { attachments, ...draft }]) => {
    const light = attachments?.filter(file => !file.content)
    return [id, { ...draft, ...(light?.length ? { attachments: light } : {}) }]
  }))

export function draftsOverReload(member: () => string | undefined, storage?: () => Store): DraftsOverReload {
  const { read, write, take } = keptOverReload<SessionDraft>(DRAFTS_OVER_RELOAD_KEY, member, storage)
  return {
    keep(drafts) {
      const all = { ...read(), ...Object.fromEntries(drafts) }
      // A pasted file can be too large for the tab: then the words go without it
      if (Object.keys(all).length > 0 && !write(all)) write(withoutFiles(all))
    },
    forget(sessionId) {
      const { [sessionId]: known, ...rest } = read()
      if (known) write(rest)
    },
    take,
  }
}
