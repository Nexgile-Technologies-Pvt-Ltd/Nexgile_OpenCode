/**
 * Brings the keyboard to a field after the drawing that comes with this wish, such as one in which the field says what is wrong with it. A timer
 * cannot wait for that: Safari lets a timer of 0 milliseconds come before the drawing. A field that takes nothing, because the form is on its way,
 * gets the keyboard as soon as it does.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type Find = () => HTMLElement | null | undefined

export function useFocusAfterDrawing(): (find: Find) => void {
  // a state, so that no effect of an earlier drawing sees the wish before the field is drawn
  const [wish, setWish] = useState<{ find: Find } | null>(null)
  const done = useRef(wish)
  useEffect(() => {
    if (wish === done.current) return
    const field = wish?.find()
    if (field?.matches(':disabled')) return
    done.current = wish
    field?.focus()
  })
  return useCallback((find) => setWish({ find }), [])
}
