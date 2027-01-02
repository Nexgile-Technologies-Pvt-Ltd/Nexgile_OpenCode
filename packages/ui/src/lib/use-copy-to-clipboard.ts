import { useCallback, useEffect, useRef, useState } from 'react'

/** How long a copy button shows its tick. */
export const COPIED_FEEDBACK_MS = 2000

/**
 * Clipboard copy with "copied" feedback that resets after COPIED_FEEDBACK_MS. Copying again
 * restarts the timer; unmounting clears it. A failed write (no clipboard permission, insecure
 * origin) logs and shows no tick. `copy` takes the words, or what puts more than words there (`copyAnswer`).
 */
export function useCopyToClipboard(): { copied: boolean; copy: (what: string | (() => Promise<void>)) => Promise<void> } {
  const [copied, setCopied] = useState(false)
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current)
  }, [])

  const copy = useCallback(async (what: string | (() => Promise<void>)) => {
    try {
      await (typeof what === 'string' ? navigator.clipboard.writeText(what) : what())
    } catch (err) {
      console.error('Failed to copy:', err)
      return
    }
    if (resetTimer.current) clearTimeout(resetTimer.current)
    setCopied(true)
    resetTimer.current = setTimeout(() => {
      resetTimer.current = null
      setCopied(false)
    }, COPIED_FEEDBACK_MS)
  }, [])

  return { copied, copy }
}
