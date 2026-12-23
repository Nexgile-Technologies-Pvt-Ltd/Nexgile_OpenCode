/**
 * A read that a side panel keeps up to date (IMP-3): once when it opens, again on each event of the project, and on
 * Retry. A quiet read that fails keeps what is shown; an answer older than a newer one is dropped. With `isGone`, a quiet read
 * that finds nothing any more (somebody deleted it) is an error as at first: for a page that is about that one thing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { codeOf } from '../../shell/errors'
import { useProjectEvents } from '../hooks/useSpecsProject'

export type ReadState<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }

export function useQuietRead<T>(read: () => Promise<T>, orgId: string, projectId: string | null, { isGone = false }: { isGone?: boolean } = {}): { state: ReadState<T>; reload(quiet: boolean): Promise<void> } {
  const [state, setState] = useState<ReadState<T>>({ status: 'loading' })
  const round = useRef(0)
  const mounted = useRef(true)
  const reload = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const value = await read()
        if (mine === round.current && mounted.current) setState({ status: 'ready', value })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        setState((prev) => (quiet && prev.status === 'ready' && !(isGone && codeOf(error) === 'not_found') ? prev : { status: 'error', error }))
      }
    },
    [isGone, read],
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
