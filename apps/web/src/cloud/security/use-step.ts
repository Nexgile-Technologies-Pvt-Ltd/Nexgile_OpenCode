import { useCallback, useEffect, useRef, useState } from 'react'

/** One thing that is done by a press: a second press while it runs does nothing, and what is refused is kept until the next one. */
export function useStep(): { busy: boolean; error: unknown; run(step: () => Promise<unknown>): void; clear(): void } {
  const [state, setState] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null })
  const isRunning = useRef(false)
  const isThere = useRef(true)
  useEffect(() => {
    isThere.current = true
    return () => { isThere.current = false }
  }, [])
  const run = useCallback((step: () => Promise<unknown>) => {
    if (isRunning.current) return
    isRunning.current = true
    setState({ busy: true, error: null })
    const end = (error: unknown) => {
      isRunning.current = false
      if (isThere.current) setState({ busy: false, error })
    }
    step().then(() => end(null), (error: unknown) => end(error ?? new Error('refused')))
  }, [])
  const clear = useCallback(() => setState((last) => (last.busy ? last : { busy: false, error: null })), [])
  return { ...state, run, clear }
}
