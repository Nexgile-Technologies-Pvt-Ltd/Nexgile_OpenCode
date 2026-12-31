/**
 * One read of a settings page (WEB-18: the plan, a usage summary, the billing view): loading, ready or failed, read
 * again when `key` changes or on `reload()`. An answer that arrives after a newer read started is dropped, so a slow
 * answer for the previous period never replaces the current one. `refresh()` reads again behind what is shown: the
 * shown data stays until the answer replaces it, and a failed refresh leaves it (Billing's plans after a checkout);
 * `isLate` says that it did, so that a page can say how old its numbers are (CTL-12).
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: unknown }

export function useLoaded<T>(key: string, load: () => Promise<T>): { state: Loaded<T>; reload(): void; refresh(): void; set(data: T): void; isLate: boolean } {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const [isLate, setLate] = useState(false)
  const generation = useRef(0)
  const latest = useRef(load)
  latest.current = load

  const run = useCallback((quiet: boolean) => {
    const mine = ++generation.current
    if (!quiet) {
      setLate(false)
      setState({ status: 'loading' })
    }
    latest.current().then(
      data => {
        if (mine !== generation.current) return
        setLate(false)
        setState({ status: 'ready', data })
      },
      error => {
        if (mine !== generation.current) return
        if (quiet) setLate(true)
        else setState({ status: 'error', error })
      },
    )
  }, [])
  const reload = useCallback(() => run(false), [run])
  const refresh = useCallback(() => run(true), [run])

  useEffect(() => {
    run(false)
    return () => {
      // A read still running when the page closes or the key changes is dropped
      generation.current += 1
    }
  }, [key, run])

  const set = useCallback((data: T) => {
    generation.current += 1
    setLate(false)
    setState({ status: 'ready', data })
  }, [])

  return { state, reload, refresh, set, isLate }
}
