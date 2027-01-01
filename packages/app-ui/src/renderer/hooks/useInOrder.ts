/**
 * Which answers may still be shown. Several readings can be on their way at once: of another project, for other words in a search, or of the same
 * thing once more because the server told a change. They need not answer in the order in which they were asked.
 *
 *   const begin = useInOrder(`${workspaceId}/${slug}`)
 *   const load = useCallback(async () => {
 *     const isToShow = begin()
 *     const next = await read(slug)
 *     if (isToShow()) setState(next)
 *   }, [begin, slug])
 *
 * `of` names what is asked for. An answer about something else than what it names by now is not shown, and neither is one that was asked for before
 * one that is there already. An older one that comes first is shown: on a slow line, where each poll begins before the last one answered, the
 * screen would otherwise never have anything.
 */
import { useCallback, useRef } from 'react'

export interface Order {
  begin(): () => boolean
}

export function newOrder(): Order {
  let asked = 0
  let shown = 0
  return {
    begin: () => {
      const mine = ++asked
      return () => {
        if (mine < shown) return false
        shown = mine
        return true
      }
    },
  }
}

export function useInOrder(of: string): () => () => boolean {
  const now = useRef<{ of: string; order: Order } | null>(null)
  if (now.current?.of !== of) now.current = { of, order: newOrder() }
  return useCallback(() => {
    const { current } = now
    const isNewest = current!.order.begin()
    return () => current === now.current && isNewest()
  }, [])
}
