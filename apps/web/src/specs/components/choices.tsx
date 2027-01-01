/**
 * What a form offers to choose from, read when it opens. A list that could not be read is no empty list: the form says so, with Retry, and
 * keeps what was chosen before. Whoever takes the one for the other says "there are none", or that the chosen ones were deleted.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'

const NOT_READ = {
  automations: 'specs.project.notRead.automations',
  changeRequests: 'specs.project.notRead.changeRequests',
  features: 'specs.project.notRead.features',
  files: 'specs.project.notRead.files',
  people: 'specs.project.notRead.people',
  repositories: 'specs.project.notRead.repositories',
  specs: 'specs.project.notRead.specs',
} as const

/** What a list that could not be read is called. */
export type ChoiceOf = keyof typeof NOT_READ

export interface Choices<T> {
  /** null: not read yet, or not read at all. */
  items: readonly T[] | null
  problem: SpecsProblem | null
  again(): void
  set(items: readonly T[]): void
}

/** The sentence that says which list is missing; why the reading failed stays with it, so that it is made again once the server answers. */
export const notRead = (of: ChoiceOf, error: unknown): SpecsProblem => ({ ...specsProblem(error), key: NOT_READ[of], values: undefined })

/** `read` null: nothing is asked for. Another `read` is another list: what the one before answered never shows under it. */
export function useChoices<T>(of: ChoiceOf, read: (() => Promise<readonly T[]>) | null): Choices<T> {
  const [held, setHeld] = useState<{ read: typeof read; items: readonly T[] | null; problem: SpecsProblem | null }>({ read, items: null, problem: null })
  const turn = useRef(0)
  const again = useCallback(() => {
    const mine = ++turn.current
    const show = (items: readonly T[] | null, problem: SpecsProblem | null) => mine === turn.current && setHeld({ read, items, problem })
    show(null, null)
    read?.().then((items) => show(items, null), (error: unknown) => show(null, notRead(of, error)))
  }, [of, read])
  useEffect(() => {
    again()
    return () => {
      turn.current += 1
    }
  }, [again])
  const set = useCallback((items: readonly T[]) => {
    turn.current += 1
    setHeld({ read, items, problem: null })
  }, [read])
  const isOther = held.read !== read
  return { items: isOther ? null : held.items, problem: isOther ? null : held.problem, again, set }
}

/** In place of the choice: nothing while all is well. */
export function NotRead({ choices }: { choices: Pick<Choices<unknown>, 'problem' | 'again'> }) {
  return <SpecsProblemNotice problem={choices.problem} onRetry={choices.again} />
}
