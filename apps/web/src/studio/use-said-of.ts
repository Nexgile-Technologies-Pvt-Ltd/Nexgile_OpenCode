/** What a box says about the words in it. */
import { useState } from 'react'

/**
 * Something that is said about what stands there now, such as "Write something first": it goes with the first change of `about`, and does not come back with the same words. An effect would
 * do the same, and draw the page a second time for every letter that somebody types.
 */
export function useSaidOf<T>(about: readonly unknown[]): [said: T | null, say: (said: T | null) => void] {
  const [now, setNow] = useState<{ said: T; about: readonly unknown[] } | null>(null)
  const isOld = now !== null && now.about.some((one, at) => !Object.is(one, about[at]))
  if (isOld) setNow(null)
  return [now === null || isOld ? null : now.said, (said) => setNow(said === null ? null : { said, about })]
}
