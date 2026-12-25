/**
 * Sends what a person decided, once. A second click changes nothing while the first is on its way. When the connection breaks, nobody knows
 * whether it arrived: then the page asks what holds, and lets nobody send again before it knows.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'

/**
 * A click so soon after the page came is the second one of a double click on the page before, where the button stood in the same place. Nobody
 * has read this page yet.
 */
const TOO_SOON_MS = 700

export type Sending =
  | { kind: 'idle' | 'sends' }
  /** `since`: an answer of the Runtime that is newer says what holds. */
  | { kind: 'unsure'; since: number }
  | { kind: 'error'; error: ApiError }

export interface Send {
  state: Sending
  /** Null: it was not sent, or nobody knows. `state` says which. */
  send<T>(ask: () => Promise<T>): Promise<T | null>
}

/** `refresh` asks for what the page shows. It runs after each failure. */
export function useSend(refresh: () => Promise<void>): Send {
  const [state, setState] = useState<Sending>({ kind: 'idle' })
  const isBusy = useRef(false)
  const cameAt = useRef(Infinity)
  useEffect(() => {
    cameAt.current = performance.now()
  }, [])
  const send = useCallback(
    async <T>(ask: () => Promise<T>): Promise<T | null> => {
      if (isBusy.current || performance.now() - cameAt.current < TOO_SOON_MS) return null
      isBusy.current = true
      setState({ kind: 'sends' })
      try {
        const answer = await ask()
        setState({ kind: 'idle' })
        return answer
      } catch (error) {
        setState(error instanceof ApiError ? { kind: 'error', error } : { kind: 'unsure', since: Date.now() })
        void refresh()
        return null
      } finally {
        isBusy.current = false
      }
    },
    [refresh],
  )
  return { state, send }
}

/** Whether nobody may send now: it is on its way, or nobody knows whether it arrived. `at`: when the page heard the last answer. */
export const isBlocked = (state: Sending, at: number | null): boolean => state.kind === 'sends' || (state.kind === 'unsure' && (at ?? 0) <= state.since)
