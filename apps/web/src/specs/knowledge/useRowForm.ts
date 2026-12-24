/** A small form on a file's row or at a source, which a line of words opens (TRC-4, TRC-5): its state, what a save came to, and where the focus goes after it. */
import { useEffect, useRef, useState } from 'react'

/**
 * Moves the focus to a button that a form stood for: once the button is there again and can be pressed. While the row
 * is busy it is disabled and takes no focus, so a timer that fires before the next render would lose it.
 */
export function useFocusWhenFree(busy: boolean, target: () => HTMLElement | null): () => void {
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!asked || busy) return
    setAsked(false)
    target()?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `target` reads refs when it is called
  }, [asked, busy])
  return () => setAsked(true)
}

/**
 * A line of a file's row: as wide as the row while it says something or its form is open, else only as wide as its button.
 * So the buttons for what nobody has said yet stand beside each other, and a list of many files stays short.
 */
export const rowLine = (says: boolean): string => `flex min-w-0 flex-col gap-2 text-label-sm${says ? ' w-full' : ''}`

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
