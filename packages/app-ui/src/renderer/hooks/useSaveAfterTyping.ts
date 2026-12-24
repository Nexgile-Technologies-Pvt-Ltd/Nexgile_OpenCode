import { useEffect, useRef } from 'react'

const PAUSE_MS = 800

/**
 * Saves a text a moment after typing stops, and at once when its page closes before that.
 * `saved` is what is stored now; undefined while it is not known yet.
 */
export function useSaveAfterTyping(text: string, saved: string | undefined, save: (text: string) => void): void {
  const latest = useRef({ text, saved, save })
  useEffect(() => { latest.current = { text, saved, save } })

  useEffect(() => {
    if (saved === undefined || text === saved) return
    const timer = setTimeout(() => latest.current.save(text), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [text, saved])

  useEffect(() => () => {
    const now = latest.current
    if (now.saved !== undefined && now.text !== now.saved) now.save(now.text)
  }, [])
}
