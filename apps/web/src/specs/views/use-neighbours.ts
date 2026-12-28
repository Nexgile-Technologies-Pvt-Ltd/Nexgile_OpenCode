import { useEffect, useRef } from 'react'
import { neighboursOf, type Neighbours } from './model/neighbours'

/** `neighboursOf` that remembers what it answered while the item was in the list. */
export function useNeighbours(keys: readonly string[], open: string | null): Neighbours | null {
  const last = useRef<Neighbours | null>(null)
  const now = neighboursOf(keys, open, last.current)
  useEffect(() => {
    if (open === null || keys.includes(open)) last.current = now
  })
  return now
}
