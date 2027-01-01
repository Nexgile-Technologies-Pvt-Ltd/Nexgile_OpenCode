import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { giveListRoom } from './list-room'

/**
 * Keeps an open list where it has room (`list-room.ts`): when it opens, when it has other choices, and when the window changes.
 *
 * @param active for a list whose focus stays in a field: the choice at which the arrow keys are. It is kept in sight, which the browser does only for what has the
 * focus itself
 */
export function useListRoom(list: RefObject<HTMLElement | null>, isOpen: boolean, active?: number): void {
  const isAbove = useRef(false)
  useLayoutEffect(() => {
    isAbove.current = isOpen && list.current !== null && giveListRoom(list.current, isAbove.current)
  })
  useEffect(() => {
    if (!isOpen) return
    const again = () => { if (list.current) isAbove.current = giveListRoom(list.current) }
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [isOpen, list])
  useChoiceInSight(list, isOpen ? active : undefined)
}

/** Keeps the choice at which the arrow keys are (`aria-selected`) in sight, in a list whose focus stays in a field. */
export function useChoiceInSight(list: RefObject<HTMLElement | null>, active: number | undefined): void {
  useEffect(() => {
    if (active !== undefined) list.current?.querySelector('[role="option"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, list])
}
