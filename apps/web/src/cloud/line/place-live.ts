import { useState } from 'react'

/** `words` as they were when `key` got its present value. */
export function useKeptWhile<T>(key: string | number | null, words: T): T {
  const [kept, setKept] = useState({ key, words })
  if (kept.key !== key || (key === null && kept.words !== words)) {
    setKept({ key, words })
    return words
  }
  return kept.words
}
