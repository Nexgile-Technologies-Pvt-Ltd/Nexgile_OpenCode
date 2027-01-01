import { useState } from 'react'
import { useConsole } from './console.tsx'

/**
 * What somebody has opened on the page, such as how many lines of a list stand there, or the runs of one case. Whoever follows one of them and goes back finds it
 * as they left it, or the browser could not bring them to where they were. Another question (`of`) begins with `first` again. `name`: one of its own on the page.
 */
export function useOpened<T>(name: string, first: T, of = ''): [now: T, set: (next: T) => void] {
  const { address } = useConsole()
  const [now, setNow] = useState(() => {
    const kept = address.kept(name)
    return { of, is: typeof kept === typeof first && kept !== null ? (kept as T) : first }
  })
  return [now.of === of ? now.is : first, (is) => {
    setNow({ of, is })
    address.keep(name, is)
  }]
}
