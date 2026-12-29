/** OLD-4: the differences of one kind and state, a page at a time, with the numbers of all of them; read again when something changed: then as many as the page shows. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { OldSpecDifference, OldSpecDifferenceKind, OldSpecDifferences, OldSpecDifferenceState, OldSpecKindCounts } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencesProblem, type DifferencesProblem } from './differences-model'

export interface PlanParams {
  orgId: string
  projectId: string
  planId: string
}
export interface DifferencesQuery {
  kind: OldSpecDifferenceKind | null
  state: OldSpecDifferenceState
  words: string | null
  document: string | null
}
export interface DifferenceList {
  items: readonly OldSpecDifference[]
  next: string | null
  /** How many there are, on all pages. */
  found: number
}
/** What the panel says, whichever list is shown. */
export interface DifferenceNumbers {
  kinds: OldSpecKindCounts
  same: number
  mayDecide: boolean
  /** The documents of today that those of the kind and the state are about, whatever is looked for. */
  documents: OldSpecDifferences['documents']
}

/** The pages after `cursor`; from the first one until there are `wanted` differences, or no more. Null: `going` said no. */
export async function readDifferences(client: Pick<SpecsClient, 'call'>, params: PlanParams, query: DifferencesQuery, o: { cursor: string | null; wanted: number; going(): boolean }): Promise<{ list: DifferenceList; numbers: DifferenceNumbers } | null> {
  const items = new Map<string, OldSpecDifference>()
  let { cursor } = o
  let page: OldSpecDifferences
  do {
    page = await client.call('specs.oldSpecs.differences', { params, query: { state: query.state, ...(query.kind ? { kind: query.kind } : {}), ...(query.words ? { q: query.words } : {}), ...(query.document ? { document: query.document } : {}), ...(cursor ? { cursor } : {}) } })
    if (!o.going()) return null
    for (const d of page.differences) items.set(d.id, d)
    cursor = page.nextCursor
  } while (cursor && items.size < o.wanted)
  return { list: { items: [...items.values()], next: cursor, found: page.found }, numbers: { kinds: page.kinds, same: page.same, mayDecide: page.mayDecide, documents: page.documents } }
}

export function useDifferences(client: Pick<SpecsClient, 'call'>, { orgId, projectId, planId }: PlanParams, { kind, state, words, document }: DifferencesQuery, { version, isOn }: { /** Another one: something of the plan changed. */ version: string; isOn: boolean }) {
  const [numbers, setNumbers] = useState<DifferenceNumbers | null>(null)
  const [read, setRead] = useState<{ of: string; list: DifferenceList } | null>(null)
  const [problem, setProblem] = useState<DifferencesProblem | null>(null)
  const [isReading, setReading] = useState(false)
  const round = useRef(0)
  const of = JSON.stringify([planId, kind, state, words, document])
  const list = read?.of === of ? read.list : null
  const loaded = useRef(0)
  loaded.current = list?.items.length ?? 0

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++round.current
      const going = () => mine === round.current
      setReading(true)
      try {
        const now = await readDifferences(client, { orgId, projectId, planId }, { kind, state, words, document }, { cursor, wanted: cursor === null ? loaded.current : 0, going })
        if (!now) return
        setNumbers(now.numbers)
        setRead((was) => {
          if (!cursor || was?.of !== of) return { of, list: now.list }
          const more = now.list.items.filter((d) => !was.list.items.some((one) => one.id === d.id))
          return { of, list: { ...now.list, items: [...was.list.items, ...more] } }
        })
        setProblem(null)
      } catch (error) {
        if (going()) setProblem(differencesProblem(error))
      } finally {
        if (going()) setReading(false)
      }
    },
    [client, orgId, projectId, planId, kind, state, words, document, of],
  )
  useEffect(() => {
    if (isOn) void load(null)
    return () => {
      // an answer after the page is left, or for another list, is nobody's
      round.current += 1
    }
  }, [load, version, isOn])
  return { numbers, list, problem, isReading, load }
}
