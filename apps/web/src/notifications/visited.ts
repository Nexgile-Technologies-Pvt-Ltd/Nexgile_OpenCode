/**
 * What somebody has opened by another way needs no notice any more (QAL-1). "Ben asked you to review the requirements" is read once
 * the person has the requirements in front of them, whether they came from the inbox, from Home or by a link that a colleague
 * sent. Without this the bell goes on counting what is long done, until nobody looks at it.
 *
 * - The page must be the one that the notice's own link opens: the same path, and everything that the link asks for (`?thread=`).
 *   So a document that is open does not read what somebody wrote in one of its comments: opening that thread does.
 * - Only notices from before the page was opened. One that comes while the page is on the screen of somebody who went for a
 *   coffee stays unread.
 * - After `STAY_MS` in front of the person, so that going past a page reads nothing. The links are looked at then, not at each change of
 *   the list: a long inbox that gets another page is busy enough.
 * - Of the notices that the bell has loaded, and each once: nobody asked for this, so a call that fails says nothing and is not
 *   made again.
 */
import { useEffect } from 'react'
import { onEveryMove } from '../shell/router'
import { serverNow } from '../server-clock'
import { onCommentRead } from '../specs/comments/read-event'
import type { InboxItem, InboxStore } from './inbox-store'

/** How long a page is in front of somebody before its notices count as read. */
export const STAY_MS = 1500

/** Whether `link` opens what `location` shows. */
export function opensThis(link: string | null, location: { pathname: string; search: string }): boolean {
  if (!link) return false
  const [path, query] = link.split('#', 1)[0]!.split('?', 2)
  if (path !== location.pathname) return false
  const has = new URLSearchParams(location.search)
  return [...new URLSearchParams(query)].every(([name, value]) => has.get(name) === value)
}

/** The unread ones that the page opened at `since` (server time) says itself. */
export function readByVisit(items: readonly InboxItem[], since: number, location: { pathname: string; search: string }, linkOf: (item: InboxItem) => string | null): string[] {
  return items.filter((i) => i.readAt === null && Date.parse(i.createdAt) < since && opensThis(linkOf(i), location)).map((i) => i.id)
}

/** The unread ones about a comment thread, once the person has opened it. */
export const readWithThread = (items: readonly InboxItem[], threadId: string): string[] =>
  items.filter((i) => i.readAt === null && i.type.startsWith('specs.comment.') && i.payload.threadId === threadId).map((i) => i.id)

/** Marks the items of the bell read whose page the person has in front of them. `linkOf` stays the same function. */
export function useReadByVisit(store: Pick<InboxStore, 'subscribe' | 'snapshot' | 'markRead'>, linkOf: (item: InboxItem) => string | null): void {
  useEffect(() => {
    let since = serverNow()
    let timer: ReturnType<typeof setTimeout> | undefined
    const tried = new Set<string>()
    const links = new WeakMap<InboxItem, string>()
    const linkOnce = (item: InboxItem) => {
      const link = links.get(item) ?? linkOf(item)
      if (link !== null) links.set(item, link)
      return link
    }
    const read = (ids: readonly string[]) => {
      for (const id of ids) tried.add(id)
      if (ids.length > 0) void store.markRead([...ids], { quiet: true })
    }
    const untried = (ids: readonly string[]) => ids.filter((id) => !tried.has(id))
    const look = () => {
      if (timer !== undefined || document.visibilityState !== 'visible') return
      timer = setTimeout(() => {
        timer = undefined
        read(untried(readByVisit(store.snapshot().items, since, window.location, linkOnce)))
      }, STAY_MS)
    }
    const lookAnew = () => {
      clearTimeout(timer)
      timer = undefined
      look()
    }
    const visit = () => {
      since = serverNow()
      lookAnew()
    }
    look()
    const offs = [
      onEveryMove(visit),
      store.subscribe(look),
      onCommentRead((threadId) => read(threadId ? untried(readWithThread(store.snapshot().items, threadId)) : [])),
    ]
    document.addEventListener('visibilitychange', lookAnew)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', lookAnew)
      for (const off of offs) off()
    }
  }, [store, linkOf])
}
