import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { sameSaved } from '@nexgile/shared/utils/same-saved'
import { beginFrom, ownSaved, savedElsewhere, type MeanwhileState, type Same } from '@/lib/meanwhile'

export interface Meanwhile<T> extends Pick<MeanwhileState<T>, 'begun' | 'theirs'> {
  mine: T
  /** Both changes in one; null: they changed the same. */
  both: T | null
  /** Their words go on from the newer version: the next save puts them in its place. */
  keepMine: () => void
  takeTheirs: () => void
  keepBoth: () => void
  /** Called at the press of Save. What it gives is called once it is saved. */
  sending: () => () => void
}

export interface MeanwhileOptions<T> {
  /** What is saved now, as it comes in; null: it was deleted. */
  now: T | null
  /** What the person has typed. */
  draft: T
  setDraft: (draft: T) => void
  same: Same<T>
  /** Puts the changes of both into one; null: it cannot. */
  merge?: (begun: T, mine: T, theirs: T) => T | null
  /** What is open: another workstream or another opening of a form begins anew, and whoever opens it fills its fields. */
  of: unknown
}

/** For a form whose thing somebody else may change while it is open. `ChangedMeanwhile` shows it. The rules: `lib/meanwhile.ts`. */
export function useMeanwhile<T>({ now, draft, setDraft, same, merge, of }: MeanwhileOptions<T>): Meanwhile<T> {
  const [state, setState] = useState(() => beginFrom(now))
  const latest = useRef({ now, draft, state, setDraft, same })
  useLayoutEffect(() => { latest.current = { now, draft, state, setDraft, same } })

  const go = useCallback((next: { state: MeanwhileState<T>; draft?: T }) => {
    latest.current.state = next.state
    setState(next.state)
    if (next.draft !== undefined) latest.current.setDraft(next.draft)
  }, [])

  // The last one that came in: the same again in a new object is no news. Not by `same`: what only differs by a space
  // at its end is nothing to ask the person about, and yet what the save has to say that it began from
  const last = useRef(now)
  const opened = useRef(of)
  useLayoutEffect(() => {
    const isOther = !Object.is(opened.current, of)
    if (!isOther && (now === last.current || (now !== null && last.current !== null && sameSaved(now, last.current)))) return
    opened.current = of
    last.current = now
    go(isOther ? { state: beginFrom(now) } : savedElsewhere(latest.current.state, now, draft, same))
  })

  const { begun, theirs } = state
  const both = theirs && theirs.value !== null && begun !== null && merge ? merge(begun, draft, theirs.value) : null
  const goOnFromNewer = (value?: T | null) => {
    if (!theirs || value === null) return
    go({ state: { ...state, begun: theirs.value, theirs: null }, ...(value === undefined ? {} : { draft: value }) })
  }
  return {
    begun,
    theirs,
    mine: draft,
    both,
    keepMine: () => goOnFromNewer(),
    takeTheirs: () => goOnFromNewer(theirs?.value),
    keepBoth: () => goOnFromNewer(both),
    sending: () => {
      const value = latest.current.draft
      const press = opened.current
      latest.current.state = { ...latest.current.state, sent: { value } }
      setState(latest.current.state)
      return () => {
        if (!Object.is(opened.current, press)) return
        go(ownSaved(latest.current.state, value, latest.current.draft, latest.current.same))
      }
    },
  }
}
