import { useEffect, useRef } from 'react'

/**
 * For what a page does when a field is left and what moves its parts: while a finger or the mouse is down, it waits until the press is over.
 * Else the button that was pressed goes away under it, and the press is lost.
 */
export function useAfterPress(run: () => void): () => void {
  const latest = useRef(run)
  const isDown = useRef(false)
  const isWaiting = useRef(false)
  useEffect(() => {
    latest.current = run
  })
  useEffect(() => {
    const down = (): void => void (isDown.current = true)
    const up = (): void => {
      isDown.current = false
      // the click comes right after it, and counts first
      setTimeout(() => {
        if (!isWaiting.current) return
        isWaiting.current = false
        latest.current()
      })
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])
  return () => {
    if (isDown.current) isWaiting.current = true
    else latest.current()
  }
}
