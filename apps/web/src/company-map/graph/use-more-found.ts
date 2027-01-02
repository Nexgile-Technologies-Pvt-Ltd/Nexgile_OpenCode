/** What fits somebody's words because of something in an entry that a large map came without, such as the name of a field (GRF-5): the server looks, and the page has found the names meanwhile. */
import { useEffect, useState } from 'react'
import type { GraphSource } from './source'

export interface MoreFound {
  keys: ReadonlySet<string>
  /** `asking`: there may be more in a moment. `failed`: only the names were looked through. */
  state: 'done' | 'asking' | 'failed'
}
const NOTHING_MORE: MoreFound = { keys: new Set(), state: 'done' }

/** `find` left out: everything is in the page already. */
export function useMoreFound(find: GraphSource['find'], words: string): MoreFound {
  const [found, setFound] = useState<MoreFound & { of: string }>({ ...NOTHING_MORE, of: '' })
  const asked = find ? words.trim() : ''
  useEffect(() => {
    if (!find || asked === '') return
    const abort = new AbortController()
    find(asked, abort.signal).then((keys) => ({ keys: new Set(keys), state: 'done' as const }), () => ({ keys: NOTHING_MORE.keys, state: 'failed' as const }))
      .then((answer) => { if (!abort.signal.aborted) setFound({ ...answer, of: asked }) })
    return () => abort.abort()
  }, [find, asked])
  if (asked === '') return NOTHING_MORE
  return found.of === asked ? found : { keys: NOTHING_MORE.keys, state: 'asking' }
}
