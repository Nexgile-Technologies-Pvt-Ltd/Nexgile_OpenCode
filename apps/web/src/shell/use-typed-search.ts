import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * The words of a search box whose search stands in the address (or in a store): it searches when the typing stops, and
 * Back and "Clear filters" bring their words into the box. The box's own search that comes back does not: it has lost
 * the space at its end, and the letters that were typed since.
 */
export function useTypedSearch(asked: string, onSearch: (words: string) => void, settleMs = 300): [string, (words: string) => void] {
  const [words, setWords] = useState(asked)
  /** What is searched now, as this box knows it. */
  const known = useRef(asked.trim())
  const latest = useRef(onSearch)
  useEffect(() => {
    latest.current = onSearch
  })
  useEffect(() => {
    if (asked.trim() === known.current) return
    known.current = asked.trim()
    setWords(asked)
  }, [asked])
  // A layout effect: while the next page is fetched, React keeps this one, hidden, and ends only the layout effects of it. A search of the page
  // that the person has left would bring them back to it
  useLayoutEffect(() => {
    if (words.trim() === known.current) return
    const timer = setTimeout(() => {
      known.current = words.trim()
      latest.current(known.current)
    }, settleMs)
    return () => clearTimeout(timer)
  }, [words, settleMs])
  return [words, setWords]
}
