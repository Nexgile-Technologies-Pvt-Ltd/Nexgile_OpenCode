import { useRef, useState } from 'react'
import type { SpecsProblem } from '../specs-errors'
import { useLastWords } from './last-words'

/** One request at a time, its problem kept for the place that asked, and said over the page when that is gone (`last-words.ts`). `isSaid`: the page says it in its own words. */
export function useSendOf<P extends SpecsProblem & { stale?: boolean }>(problemOf: (error: unknown) => P, onStale: (found: P) => void, { isSaid }: { isSaid?: (found: P) => boolean } = {}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<P | null>(null)
  const running = useRef(false)
  const { open, failed } = useLastWords()
  async function send(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    failed(null)
    try {
      await action()
    } catch (error) {
      const found = problemOf(error)
      if (open.current) setProblem(found)
      failed(isSaid?.(found) ? null : found, error)
      if (found.stale) onStale(found)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, send, clear: () => setProblem(null) }
}
