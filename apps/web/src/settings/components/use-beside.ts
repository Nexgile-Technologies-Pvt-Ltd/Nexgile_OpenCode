/**
 * Parts of one page that show the same things, each with an answer of its own: whoever changes something tells the others,
 * which read again at once and not only when their turn comes (`use-periodic-refresh.ts`). `of` names what they share, with the
 * organisation that it belongs to.
 */
import { useCallback, useEffect, useRef } from 'react'

type Part = { current: () => void }
const parts = new Map<string, Set<Part>>()

/** `refresh` runs when another part has changed something. The answer tells the others of a change of this part, which reads again by itself. */
export function useBeside(of: string, refresh: () => void): () => void {
  const own = useRef(refresh)
  own.current = refresh
  useEffect(() => {
    const all = parts.get(of) ?? new Set<Part>()
    parts.set(of, all.add(own))
    return () => {
      all.delete(own)
      if (all.size === 0) parts.delete(of)
    }
  }, [of])
  return useCallback(() => {
    for (const part of [...(parts.get(of) ?? [])]) if (part !== own) part.current()
  }, [of])
}
