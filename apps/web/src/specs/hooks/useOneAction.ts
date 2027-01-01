/** One request at a time, its problem kept for the dialog or page, and said over the page when that is gone (`last-words.ts`). */
import { useRef, useState } from 'react'
import type { SpecsProblem } from '../specs-errors'
import { useLastWords } from './last-words'

export function useOneAction<P extends SpecsProblem>(problemOf: (error: unknown) => P) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<P | null>(null)
  const running = useRef(false)
  const { open, failed } = useLastWords()
  async function run(action: () => Promise<void>) {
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
      failed(found, error)
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}
