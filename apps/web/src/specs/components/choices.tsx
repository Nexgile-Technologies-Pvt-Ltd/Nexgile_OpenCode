/**
 * What a form offers to choose from, read when it opens. A list that could not be read is no empty list: the form says so, with Retry, and
 * keeps what was chosen before. Whoever takes the one for the other says "there are none", or that the chosen ones were deleted.
 * The same holds for a warning before a step that cannot be taken back: one that could not be read is no "nothing to warn of".
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { isNotTheirs, notRead, type ChoiceOf } from '../not-read'
import type { SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'

export { isNotTheirs, notRead, type ChoiceOf } from '../not-read'

export interface Choices<T> {
  /** null: not read yet, or not read at all. */
  items: readonly T[] | null
  problem: SpecsProblem | null
  again(): void
  set(items: readonly T[]): void
}

/** One thing that a page reads beside what it is about. */
export interface Reading<T> {
  /** null: not read yet, not read at all, or not theirs to see. */
  value: T | null
  problem: SpecsProblem | null
  again(): void
  set(value: T): void
}

/** `read` null: nothing is asked for. Another `read` is another reading: what the one before answered never shows under it. */
export function useReading<T>(of: ChoiceOf, read: (() => Promise<T>) | null, ofOthers: T | null = null): Reading<T> {
  const [held, setHeld] = useState<{ read: typeof read; value: T | null; problem: SpecsProblem | null }>({ read, value: null, problem: null })
  const turn = useRef(0)
  const others = useRef(ofOthers)
  const again = useCallback(() => {
    const mine = ++turn.current
    const show = (value: T | null, problem: SpecsProblem | null) => mine === turn.current && setHeld({ read, value, problem })
    show(null, null)
    read?.().then((value) => show(value, null), (error: unknown) => {
      const problem = notRead(of, error)
      if (isNotTheirs(problem)) show(others.current, null)
      else show(null, problem)
    })
  }, [of, read])
  useEffect(() => {
    again()
    return () => {
      turn.current += 1
    }
  }, [again])
  const set = useCallback((value: T) => {
    turn.current += 1
    setHeld({ read, value, problem: null })
  }, [read])
  const isOther = held.read !== read
  return { value: isOther ? null : held.value, problem: isOther ? null : held.problem, again, set }
}

const NOTHING: readonly never[] = []

/** A list to choose from. */
export function useChoices<T>(of: ChoiceOf, read: (() => Promise<readonly T[]>) | null): Choices<T> {
  const { value, ...rest } = useReading<readonly T[]>(of, read, NOTHING)
  return { items: value, ...rest }
}

/** In place of the choice, or of the warning: nothing while all is well. */
export function NotRead({ choices }: { choices: Pick<Choices<unknown>, 'problem' | 'again'> }) {
  return <SpecsProblemNotice problem={choices.problem} onRetry={choices.again} />
}

/** The same for a warning that a store of its own reads. */
export function WarningNotRead({ of, error, again }: { of: ChoiceOf; error: unknown; again(): void }) {
  const problem = notRead(of, error)
  return isNotTheirs(problem) ? null : <NotRead choices={{ problem, again }} />
}
