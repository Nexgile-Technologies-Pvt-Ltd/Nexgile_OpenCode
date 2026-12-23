/**
 * The spaces and pages of a connection, or its sites, libraries and folders, read in parts (SRC-4.2, #902). The answer of one question at a time: another
 * connection, another space or other words start again, and what was on its way is given up. `until` places, or `parts`
 * answers, are read by themselves; `goOn` reads as many again, and tries once more where a call failed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgePlace, KnowledgePlacesQuery, PlatformClient } from '@nexgile/platform-client'
import { chooseProblem, type ChooseProblem } from './choose-model'

export interface PlacesQuestion {
  kind: KnowledgePlacesQuery['kind']
  /** The key of the space whose pages are looked for; the site, library or folder that is opened. */
  in?: string
  q?: string
}

export interface PlacesAnswer {
  places: readonly KnowledgePlace[]
  /** `more`: the list goes on, and nothing reads it now. */
  state: 'reading' | 'more' | 'done' | 'failed'
  problem: ChooseProblem | null
  /** There may be others that no part of the list names: they are found by their name. */
  unlisted: boolean
  goOn(): void
}

interface Read {
  key: string
  places: KnowledgePlace[]
  cursor: string | null
  unlisted: boolean
}

const NOTHING: readonly KnowledgePlace[] = []

/** Null while there is nothing to ask. */
export function usePlaces(o: { client: Pick<PlatformClient, 'call'>; orgId: string; connectionId: string | null; question: PlacesQuestion | null; until: number; parts: number; delayMs?: number }): PlacesAnswer | null {
  const { client, orgId, connectionId, until, parts, delayMs = 0 } = o
  const key = connectionId && o.question ? JSON.stringify([connectionId, o.question.kind, o.question.in ?? '', o.question.q ?? '']) : null
  const [shown, setShown] = useState<(Read & { state: PlacesAnswer['state']; problem: ChooseProblem | null }) | null>(null)
  const [round, setRound] = useState(0)
  const read = useRef<Read | null>(null)
  const question = useRef(o.question)
  question.current = o.question

  useEffect(() => {
    if (!key || !connectionId) return
    const { kind, in: space, q } = question.current!
    const stop = new AbortController()
    const before = read.current?.key === key ? read.current : { key, places: [], cursor: null, unlisted: false }
    setShown({ ...before, state: 'reading', problem: null })
    const run = async () => {
      let at = before
      for (let part = 0; part < parts && at.places.length < before.places.length + until; part += 1) {
        const answer = await client.call('specs.knowledgeConnections.places', { params: { orgId, connectionId }, query: { kind, ...(space ? { in: space } : {}), ...(q ? { q } : {}), ...(at.cursor ? { cursor: at.cursor } : {}) } }, { signal: stop.signal })
        if (stop.signal.aborted) return
        // The page with exactly the title that was typed comes first, and once more where it stands in the list
        const had = new Set(at.places.map((p) => p.id))
        at = { key, places: [...at.places, ...answer.places.filter((p) => !had.has(p.id))], cursor: answer.nextCursor, unlisted: at.unlisted || answer.more === true }
        read.current = at
        if (!at.cursor) return setShown({ ...at, state: 'done', problem: null })
        setShown({ ...at, state: 'reading', problem: null })
      }
      setShown({ ...at, state: 'more', problem: null })
    }
    const timer = setTimeout(() => {
      run().catch((error: unknown) => {
        if (!stop.signal.aborted) setShown({ ...(read.current?.key === key ? read.current : before), state: 'failed', problem: chooseProblem(error) })
      })
    }, delayMs)
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [client, orgId, connectionId, key, round, until, parts, delayMs])

  const goOn = useCallback(() => setRound((n) => n + 1), [])
  if (!key) return null
  // The first render of another question comes before its effect: nothing of the last one is shown as its answer
  if (shown?.key !== key) return { places: NOTHING, state: 'reading', problem: null, unlisted: false, goOn }
  return { places: shown.places, state: shown.state, problem: shown.problem, unlisted: shown.unlisted, goOn }
}
