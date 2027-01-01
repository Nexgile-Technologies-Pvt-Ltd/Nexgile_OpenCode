import { useRef } from 'react'

/** While a page asks for another part of the same list, such as another filter, how many there are of each kind stays. `of`: what they are the numbers of. */
export function useLastKnown<T>(now: T | undefined, of: string): T | undefined {
  const last = useRef<{ known: T | undefined; of: string }>({ known: now, of })
  if (now !== undefined || last.current.of !== of) last.current = { known: now, of }
  return last.current.known
}

/** In the place of a number that nobody knows yet: a 0 there would say that nothing is wrong. */
export const NOT_YET = '…'
