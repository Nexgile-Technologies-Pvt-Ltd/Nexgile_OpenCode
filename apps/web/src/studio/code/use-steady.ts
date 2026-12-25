import { useEffect, useState } from 'react'

/** The value once it has stayed the same for a while. A screen reader would read every value in between. */
export function useSteady<T>(value: T, afterMs: number): T {
  const [steady, setSteady] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSteady(value), afterMs)
    return () => clearTimeout(timer)
  }, [value, afterMs])
  return steady
}
