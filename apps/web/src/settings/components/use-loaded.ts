/**
 * One read of a settings page (WEB-18: the plan, a usage summary, the billing view): loading, ready or failed, read
 * again when `key` changes or on `reload()`. An answer that arrives after a newer read started is dropped, so a slow
 * answer for the previous period never replaces the current one. `refresh()` reads again behind what is shown: the
 * shown data stays until the answer replaces it, and a failed refresh leaves it (Billing's plans after a checkout);
 * `isLate` says that it did, so that a page can say how old its numbers are (CTL-12). A read that nobody answered goes
 * again by itself once somebody does (`useAsksAgain`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAsksAgain } from '../../shell/asks-again'

export type Loaded<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: unknown }

export function useLoaded<T>(key: string, load: () => Promise<T>): { state: Loaded<T>; reload(): void; refresh(): void; set(data: T): void; isLate: boolean } {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  /** Why the last `refresh` failed. */
  const [late, setLate] = useState<{ error: unknown } | null>(null)
  const generation = useRef(0)
  const latest = useRef(load)
  latest.current = load

  const run = useCallback((quiet: boolean) => {
    const mine = ++generation.current
    if (!quiet) {
      setLate(null)
      setState({ status: 'loading' })
    }
    latest.current().then(
      data => {
        if (mine !== generation.current) return
        setLate(null)
        setState({ status: 'ready', data })
      },
      error => {
        if (mine !== generation.current) return
        setLate(quiet ? { error } : null)
        setState(now => (quiet && now.status === 'ready' ? now : { status: 'error', error }))
      },
    )
  }, [])
  const reload = useCallback(() => run(false), [run])
  const refresh = useCallback(() => run(true), [run])
  const isLate = late !== null && state.status === 'ready'
  useAsksAgain(state.status === 'error' ? state.error : isLate ? late.error : null, refresh)

  useEffect(() => {
    run(false)
    return () => {
      // A read still running when the page closes or the key changes is dropped
      generation.current += 1
    }
  }, [key, run])

  const set = useCallback((data: T) => {
    generation.current += 1
    setLate(null)
    setState({ status: 'ready', data })
  }, [])

  return { state, reload, refresh, set, isLate }
}
