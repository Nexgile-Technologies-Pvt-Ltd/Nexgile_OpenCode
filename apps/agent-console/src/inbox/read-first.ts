/**
 * Nobody says yes to what does not stand there yet: the text that others will read and the lines that change come a moment after the rest of a question, on a slow line several
 * seconds. The buttons come after them, so they do not move away under a finger either. Where the lines cannot be had, the page says so in their place, and people decide knowing it.
 */
import { useState } from 'react'
import type { Approval } from './words.ts'

export function useReadFirst(view: Pick<Approval, 'shows' | 'push' | 'state' | 'values'> | null | undefined) {
  const [read, setRead] = useState({ text: false, change: false })
  return {
    /** What goes out stands there, or there is nothing of the kind. */
    isRead: !view || view.state !== 'open' || view.values !== 'shown' || ((read.text || view.shows === null) && (read.change || view.push === null)),
    onText: () => setRead((now) => ({ ...now, text: true })),
    onChange: () => setRead((now) => ({ ...now, change: true })),
  }
}
