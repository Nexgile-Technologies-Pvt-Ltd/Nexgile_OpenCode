/** Tries an entry while somebody writes it (CMP-4): what is missing or wrong, and what the checks say. Nothing of it is kept. */
import { useEffect, useRef, useState } from 'react'
import type { CompanyMapKind, CompanyMapTried } from '@nexgile/platform-client'

/** Long enough that nobody is told about a word that they are still typing. */
const SETTLES_MS = 700

export type TryIt = (kind: CompanyMapKind, id: string | null, content: Record<string, unknown>, signal: AbortSignal) => Promise<CompanyMapTried>
/** `isOld`: the person has written on since, and the answer to that is on its way. */
export type Tried = { tried: CompanyMapTried; isOld: boolean } | 'failed' | null

export function useTry(tryIt: TryIt, kind: CompanyMapKind, id: string | null, content: Record<string, unknown> | null): Tried {
  const [answer, setAnswer] = useState<{ of: string; tried: CompanyMapTried | null } | null>(null)
  const asked = content === null ? null : JSON.stringify(content)
  const call = useRef(tryIt)
  call.current = tryIt
  useEffect(() => {
    if (asked === null) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      call.current(kind, id, JSON.parse(asked) as Record<string, unknown>, stop.signal).then(
        (tried) => { if (!stop.signal.aborted) setAnswer({ of: asked, tried }) },
        // the entry can be saved all the same: the service looks at it then
        () => { if (!stop.signal.aborted) setAnswer({ of: asked, tried: null }) },
      )
    }, SETTLES_MS)
    return () => { clearTimeout(timer); stop.abort() }
  }, [asked, kind, id])
  if (asked === null || answer === null) return null
  return answer.tried === null ? (answer.of === asked ? 'failed' : null) : { tried: answer.tried, isOld: answer.of !== asked }
}
