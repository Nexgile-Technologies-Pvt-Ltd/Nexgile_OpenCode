/** The source that somebody has opened from an answer, beside the conversation or above it. */
import { useCallback, useRef, useState } from 'react'
import type { Opened } from '../held.ts'

export interface OpenSource {
  source: Opened
  /** Another one for each time that somebody has opened one: what is open then begins at its passage, also when it is the same document. */
  press: number
}
/** `instead`: nobody has pressed anything. This one is open already, and by now more is known about it. */
export type ShowSource = (source: Opened, button: HTMLElement | null, instead?: Opened) => void

export function useSource(): { open: OpenSource | null; show: ShowSource; close(): void } {
  const [open, setOpen] = useState<OpenSource | null>(null)
  const from = useRef<HTMLElement | null>(null)
  const show = useCallback<ShowSource>((source, button, instead) => {
    if (instead) return setOpen((now) => (now?.source === instead ? { ...now, source } : now))
    if (button) from.current = button
    setOpen((now) => ({ source, press: (now?.press ?? 0) + 1 }))
  }, [])
  const close = (): void => {
    setOpen(null)
    from.current?.focus({ preventScroll: true })
  }
  return { open, show, close }
}
