/** DOC-7: what the dialogs of the specification's folders send, and those of the knowledge files (KNW-1). */
import { useRef, useState } from 'react'
import type { SpecsProblem } from '../specs-errors'
import { contentsProblem } from './problems'

/** Runs what a dialog sends, once at a time, and keeps what went wrong, in the words of `problemOf`. */
export function useSending(problemOf: (error: unknown) => SpecsProblem = contentsProblem) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  return {
    busy,
    problem,
    clear: () => setProblem(null),
    async run(work: () => Promise<SpecsProblem | null | void>, done: () => void) {
      if (running.current) return
      running.current = true
      setBusy(true)
      setProblem(null)
      try {
        const refused = await work()
        if (refused) setProblem(refused)
        else done()
      } catch (error) {
        setProblem(problemOf(error))
      } finally {
        running.current = false
        setBusy(false)
      }
    },
  }
}
