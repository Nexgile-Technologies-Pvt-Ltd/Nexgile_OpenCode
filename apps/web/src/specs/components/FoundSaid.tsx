/**
 * What a search or a filter left, for somebody who does not see the list change: "3 test cases", or that nothing matches.
 *
 * It is silent when a page opens without a filter, and speaks from the first filter on, also when that is taken away again. While the answer is
 * on its way (`words` null) it keeps what it said, so that nothing is said twice. The line has to stand on the page before its words change:
 * a screen reader does not read a line that arrives with its words in it.
 */
import { useEffect, useRef, useState } from 'react'

export function FoundSaid({ isFiltered, words }: { isFiltered: boolean; words: string | null }) {
  const [said, setSaid] = useState('')
  const hasBegun = useRef(false)
  useEffect(() => {
    if (isFiltered) hasBegun.current = true
    if (hasBegun.current && words !== null) setSaid(words)
  }, [isFiltered, words])
  return <p role="status" className="sr-only" data-found-said="">{said}</p>
}
