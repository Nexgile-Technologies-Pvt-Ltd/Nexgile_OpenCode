/** A small form on a file's row or at a source, which a line of words opens (TRC-4, TRC-5): its state, what a save came to, and where the focus goes after it. */
import { useEffect, useRef, useState } from 'react'

/** `onSet` saves and answers why that failed, or null. After it the focus is on what is said now (`said`), or on the button (`change`) when nothing is. */
export function useRowForm<Body>(busy: boolean, onSet: ((body: Body) => Promise<string | null>) | undefined) {
  const [open, show] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  const [answered, setAnswered] = useState<'saved' | 'closed' | null>(null)
  useEffect(() => {
    if (!answered) return
    setAnswered(null)
    ;(answered === 'saved' && said.current?.textContent ? said.current : change.current)?.focus()
  }, [answered])
  const setOpen = (next: boolean) => {
    show(next)
    if (!next) setAnswered('closed')
  }
  const save = async (body: Body) => {
    if (!onSet || busy) return
    setError(null)
    const problem = await onSet(body)
    setError(problem)
    if (problem) return
    show(false)
    setAnswered('saved')
  }
  return { open, setOpen, error, setError, change, said, save }
}
