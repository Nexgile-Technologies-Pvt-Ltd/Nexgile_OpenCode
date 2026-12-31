/**
 * EAS-3: where a walk (`walk-store.ts`) learns what stands around the thing that is open, for the lists that have no route of their own for it:
 *
 * - `pagedAround`: the list is read again, page by page, as its own page reads it. It is as the list is now, also after a decision.
 * - `handOn` and `handedOn`: the page of the list hands on what it shows, in the history (as `differences/queue.ts` does). For lists that only the
 *   page itself can put in order, as those of the work items with their groups. It is there after a reload, and in no other tab.
 */
import { useMemo, useRef } from 'react'
import type { WalkAround, WalkRef } from './walk-store'

/** So many are known that way. */
const BESIDE = 10
/** Nobody goes through more one after the other. */
const PAGES_MAX = 50

export interface WalkPage<Row> {
  items: readonly Row[]
  nextCursor: string | null
  /** Of all pages. */
  total: number
}

export interface PagedList<Row> {
  read(cursor: string | null): Promise<WalkPage<Row>>
  refOf(row: Row): WalkRef
  /** The order in which the page shows its rows, where it is another one than that of the answers. */
  arrange?(rows: readonly Row[]): readonly Row[]
}

/** What stands around `at` in a list: an item of it, or one that has just left it and stood there (`after`: what came after it then). */
function placeIn(refs: readonly WalkRef[], at: string, after: ReadonlySet<string>): { index: number; isIn: boolean } | null {
  const index = refs.findIndex((ref) => ref.key === at)
  if (index >= 0) return { index, isIn: true }
  const next = refs.findIndex((ref) => after.has(ref.key))
  return next >= 0 ? { index: next, isIn: false } : null
}

export function pagedAround<Row>({ read, refOf, arrange = (rows) => rows }: PagedList<Row>): (at: string) => Promise<WalkAround> {
  /** The list as it was when the thing that is open was in it. */
  let stood: readonly WalkRef[] = []
  return async (at) => {
    const was = stood.findIndex((ref) => ref.key === at)
    const after = new Set(was < 0 ? [] : stood.slice(was + 1).map((ref) => ref.key))
    const rows: Row[] = []
    const known = new Set<string>()
    let refs: readonly WalkRef[] = []
    let [cursor, total]: [string | null, number] = [null, 0]
    let place: ReturnType<typeof placeIn> = null
    for (let page = 0; page < PAGES_MAX; page++) {
      const answer: WalkPage<Row> = await read(cursor)
      // what came or went meanwhile can move a row from one page to the next
      for (const row of answer.items) if (known.size < known.add(refOf(row).key).size) rows.push(row)
      total = answer.total
      refs = arrange(rows).map(refOf)
      place = placeIn(refs, at, after)
      cursor = answer.nextCursor
      if (cursor === null || (place && refs.length > place.index + BESIDE)) break
    }
    // the last one was decided: what is left stands before it. What was never in the list has all of it before itself
    const { index, isIn } = place ?? { index: was < 0 ? 0 : refs.length, isIn: false }
    if (isIn || was < 0) stood = refs
    return { total: cursor === null ? refs.length : Math.max(total, refs.length), ahead: index, isIn, ...beside(refs, index, isIn) }
  }
}

const beside = (refs: readonly WalkRef[], index: number, isIn: boolean) => ({
  previous: refs.slice(Math.max(0, index - BESIDE), index).toReversed(),
  next: refs.slice(index + (isIn ? 1 : 0)).slice(0, BESIDE),
})

const STATE = 'walked'
/** So many are handed on: those around the one that is opened. */
const HANDED_MAX = 1_000
const TITLE_MAX = 200

export interface HandedList {
  refs: readonly WalkRef[]
  /** How many stand before the first of `refs`. */
  from: number
  total: number
}

/** What the entry of the history keeps when `at` is opened from a list that shows `refs`. `of`: these are a part of it that was handed on before. */
export function handOn(refs: readonly WalkRef[], at: string, of: Pick<HandedList, 'from' | 'total'> = { from: 0, total: refs.length }): Record<string, unknown> | undefined {
  const index = refs.findIndex((ref) => ref.key === at)
  if (index < 0 || refs.length < 2) return undefined
  const from = Math.max(0, Math.min(index - HANDED_MAX / 2, refs.length - HANDED_MAX))
  return { [STATE]: { from: of.from + from, total: of.total, refs: refs.slice(from, from + HANDED_MAX).map(({ id, key, title }) => [id, key, Array.from(title).slice(0, TITLE_MAX).join('')]) } }
}

const isSameList = (a: HandedList | null, b: HandedList | null): boolean => a === b || (a !== null && b !== null && a.from === b.from && a.total === b.total && a.refs.length === b.refs.length && a.refs.every((ref, i) => ref.key === b.refs[i]!.key))

/** The list that the page before handed on. It is the same one while the person goes through it, and null once they came to `at` in another way. */
export function useHandedOn(at: string): HandedList | null {
  const last = useRef<HandedList | null>(null)
  return useMemo(() => {
    const now = typeof window === 'undefined' ? null : handedOn(window.history.state, at)
    return (last.current = isSameList(last.current, now) ? last.current : now)
  }, [at])
}

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0

/** The list that the page before handed on, or null. `at` has to be in it. */
export function handedOn(state: unknown, at: string): HandedList | null {
  const kept = (state as Record<string, unknown> | null)?.[STATE] as { from?: unknown; total?: unknown; refs?: unknown } | undefined
  if (!kept || !isCount(kept.from) || !isCount(kept.total) || !Array.isArray(kept.refs) || kept.refs.length > HANDED_MAX || kept.total < kept.from + kept.refs.length) return null
  const refs: WalkRef[] = []
  for (const one of kept.refs as unknown[]) {
    if (!Array.isArray(one) || one.length !== 3 || !one.every((part) => typeof part === 'string')) return null
    const [id, key, title] = one as [string, string, string]
    refs.push({ id, key, title })
  }
  return refs.some((ref) => ref.key === at) ? { refs, from: kept.from, total: kept.total } : null
}

/** `gone`: the keys of those that turned out not to be there any more. */
export function aroundHanded({ refs, from, total }: HandedList, gone: ReadonlySet<string>, at: string): WalkAround {
  const left = refs.filter((ref) => ref.key === at || !gone.has(ref.key))
  const index = left.findIndex((ref) => ref.key === at)
  if (index < 0) return { total: total - (refs.length - left.length), ahead: 0, isIn: false, previous: [], next: [] }
  return { total: total - (refs.length - left.length), ahead: from + index, isIn: true, ...beside(left, index, true) }
}
