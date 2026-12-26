/**
 * Bringing one part of a creation into view: a cell of a sheet, a slide of a deck.
 *
 * A sheet draws one tab and only the rows near its scroll position, a deck one slide. Whoever wants to point at a part
 * (a comment chosen in the list of all comments) can't find an element for it, so it asks the renderer, which knows
 * how to get there.
 */
import { useEffect, useRef, type RefObject } from 'react'

const SHOW_PART_EVENT = 'nexgile:show-part'

/** The part: a range of cells ("B2:C4") on the named tab, or a slide by its id. */
export interface PartToShow {
  range?: string
  sheet?: string
  slideId?: string
}

/** Asks the sheet or the deck drawn in `root` to show `part`; nothing happens where neither is drawn. */
export function showPart(root: ParentNode | null, part: PartToShow): void {
  root?.querySelector('[data-sheet-tab], [data-current-slide-id]')?.dispatchEvent(new CustomEvent<PartToShow>(SHOW_PART_EVENT, { detail: part }))
}

/** For the renderer: `show` runs when somebody asks for a part. `drawn` is false while its element is not on the page. */
export function useShowPart(ref: RefObject<HTMLElement | null>, show: (part: PartToShow) => void, drawn = true): void {
  const latest = useRef(show)
  latest.current = show
  useEffect(() => {
    const element = ref.current
    if (!drawn || !element) return
    const onShow = (event: Event) => latest.current((event as CustomEvent<PartToShow>).detail)
    element.addEventListener(SHOW_PART_EVENT, onShow)
    return () => element.removeEventListener(SHOW_PART_EVENT, onShow)
  }, [ref, drawn])
}
