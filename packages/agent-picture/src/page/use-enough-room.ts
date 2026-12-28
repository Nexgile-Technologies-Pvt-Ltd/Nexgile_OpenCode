import { useSyncExternalStore } from 'react'
import { PICTURE_WIDTH } from '../view-model.ts'

const ENOUGH_ROOM = `(min-width: ${PICTURE_WIDTH})`

/** The window is wide enough for a picture, or for a list and what it opens side by side. */
export function useEnoughRoom(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(ENOUGH_ROOM)
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    },
    () => window.matchMedia(ENOUGH_ROOM).matches,
    () => false,
  )
}
