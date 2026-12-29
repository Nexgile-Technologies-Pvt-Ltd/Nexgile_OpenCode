import { useLayoutEffect, useState } from 'react'
import { PICTURE_WIDTH } from '@nexgile/agent-picture'
import { useMedia } from '../specs/hooks/use-media'

/**
 * The window is wide enough for a picture, or for a list and what it opens side by side.
 *
 * When that changes (a tablet is turned, a window goes to one half of the screen), the page puts its parts into other places and makes their
 * fields anew. A field hands its words over when the person leaves it, so it is left first, and the words are in the new one.
 */
export function useEnoughRoom(): boolean {
  const isWide = useMedia(`(min-width: ${PICTURE_WIDTH})`)
  const [hasRoom, setHasRoom] = useState(isWide)
  useLayoutEffect(() => {
    if (isWide === hasRoom) return
    const field = document.activeElement
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      field.blur()
      field.focus({ preventScroll: true })
    }
    setHasRoom(isWide)
  }, [isWide, hasRoom])
  return hasRoom
}
