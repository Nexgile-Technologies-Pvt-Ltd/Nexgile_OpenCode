/** Which lines of the page somebody marked, and the keys that lead through a whole review (PRQ-5). */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import type { PullRequestFile } from '@nexgile/platform-client'
import type { Spot } from '../address'
import type { Differences } from '../differences'
import { bringTo, type Picked } from '../DifferenceView'
import { changeBeside, linesOf, type Lines } from './marking'

export interface InFile {
  /** The place of the file on the page. */
  index: number
  path: string
}
export interface Marks extends InFile {
  lines: Lines
}

export interface MarkingOptions {
  all: Differences | null
  files: readonly PullRequestFile[]
  /** The places of the files in the order in which the page shows them. */
  order: readonly number[]
  isOpen(index: number): boolean
  /** The lines that the address names, and where the page has their file. */
  spot: Spot | null
  spotIndex: number
  /** Rises when somebody follows a link again. */
  turn: number
  /** What has the files in it. */
  place: RefObject<HTMLElement | null>
}
export interface Marking {
  picked: (InFile & { picked: Picked }) | null
  /** The lines that are marked now, by whoever: what a comment or a question is about. */
  marks: Marks | null
  /** Somebody marked something since they followed the last link: the address does not say any more what is marked. */
  isOver: boolean
  pick(index: number, picked: Picked): void
  /** To the next change or the one before, over the end of a file. False: there is none. */
  goToChange(by: 1 | -1): boolean
  goToFile(by: 1 | -1): boolean
  /** Nothing is marked any more, also not what the address names. So it is when somebody goes on to another file. */
  clear(): void
  /** The focus goes back to the marked lines. */
  back(): void
}

const NOWHERE = -1
/** What takes the letters itself. */
export const WRITES = 'textarea, select, input:not([type="checkbox"]), [contenteditable], [data-panel]'
/** The file that has the focus, by its place on the page. */
const focused = (): number => {
  const card = document.activeElement?.closest<HTMLElement>('[data-file]')
  const id = /^file-(\d+)$/.exec(card?.id ?? '')?.[1]
  return id === undefined ? NOWHERE : Number(id)
}
export const cardOf = (index: number): HTMLElement | null => document.getElementById(`file-${index}`)
export function focusFile(index: number): boolean {
  const card = cardOf(index)
  if (!card) return false
  card.querySelector<HTMLElement>('[data-toggle]')?.focus({ preventScroll: true })
  bringTo(card, 'start')
  return true
}

export function useMarking({ all, files, order, isOpen, spot, spotIndex, turn, place }: MarkingOptions): Marking {
  const [picked, setPicked] = useState<Marking['picked']>(null)
  // a link leads somewhere else: what was marked before is over
  useEffect(() => setPicked(null), [spot, turn])
  const marks = useMemo((): Marks | null => {
    if (picked) return picked.index === NOWHERE ? null : { index: picked.index, path: picked.path, lines: linesOf(picked.picked) }
    return spot?.lines && spotIndex >= 0 ? { index: spotIndex, path: spot.path, lines: spot.lines } : null
  }, [picked, spot, spotIndex])
  /** Somebody goes to a file whose lines are not here yet. */
  const [goal, setGoal] = useState<{ index: number; by: 1 | -1 } | null>(null)
  const now = useRef({ all, files, order, isOpen, picked, marks })
  now.current = { all, files, order, isOpen, picked, marks }

  const pick = useCallback((index: number, next: Picked) => {
    const file = now.current.files[index]
    if (!file) return
    setGoal(null)
    setPicked({ index, path: file.path, picked: next })
  }, [])
  const clear = useCallback(() => setPicked({ index: NOWHERE, path: '', picked: { side: 'new', anchor: 0, active: 0, by: 'quiet' } }), [])
  const whereNow = (): number => { const at = focused(); return at >= 0 ? at : now.current.marks?.index ?? NOWHERE }
  /** The places before or behind this one, the nearest first. */
  const beside = (from: number, by: 1 | -1): number[] => {
    const { order } = now.current
    const at = order.indexOf(from)
    if (at < 0) return by === 1 ? [...order] : []
    return by === 1 ? order.slice(at + 1) : order.slice(0, at).reverse()
  }
  const goToChange = useCallback((by: 1 | -1): boolean => {
    const { all, marks, picked, files, isOpen } = now.current
    const from = whereNow()
    const hunksOf = (index: number) => { const found = all?.of(index); return found?.state === 'there' ? found.hunks ?? [] : null }
    const here = from >= 0 && isOpen(from) ? hunksOf(from) : null
    if (here) {
      const at = marks?.index === from ? (picked?.picked ?? { side: marks.lines.side, anchor: marks.lines.from, active: marks.lines.to }) : null
      const next = changeBeside(here, at, by)
      if (next && (at !== null || by === 1)) { pick(from, { ...next, by: 'key' }); return true }
    }
    // folded ones are read, or need no reading
    const next = beside(from, by).find((index) => isOpen(index) && files[index]?.without === null && !files[index].isPicture)
    if (next === undefined || !all) return false
    all.want(next)
    setGoal({ index: next, by })
    return true
  }, [pick])
  const goToFile = useCallback((by: 1 | -1): boolean => {
    const next = beside(whereNow(), by)[0]
    if (next === undefined || !focusFile(next)) return false
    clear()
    return true
  }, [clear])
  const state = useSyncExternalStore(useCallback((tell: () => void) => all?.subscribe(tell) ?? (() => {}), [all]), () => (goal && all ? all.of(goal.index) : null), () => null)
  useEffect(() => {
    if (!goal || !state || state.state === 'waiting') return
    setGoal(null)
    // they write a question or a comment by now: the next change does not take the field away from them in the middle of a word
    if (document.activeElement?.closest(WRITES)) return
    const next = state.state === 'there' ? changeBeside(state.hunks ?? [], null, goal.by) : null
    if (next) pick(goal.index, { ...next, by: 'key' })
    else focusFile(goal.index)
  }, [goal, state, pick])
  const back = useCallback(() => {
    const { marks } = now.current
    if (!marks) return
    const row = cardOf(marks.index)?.querySelector<HTMLElement>(`tr[data-${marks.lines.side}="${marks.lines.to}"]`)
    if (row) {
      row.tabIndex = -1
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'nearest' })
    } else place.current?.querySelector<HTMLElement>('[data-toggle]')?.focus()
  }, [place])
  return { picked, marks, isOver: picked !== null, pick, goToChange, goToFile, clear, back }
}
