/** Rows that change their places in a list: each one moves from where it stood, so that somebody sees which one went where. Nothing moves for whoever wants that. */
import { useLayoutEffect, useRef, type RefObject } from 'react'

const MOVES_MS = 220

/** `rows`: which children of the list move. Each has a `key`, by which React keeps its element. */
export function useMoves<List extends HTMLElement>(rows: string): RefObject<List> {
  const list = useRef<List>(null)
  const before = useRef(new Map<Element, number>())
  useLayoutEffect(() => {
    if (!list.current) return
    const top = list.current.offsetTop
    const now = new Map([...list.current.querySelectorAll<HTMLElement>(rows)].map((row) => [row, row.offsetTop - top] as const))
    const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const [row, at] of now) {
      const from = before.current.get(row)
      if (from !== undefined && Math.abs(from - at) > 1 && !isCalm) row.animate([{ transform: `translateY(${from - at}px)` }, { transform: 'none' }], { duration: MOVES_MS, easing: 'ease-out' })
    }
    before.current = now
  })
  return list
}
