/**
 * KNW-1: what somebody typed in the search on top of the tree. The tree shows the names that have it at once; once the person stops for a
 * moment the middle goes to the page of the search (`?q=`), which shows what the files say. Back, a reload and a shared link show it again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { navigateShell } from '../../shell/router'
import type { KnowledgeFilter } from './KnowledgeTree'

/** How long nothing is typed before the files themselves are searched: each search is a page that Back leads to. */
export const SEARCH_AFTER_MS = 500

export interface TreeSearch {
  filter: KnowledgeFilter
  isOpen: boolean
  change(change: Partial<KnowledgeFilter>): void
  setOpen(isOpen: boolean): void
  /** Enter: the files are searched now. */
  searchNow(): void
}

/** `asked`: the words of the page's address, or null on every other page. `hrefOf('')`: the page with no search. `again`: searches the same words. */
export function useTreeSearch(asked: string | null, hrefOf: (text: string) => string, again: () => void): TreeSearch {
  const [filter, setFilter] = useState<KnowledgeFilter>({ text: asked ?? '', only: 'all' })
  const [isOpen, setOpen] = useState(asked !== null)
  /** The words that the address got from here: they are no news when they come back, and more may be typed already. */
  const sent = useRef(asked)
  useEffect(() => {
    if (asked === sent.current) return
    sent.current = asked
    if (asked === null) return
    setFilter((now) => ({ ...now, text: asked }))
    setOpen(true)
  }, [asked])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => stop, [])
  const go = useCallback(
    (typed: string) => {
      stop()
      const text = typed.trim()
      if (text === (asked ?? '')) return
      sent.current = text === '' ? null : text
      // each word of one search is not a page of its own
      navigateShell(hrefOf(text), { replace: asked !== null })
    },
    [asked, hrefOf],
  )
  return {
    filter,
    isOpen,
    change(change) {
      setFilter((now) => ({ ...now, ...change }))
      if (change.text === undefined) return
      stop()
      const { text } = change
      timer.current = setTimeout(() => go(text), SEARCH_AFTER_MS)
    },
    setOpen(isNowOpen) {
      setOpen(isNowOpen)
      if (isNowOpen) return
      setFilter({ text: '', only: 'all' })
      go('')
    },
    searchNow() {
      // a file may have been read since
      if (asked !== null && filter.text.trim() === asked) again()
      else go(filter.text)
    },
  }
}
