/** One request at a time, its problem kept for the dialog or page; nothing is set once that is closed. */
import { useEffect, useRef, useState } from 'react'
import type { SpecsProblem } from '../specs-errors'

export function useOneAction<P extends SpecsProblem>(problemOf: (error: unknown) => P) {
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
  async function run(action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch (error) {
      if (open.current) setProblem(problemOf(error))
    } finally {
      running.current = false
      if (open.current) setBusy(false)
    }
  }
  return { busy, problem, setProblem, run }
}
