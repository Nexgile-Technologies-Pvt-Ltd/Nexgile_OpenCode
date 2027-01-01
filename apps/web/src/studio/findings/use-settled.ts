import { useEffect, useState } from 'react'

/** The last words that stood still for a moment, so that not every letter asks the service. */
export function useSettled(words: string, ms = 250): string {
  const [settled, setSettled] = useState(words)
  useEffect(() => {
    if (words === settled) return
    const timer = setTimeout(() => setSettled(words), ms)
    return () => clearTimeout(timer)
  }, [words, settled, ms])
  return settled
}
