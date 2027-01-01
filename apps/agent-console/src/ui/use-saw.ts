/**
 * For a dialog about something that somebody else can change while this person reads the question. The page asks again every half minute, also behind the dialog,
 * so the number that it knows when they press can be of something that they never saw. The Runtime is told what they had before them, and refuses.
 */
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'

/** Whoever has opened it a moment ago has read nothing yet: what comes then was on its way already, and mostly it is what they did themselves just before. */
const MOMENT_MS = 1_000
/** As the routes say that somebody else was faster: also that another release is active, or that another value of a secret waits. */
const FASTER: ReadonlySet<string | null> = new Set(['another_is_active', 'behind', 'changed', 'changed_meanwhile', 'nothing_waits', 'waits_already'])

export interface Saw<T> {
  /** What the person goes by: as it was when the dialog opened, and after they were told that somebody else was faster, as it is now. */
  saw: T
  /** For `onOpen`. */
  open(): void
  /** For `send`. */
  send<Answer>(ask: (saw: T) => Promise<Answer>): Promise<Answer>
}

export function useSaw<T>(now: T): Saw<T> {
  const [opened, setOpened] = useState(now)
  const [isTold, setTold] = useState(false)
  const openedAt = useRef(0)
  const saw = isTold ? now : opened
  useEffect(() => {
    if (performance.now() - openedAt.current < MOMENT_MS) setOpened(now)
  }, [now])
  return {
    saw,
    open() {
      openedAt.current = performance.now()
      setOpened(now)
      setTold(false)
    },
    async send(ask) {
      try {
        return await ask(saw)
      } catch (error) {
        setOpened(saw)
        setTold(error instanceof ApiError && FASTER.has(error.reason))
        throw error
      }
    },
  }
}
