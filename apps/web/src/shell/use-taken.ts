/**
 * What another page or the address holds for this page, and what is gone once it was read: the words from Home, the token of a link.
 *
 * React may draw a page more than once before it stands there: its code came late, and meanwhile a number in the header changed. All that
 * the first drawing knew is thrown away, so the second one would find nothing. What was taken is kept here until the page stands.
 */
import { useEffect, useState } from 'react'

const held = new Map<string, { value: unknown }>()

/** `name`: what is taken, and for whom. */
export function useTaken<T>(name: string, take: () => T): T {
  const [value] = useState(() => {
    const had = held.get(name) as { value: T } | undefined
    const taken = had ?? { value: take() }
    if (!had) held.set(name, taken)
    return taken.value
  })
  useEffect(() => {
    held.delete(name)
  }, [name])
  return value
}
