/**
 * Of a long project chat only its newest entries are drawn. A workstream that was used for a year has a thousand of them, each
 * with a card or a table, and its page took nine seconds to come when all were drawn at once.
 *
 * Earlier ones are added when the person comes near the top, and what they read stays where it is. The browser's own search finds
 * only what is drawn, and paper has no top to scroll to: both get the whole chat. So does a jump to an entry that is not drawn yet.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { whenPageIsSearched } from '@nexgile/ui/page-search'

/** So many entries are drawn at first, and added at a time. */
export const ENTRIES_PER_STEP = 60

/** So near the top the earlier ones are added, before the person is there. */
const NEAR_TOP = 600

/** How many entries above stay undrawn: `kept` of them, or all but the newest when nobody asked for more yet. Never so many that fewer than a step is left. */
export function entriesAbove(kept: number | null, total: number): number {
  const most = Math.max(0, total - ENTRIES_PER_STEP)
  return kept === null ? most : Math.min(kept, most)
}

/** Scrolls to an entry of the chat and gives it back; null without one. */
export type GoToEntry = (entryId: string, behavior?: ScrollBehavior) => HTMLElement | null

export interface EarlierEntries {
  /** So many entries at the top are not drawn. */
  above: number
  /**
   * Before the page goes to an entry: draws it, and a step of others above it, at once. Whether they were there, so that the page can slide to it.
   * What is drawn on the way there would stop it from sliding, and the person would not arrive.
   */
  drawFor: (index: number) => boolean
}

/** `chatKey` names the chat: another one starts with its newest entries again. */
export function useEarlierEntries(box: RefObject<HTMLElement | null>, chatKey: string, total: number): EarlierEntries {
  const [asked, setAsked] = useState<{ chatKey: string; kept: number } | null>(null)
  const kept = asked?.chatKey === chatKey ? asked.kept : null
  const above = entriesAbove(kept, total)
  const now = useRef({ chatKey, above })
  now.current = { chatKey, above }
  /** The distance from what the person reads to the end, which nothing above it changes. */
  const toEnd = useRef<number | null>(null)

  const draw = useCallback((from: number) => {
    const el = box.current
    toEnd.current = el ? el.scrollHeight - el.scrollTop : null
    setAsked({ chatKey: now.current.chatKey, kept: Math.max(0, from) })
  }, [box])

  // New entries come at the end: what is drawn stays drawn
  useEffect(() => {
    if (kept === null && total > 0) setAsked({ chatKey, kept: entriesAbove(null, total) })
  }, [kept, total, chatKey])

  useLayoutEffect(() => {
    const el = box.current
    if (!el || el.clientHeight === 0) return
    if (toEnd.current !== null) el.scrollTop = el.scrollHeight - toEnd.current
    toEnd.current = null
    // So short that nothing can be scrolled: nobody could ask for more
    if (above > 0 && el.scrollHeight <= el.clientHeight + NEAR_TOP) draw(above - ENTRIES_PER_STEP)
  }, [above, box, draw])

  const isCut = above > 0
  useEffect(() => {
    const el = box.current
    if (!isCut || !el) return
    let next: ReturnType<typeof setTimeout> | undefined
    const step = () => { draw(now.current.above - ENTRIES_PER_STEP) }
    const onScroll = () => { if (el.clientHeight > 0 && el.scrollTop < NEAR_TOP) step() }
    // In steps: a thousand entries at once would hold the page for seconds
    const drawAll = () => {
      step()
      if (now.current.above > 0) next = setTimeout(drawAll, 30)
    }
    const stop = whenPageIsSearched(drawAll)
    const onPrint = () => { flushSync(() => draw(0)) }
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('beforeprint', onPrint)
    return () => {
      stop()
      clearTimeout(next)
      el.removeEventListener('scroll', onScroll)
      window.removeEventListener('beforeprint', onPrint)
    }
  }, [isCut, box, draw])

  const drawFor = useCallback((index: number) => {
    const { above } = now.current
    if (above === 0 || index >= above + ENTRIES_PER_STEP) return true
    flushSync(() => draw(Math.min(above, index - ENTRIES_PER_STEP)))
    return false
  }, [draw])

  return { above, drawFor }
}
