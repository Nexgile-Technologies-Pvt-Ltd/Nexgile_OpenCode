/**
 * EAS-3: who went on from one to the next comes back to the list at the last one that was open, not at the one that they had pressed there.
 * It is known until another page is opened, and only in this tab.
 */
import { useEffect, useRef } from 'react'
import { letPlaceGo } from '../../../shell/kept-place'
import { isBusyElsewhere } from '../../../shell/page-heading'
import { currentPath, normalisePath } from '../../../shell/router'
import type { WalkAround } from './walk-store'

export interface LastRead {
  /** The address of the list. */
  list: string
  key: string
  /** What stood around it, the next ones first; null while that was not known. */
  place: WalkAround | null
}

let last: LastRead | null = null
/** For the tests. */
export const lastRead = (): LastRead | null => last

/** The page of one thing of a list tells what is open. When it closes for something else than the list, it is forgotten. */
export function useNoteRead(list: string, key: string, place: WalkAround | null): void {
  const mine = useRef<LastRead | null>(null)
  useEffect(() => void (last = mine.current = { list, key, place }), [list, key, place])
  useEffect(() => () => {
    const left = mine.current
    // after the address has changed and the next page has been drawn
    queueMicrotask(() => {
      if (last === left && currentPath() !== normalisePath(list)) last = null
    })
  }, [list])
}

/** Whoever comes back from farther down, such as from the end of 5,000, finds the list as it begins: reading it all takes longer than finding the place again. */
export const FARTHEST = 1_000
const isNear = ({ place }: LastRead) => (place?.ahead ?? 0) < FARTHEST

/** How many rows a list reads at first, so that what was read last is among them. */
export const rowsToLastRead = (list: string): number => (last?.list === list && isNear(last) ? (last.place?.ahead ?? 0) + 1 : 0)

/** The row to stand at: that of the last one; when it has left the list, the one that took its place. `isAll`: there are no more rows. Null: not read yet. */
export function rowOf({ key, place }: Pick<LastRead, 'key' | 'place'>, rows: readonly string[], isAll: boolean): string | null {
  if (rows.includes(key)) return key
  if (!isAll && place?.isIn !== false) return null
  const near = [...(place?.next ?? []), ...(place?.previous ?? [])].find((ref) => rows.includes(ref.key))
  return near?.key ?? (isAll ? (rows.at(-1) ?? null) : null)
}

export interface StandProps {
  /** The address of this list. */
  list: string
  /** The keys of its rows, as they are shown; null while they are read. */
  rows: readonly string[] | null
  hasMore: boolean
  onMore?(): void
  /** The link of a row. */
  linkOf(key: string): HTMLElement | null
}

export function useStandAtLastRead({ list, rows, hasMore, onMore, linkOf }: StandProps): void {
  const wanted = useRef<LastRead | null | undefined>(undefined)
  if (wanted.current === undefined) wanted.current = last?.list === list && isNear(last) ? last : null
  useEffect(() => {
    if (!wanted.current || rows === null) return
    const row = rowOf(wanted.current, rows, !hasMore)
    if (row === null && hasMore && onMore) return onMore()
    wanted.current = null
    last = null
    const link = row === null ? null : linkOf(row)
    if (!link) return
    letPlaceGo()
    link.scrollIntoView({ block: 'center' })
    if (!isBusyElsewhere(link)) link.focus({ preventScroll: true })
  })
}
