import { useEffect, useState, useSyncExternalStore } from 'react'
import { useConsole } from './console.tsx'

/**
 * What somebody has opened on the page, such as how many lines of a list stand there, or the runs of one case, and what they look for in a list of it. Whoever follows
 * one of them and goes back finds it as they left it, or the browser could not bring them to where they were. Another question (`of`) begins with `first` again.
 * `name`: one of its own on the page.
 */
export function useOpened<T>(name: string, first: T, of = ''): [now: T, set: (next: T) => void] {
  const { address } = useConsole()
  const [now, setNow] = useState(() => {
    const kept = address.kept(name)
    return { of, path: pathOf(address.here()), is: kept !== null && kept !== undefined && (first === null || typeof kept === typeof first) ? (kept as T) : first }
  })
  const is = now.of === of ? now.is : first
  // the page stays, and only what stands behind the "?" of its address is another: that is a new entry of the browser's history, which knows nothing of it yet
  const visits = useSyncExternalStore(address.subscribe, () => address.visits, () => 0)
  useEffect(() => {
    if (is !== first && address.kept(name) === undefined && pathOf(address.here()) === now.path) address.keep(name, is)
  }, [visits])
  return [is, (next) => {
    setNow({ of, path: now.path, is: next })
    if (typeof next === 'string') address.keepSoon(name, next)
    else address.keep(name, next)
  }]
}

const pathOf = (here: string): string => here.split('?')[0]!
