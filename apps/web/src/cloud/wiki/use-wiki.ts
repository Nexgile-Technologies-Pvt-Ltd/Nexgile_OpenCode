/** What the pages of a wiki read from the platform (WIS-3). */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PlatformClient, Wiki, WikiEntry, WikiHit, WikiPage } from '@nexgile/platform-client'
import { onEveryMove } from '../../shell/router'
import { isGone, useAnswer, type Read } from '../use-answer'

export type WikiClient = Pick<PlatformClient, 'call'>

export const useWiki = (client: WikiClient, orgId: string, repositoryId: string): Read<Wiki> =>
  useAnswer(repositoryId, async (signal) => (await client.call('wiki.get', { params: { orgId, repositoryId } }, { signal })).wiki)

export const useWikiPage = (client: WikiClient, orgId: string, repositoryId: string, page: string | null): Read<WikiPage> =>
  useAnswer(page, async (signal) => (await client.call('wiki.page.get', { params: { orgId, repositoryId, page: page! } }, { signal })).page)

/** What the words find, once they are typed; null words ask nothing. */
export const useWikiHits = (client: WikiClient, orgId: string, repositoryId: string, words: string): Read<WikiHit[]> =>
  useAnswer(words === '' ? null : words, async (signal) => (await client.call('wiki.search', { params: { orgId, repositoryId }, query: { q: words } }, { signal })).hits)

export interface OrgWikis {
  settings: { isAutomatic: boolean; monthlyUsd: number }
  version: number
  monthUsd: number
  may: { manage: boolean }
  problem: Wiki['problem']
}
export const useOrgWikis = (client: WikiClient, orgId: string): Read<OrgWikis> =>
  useAnswer(orgId, (signal) => client.call('wiki.org.get', { params: { orgId } }, { signal }))

export interface WikiRows {
  /** Null: not read yet. */
  items: WikiEntry[] | null
  /** They answer other words than the ones asked now. */
  isOther: boolean
  isMore: boolean
  error: unknown
  moreError: unknown
  reading: boolean
  more(): void
  again(): void
}

const FIRST = 50
const MOST_AT_ONCE = 100
/** The repositories with their wikis. Reading again asks for as many as are shown, so that nothing below jumps away. */
export function useWikiRows(client: WikiClient, orgId: string, words: string): WikiRows {
  const [state, setState] = useState<{ words: string; items: WikiEntry[] | null; next: string | null; error: unknown }>({ words, items: null, next: null, error: null })
  const [busy, setBusy] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)
  const running = useRef<AbortController | null>(null)
  const shown = useRef(0)
  shown.current = state.words === words ? (state.items?.length ?? 0) : 0

  const read = useCallback(async (cursor: string | null) => {
    running.current?.abort()
    const stop = (running.current = new AbortController())
    setBusy(true)
    setMoreError(null)
    try {
      const wanted = cursor === null ? Math.max(FIRST, shown.current) : FIRST
      const items: WikiEntry[] = []
      let next: string | null = cursor
      do {
        const answer = await client.call('wiki.list', { params: { orgId }, query: { limit: Math.min(MOST_AT_ONCE, wanted - items.length), ...(next !== null && { cursor: next }), ...(words && { query: words }) } }, { signal: stop.signal })
        if (stop.signal.aborted) return
        items.push(...answer.items)
        next = answer.nextCursor
      } while (next !== null && items.length < wanted)
      setState((last) => ({ words, items: cursor === null ? items : [...(last.items ?? []), ...items.filter(({ repository }) => !last.items?.some((one) => one.repository.id === repository.id))], next, error: null }))
    } catch (error) {
      if (stop.signal.aborted) return
      if (cursor !== null && !isGone(error)) setMoreError(error)
      // what is there stays when it could not be read again
      else setState((last) => (last.items !== null && last.words === words && !isGone(error) ? last : { words, items: isGone(error) ? null : last.words === words ? last.items : null, next: null, error }))
    }
    if (running.current === stop) setBusy(false)
  }, [client, orgId, words])
  useEffect(() => {
    void read(null)
    return () => running.current?.abort()
  }, [read])
  const { items, next, error } = state
  const more = useCallback(() => { if (next !== null && !busy) void read(next) }, [next, busy, read])
  const again = useCallback(() => { if (!busy) void read(null) }, [busy, read])
  return useMemo(() => ({ items, isOther: state.words !== words, isMore: next !== null, error, moreError, reading: busy, more, again }), [items, state.words, words, next, error, moreError, busy, more, again])
}

const onHash = (tell: () => void) => {
  const stop = onEveryMove(tell)
  window.addEventListener('hashchange', tell)
  return () => {
    stop()
    window.removeEventListener('hashchange', tell)
  }
}
/** What stands behind `#` in the address. */
export const useHash = (): string => useSyncExternalStore(onHash, () => window.location.hash, () => '')
