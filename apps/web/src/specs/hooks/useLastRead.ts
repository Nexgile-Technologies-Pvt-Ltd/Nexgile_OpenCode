/**
 * The last good answer of a read, for a part that stands on page after page (PGE-1: the tree beside a document). Each page
 * reads it again; until that answer is there, the part shows what the page before had, instead of an empty place that fills
 * a moment later and moves what is below it. A read that fails forgets it. Kept in this tab only, for the person signed in.
 */
import { useEffect } from 'react'
import { useKnownSession } from '../../shell/session'

const KEPT_MAX = 16
const kept = new Map<string, unknown>()

/** `of`: what is read and where, such as `contents:<project id>`. */
export function useLastRead<S extends { status: string }>(of: string, state: S): S {
  const key = `${useKnownSession().session?.user.id ?? ''}:${of}`
  useEffect(() => {
    if (state.status === 'loading') return
    kept.delete(key)
    if (state.status !== 'ready') return
    kept.set(key, state)
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!)
  }, [key, state])
  return state.status === 'loading' ? ((kept.get(key) as S | undefined) ?? state) : state
}

/** Tests: nothing was read yet. */
export function forgetLastReads(): void {
  kept.clear()
}
