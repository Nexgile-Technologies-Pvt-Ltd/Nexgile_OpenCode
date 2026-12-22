/**
 * A read that a side panel keeps up to date (IMP-3): once when it opens, again on each event of the project, and on
 * Retry. A quiet read that fails keeps what is shown; an answer older than a newer one is dropped.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectEvents } from '../hooks/useSpecsProject'

export type ReadState<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }

export function useQuietRead<T>(read: () => Promise<T>, orgId: string, projectId: string | null): { state: ReadState<T>; reload(quiet: boolean): Promise<void> } {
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
        setState((prev) => (quiet && prev.status === 'ready' ? prev : { status: 'error', error }))
      }
    },
    [read],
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
