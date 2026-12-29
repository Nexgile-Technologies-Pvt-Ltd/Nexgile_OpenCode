import { useEffect, useRef, useState } from 'react'

/** One request at a time, its problem kept for the place that asked; nothing is set once that is closed. */
export function useSendOf<P extends { stale?: boolean }>(problemOf: (error: unknown) => P, onStale: (found: P) => void) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<P | null>(null)
  const running = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function send(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      const found = problemOf(error)
      if (open.current) setProblem(found)
      if (found.stale) onStale(found)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send, clear: () => setProblem(null) }
}
