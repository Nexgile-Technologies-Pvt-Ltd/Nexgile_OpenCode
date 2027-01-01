/**
 * Whether a list that several places choose from (the specs, the people of a project) could be read: one that could not is no empty list.
 * Where the server was out of reach it is read once it answers, without a press, also while nobody looks at the words.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { ListStore } from '../list-store'
import { isNotTheirs, notRead, type ChoiceOf } from '../not-read'
import type { SpecsProblem } from '../specs-errors'
import { useAnsweredAgain } from './use-comes-back'

export function useListNotRead<T>(store: ListStore<T>, of: ChoiceOf): { problem: SpecsProblem | null; again(): void } {
  const { status, error, isPart } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const problem = useMemo(() => {
    // the rows of an earlier reading stay when a later one fails: then nothing is missing
    if (!error || (status !== 'error' && !isPart)) return null
    const found = notRead(of, error)
    return isNotTheirs(found) ? null : found
  }, [of, status, error, isPart])
  const again = useCallback(() => void store.refresh(), [store])
  useAnsweredAgain(problem, again)
  return { problem, again }
}
