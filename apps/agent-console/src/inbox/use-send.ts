/**
 * Sends what a person decided, once. A second click changes nothing while the first is on its way, nor until the page shows what holds then. When the connection breaks, nobody knows
 * whether it arrived: then the page asks what holds, and lets nobody send again before it knows.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { isHeard } from '../state/lost.ts'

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
  /** `done` shows what the answer means, such as the next page, and until it has ended nothing else is sent. Without an answer, `state` says why. */
  send<T>(ask: () => Promise<T>, done: (answer: T) => Promise<void> | void): Promise<void>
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
    async <T>(ask: () => Promise<T>, done: (answer: T) => Promise<void> | void): Promise<void> => {
      if (isBusy.current || performance.now() - cameAt.current < TOO_SOON_MS) return
      isBusy.current = true
      setState({ kind: 'sends' })
      let answer: T
      try {
        answer = await ask()
      } catch (error) {
        isBusy.current = false
        setState(error instanceof ApiError ? { kind: 'error', error } : { kind: 'unsure', since: serverNow() })
        void refresh()
        return
      }
      try {
        await done(answer)
      } finally {
        isBusy.current = false
        setState({ kind: 'idle' })
      }
    },
    [refresh],
  )
  return { state, send }
}

/** Whether nobody may send now: it is on its way, or nobody knows whether it arrived. `at`: when the page heard the last answer. */
export const isBlocked = (state: Sending, at: number | null): boolean => state.kind === 'sends' || (state.kind === 'unsure' && !isHeard(at, state.since))
