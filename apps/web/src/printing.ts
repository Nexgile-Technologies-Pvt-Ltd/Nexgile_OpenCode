import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { usePageSearch } from '@nexgile/ui/page-search'

/**
 * Whether the page is just put on paper (Ctrl+P, "Save as PDF"). A long list that draws only the rows in view draws all
 * of them meanwhile: paper does not scroll, so what is not drawn is missing on it, with an empty place where it stands.
 */
export function usePrinting(): boolean {
  const [isPrinting, setPrinting] = useState(false)
  useEffect(() => {
    // the browser takes the page as it is when the event's listeners return
    const before = () => {
      flushSync(() => setPrinting(true))
      // the rows that were drawn just now came after the listener below had looked
      writeNamesWhole()
    }
    const after = () => setPrinting(false)
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [])
  return isPrinting
}

/**
 * Whether a list that draws only the rows in view has to draw all of them: on paper, and from the moment in which somebody searches the page
 * with the browser (Ctrl+F), which finds only what is drawn.
 */
export function useWhole(isNeeded = true): boolean {
  const isPrinting = usePrinting()
  const isSearched = usePageSearch(isNeeded)
  return isPrinting || isSearched
}

/** The names that are written whole for the paper: what the screen shows of them, and what stands there now. */
const cutNames = new Map<Text, { shown: string; written: string }>()

/**
 * A long name is cut to some characters with "…" and has the whole of it as its `title` (`nameProps`, `PieceText`). Nobody points at paper,
 * so the whole name stands there. Only a text that is alone in its element is changed, and never its node: React goes on with it.
 */
function writeNamesWhole(): void {
  for (const one of document.querySelectorAll<HTMLElement>('[title]')) {
    const text = one.firstChild
    if (!(text instanceof Text) || text.nextSibling || !text.data.endsWith('…') || cutNames.has(text)) continue
    const whole = one.title.replace(/\s+/g, ' ').trim()
    const shown = text.data.slice(0, -1).replace(/\s+/g, ' ').trim()
    if (whole.length <= shown.length || !whole.startsWith(shown)) continue
    cutNames.set(text, { shown: text.data, written: one.title })
    text.data = one.title
  }
}

function cutNamesAgain(): void {
  // what React has written anew meanwhile is right already
  for (const [text, { shown, written }] of cutNames) if (text.data === written) text.data = shown
  cutNames.clear()
}

/** Long names are whole on the paper of every page. Returns what ends it. */
export function installWholeNames(): () => void {
  window.addEventListener('beforeprint', writeNamesWhole)
  window.addEventListener('afterprint', cutNamesAgain)
  return () => {
    window.removeEventListener('beforeprint', writeNamesWhole)
    window.removeEventListener('afterprint', cutNamesAgain)
  }
}
