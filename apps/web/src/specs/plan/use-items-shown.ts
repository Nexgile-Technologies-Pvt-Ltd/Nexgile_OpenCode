import { useEffect, useState, type RefObject } from 'react'

/** The items that a tree of links shows, in the order in which they stand there: the links of what is folded are left out. */
export function useItemsShown(region: RefObject<HTMLElement | null>, isAsked: boolean): readonly string[] {
  const [keys, setKeys] = useState<readonly string[]>([])
  useEffect(() => {
    const element = region.current
    if (!element || !isAsked) return
    const read = () => {
      const links = [...element.querySelectorAll<HTMLElement>('[data-sheet-link^="item:"]')].filter((link) => link.getClientRects().length > 0)
      const now = [...new Set(links.map((link) => link.dataset.sheetLink!.slice('item:'.length)))]
      setKeys((was) => (was.join() === now.join() ? was : now))
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-sheet-link'] })
    return () => observer.disconnect()
  }, [region, isAsked])
  return keys
}
