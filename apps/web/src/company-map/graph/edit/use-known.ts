/** Reads what somebody is about to change, with everything that hangs on it, before a form shows it (GRF-2). */
import { useCallback, useEffect, useState } from 'react'
import type { Desk } from './desk'

export interface Known { isThere: boolean; error: unknown; again(): void }
export function useKnown(desk: Desk, keys: readonly string[]): Known {
  const asked = keys.join(',')
  const [state, setState] = useState<{ of: string | null; error: unknown }>({ of: null, error: null })
  const [round, setRound] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    setState((before) => ({ ...before, error: null }))
    desk.read(asked === '' ? [] : asked.split(','), stop.signal).then(
      () => { if (!stop.signal.aborted) setState({ of: asked, error: null }) },
      (error: unknown) => { if (!stop.signal.aborted) setState({ of: null, error }) },
    )
    return () => stop.abort()
  }, [desk, asked, round])
  return { isThere: state.of === asked, error: state.error, again: useCallback(() => setRound((last) => last + 1), []) }
}
