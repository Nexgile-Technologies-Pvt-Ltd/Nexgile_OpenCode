import { useCallback, useEffect, useRef, useState } from 'react'
import { isUnanswered } from './studio-errors'

/** What the service says when somebody else marked the same meanwhile. */
const MARKED_BY_OTHERS = { details: { reason: 'newer_mark' } }

/** What became of a mark that nobody answered, by what was read after it. */
export function markAfter<T>(sent: { mark: T; was: T | null } | null, now: T | null, error: unknown): 'there' | 'others' | null {
  if (sent === null || !isUnanswered(error)) return null
  return now === sent.mark ? 'there' : now === sent.was ? null : 'others'
}

/**
 * The mark that a person gives in a dialog, also when its answer gets lost. When what is read next (`now`) has the mark, `goOn` is called as
 * with an answer. When it has another one, the person is told that somebody else was faster, because their own choice is not shown any more.
 */
export function useSentMark<T>(now: T | null, error: unknown, goOn: () => void): { onSend(mark: T): void; error: unknown } {
  const [sent, setSent] = useState<{ mark: T; was: T | null } | null>(null)
  const after = markAfter(sent, now, error)
  const going = useRef(goOn)
  useEffect(() => { going.current = goOn })
  useEffect(() => { if (after === 'there') going.current() }, [after])
  const onSend = useCallback((mark: T) => setSent({ mark, was: now }), [now])
  return { onSend, error: after === 'others' ? MARKED_BY_OTHERS : after === 'there' ? null : error }
}
