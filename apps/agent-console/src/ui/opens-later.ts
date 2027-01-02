import { useEffect, useRef, useState } from 'react'
import { useConsole } from '../state/console.tsx'

/** On a slow line nobody waits longer than that for what the page shows behind a dialog that has done its work, or for the next dialog. */
export const KNOWS_MS = 3_000

interface OpensLater<What> {
  /** Somebody has pressed, and it opens as soon as the page knows. Another press does nothing until then. */
  isEarly: boolean
  /** The page does not know yet what came of the last change. */
  waits(): boolean
  later(what: What): void
  /** Opens it now, or as soon as the page knows. */
  press(what: What): void
}

/**
 * For a dialog that begins with what the page knows, such as a field, a switch, or the number of the change that it replaces. Right after a change, the page knows only what was
 * there before: the dialog would show that, and send it. So it opens as soon as the page knows what came of the change, and `open` is that of the drawing then. Whoever has gone
 * on to another place by then gets no dialog.
 */
export function useOpensLater<What>(open: (what: What) => void): OpensLater<What> {
  const { answers } = useConsole()
  const pressed = useRef<{ at: Element | null; what: What } | null>(null)
  const [early, setEarly] = useState<'waits' | 'over' | null>(null)
  useEffect(() => {
    if (early !== 'over') return
    setEarly(null)
    if (document.activeElement === pressed.current!.at) open(pressed.current!.what)
  }, [early])
  const waits = (): boolean => answers.isCatchingUp()
  const later = (what: What): void => {
    pressed.current = { at: document.activeElement, what }
    setEarly('waits')
    void answers.whatHolds(KNOWS_MS).then(() => setEarly('over'))
  }
  const press = (what: What): void => {
    if (early !== null) return
    if (waits()) later(what)
    else open(what)
  }
  return { isEarly: early !== null, waits, later, press }
}
