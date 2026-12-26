/**
 * A read that a side panel keeps up to date (IMP-3): once when it opens, again on each event of the project, and on
 * Retry. A quiet read that fails keeps what is shown; an answer older than a newer one is dropped. With `isGone`, a quiet read
 * that finds nothing any more (somebody deleted it) is an error as at first: for a page that is about that one thing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { codeOf } from '../../shell/errors'
import { useProjectEvents } from '../hooks/useSpecsProject'

export type ReadState<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }

type Answer<T> = { value: T } | { error: unknown }

/**
 * Of several reads at once the newest is shown. The call of an older one ends with the newer one: whoever waits for it finds the page as it is
 * now, such as a list that moves the focus after a press, while an event of the same press has the list read once more.
 */
export function newestRead<T>(): (read: () => Promise<T>, show: (answer: Answer<T>) => void) => Promise<void> {
  let newest: Promise<void> | null = null
  return (read, show) => {
    const answer = async (): Promise<Answer<T>> => {
      try {
        return { value: await read() }
      } catch (error) {
        return { error }
      }
    }
    const mine: Promise<void> = answer().then((found) => (mine === newest ? show(found) : newest!))
    newest = mine
    return mine
  }
}

export function useQuietRead<T>(read: () => Promise<T>, orgId: string, projectId: string | null, { isGone = false }: { isGone?: boolean } = {}): { state: ReadState<T>; reload(quiet: boolean): Promise<void> } {
  const [state, setState] = useState<ReadState<T>>({ status: 'loading' })
  const [newest] = useState(() => newestRead<T>())
  const mounted = useRef(true)
  const reload = useCallback(
    (quiet: boolean) => {
      if (!quiet) setState({ status: 'loading' })
      return newest(read, (answer) => {
        if (!mounted.current) return
        if ('value' in answer) setState({ status: 'ready', value: answer.value })
        else setState((prev) => (quiet && prev.status === 'ready' && !(isGone && codeOf(answer.error) === 'not_found') ? prev : { status: 'error', error: answer.error }))
      })
    },
    [isGone, newest, read],
  )
  useEffect(() => {
    mounted.current = true
    void reload(false)
    return () => {
      mounted.current = false
    }
  }, [reload])
  useProjectEvents(orgId, projectId, () => void reload(true))
  return { state, reload }
}
