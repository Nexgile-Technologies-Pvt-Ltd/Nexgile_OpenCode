import { type RefObject, useCallback, useEffect, useState } from 'react'

/**
 * Gives the focus to `target` once the page stands as it was set together with this. The next frame can come before that on a busy computer: then a dialog that closes still holds the focus,
 * and it is lost with the dialog.
 */
export function useFocusAfter(target: RefObject<HTMLElement | null>): () => void {
  const [turn, setTurn] = useState(0)
  useEffect(() => { if (turn > 0) target.current?.focus() }, [turn, target])
  return useCallback(() => setTurn((last) => last + 1), [])
}
