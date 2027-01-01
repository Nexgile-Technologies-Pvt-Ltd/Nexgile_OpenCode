import { useEffect, useState } from 'react'
import { fetchCode } from '@nexgile/ui/lazy-part'

/** Code of a page that comes after the page itself: when somebody asks for it. Unlike `lazyPart`, what is there already is used in the same moment, without a look at nothing. */
export interface LateCode<T> {
  /** Null until it is there. */
  readonly now: T | null
  /** Asks for it once, and again after it did not arrive. */
  ask(): Promise<T>
}

export function lateCode<T>(load: () => Promise<T>): LateCode<T> {
  let now: T | null = null
  let coming: Promise<T> | null = null
  return {
    get now() { return now },
    ask: () => (coming ??= fetchCode(load).then((code) => (now = code), (error: unknown) => {
      coming = null
      throw error
    })),
  }
}

/** The code once it is there, asked for when `isWanted`. Whoever needs it says what went wrong when it does not come. */
export function useLate<T>(code: LateCode<T>, isWanted: boolean): T | null {
  const [, setHere] = useState(code.now !== null)
  useEffect(() => {
    if (!isWanted || code.now !== null) return
    let isHere = true
    code.ask().then(() => { if (isHere) setHere(true) }, () => {})
    return () => { isHere = false }
  }, [code, isWanted])
  return code.now
}
