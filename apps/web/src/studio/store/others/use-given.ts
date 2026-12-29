/** The projects that other organisations gave, as the service finds them (LIB-4): it looks through all of them, and answers in parts. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudioGivenList, StudioGivenProject, StudioGivenQuery } from '@nexgile/platform-client'
import { readOnFrom } from '../../agents/use-paged'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import type { Wanted } from '../shelf'

export interface GivenShelf {
  /** Null while the first part is on its way for the first time. A new search keeps what was there until its answer comes. */
  projects: readonly StudioGivenProject[] | null
  found: number
  all: number
  isNear: boolean
  error: unknown
  reading: boolean
  /** There are more than these. */
  hasMore: boolean
  more(): void
  again(): void
}

const NOTHING: Pick<GivenShelf, 'projects' | 'found' | 'all' | 'isNear' | 'hasMore'> = { projects: null, found: 0, all: 0, isNear: false, hasMore: false }

/** `wanted` null: the way is not open here, or somebody wants to see others. Nothing is asked then. */
export function useGivenShelf(client: StudioClient, orgId: string, wanted: Wanted | null): GivenShelf {
  const asked = wanted && JSON.stringify({ find: wanted.search.trim(), area: wanted.area ?? undefined, industry: wanted.industry ?? undefined, alone: wanted.alone ? 'true' : undefined } satisfies StudioGivenQuery)
  const read = useCallback((signal: AbortSignal) => client.call('studio.given.list', { params: { orgId }, query: JSON.parse(asked!) as StudioGivenQuery }, { signal }), [client, orgId, asked])
  const { value, error, reading, again } = useRead(asked === null ? null : read)
  const [kept, setKept] = useState<{ of: string; list: StudioGivenList } | null>(null)
  const [rest, setRest] = useState<{ reading: boolean; error: unknown }>({ reading: false, error: null })
  const turn = useRef(0)
  useEffect(() => {
    turn.current++
    setRest({ reading: false, error: null })
    if (value && asked !== null) setKept({ of: asked, list: value })
  }, [value, asked])
  const list = kept !== null && kept.of === asked && kept.list.next !== null ? kept.list : null
  const more = useCallback(() => {
    if (list === null || asked === null || rest.reading) return
    const mine = ++turn.current
    setRest({ reading: true, error: null })
    readOnFrom({ said: list, items: list.projects }, list.projects.length + 1, {
      ask: (after) => client.call('studio.given.list', { params: { orgId }, query: { ...(JSON.parse(asked) as StudioGivenQuery), after } }),
      itemsOf: ({ projects }) => projects, keyOf: ({ id }) => id, nextOf: (said) => said.next, totalOf: ({ found }) => found,
    }).then(
      ({ said, items }) => {
        if (mine !== turn.current) return
        setKept({ of: asked, list: { ...said, projects: [...items] } })
        setRest({ reading: false, error: null })
      },
      (caught: unknown) => { if (mine === turn.current) setRest({ reading: false, error: caught }) },
    )
  }, [client, orgId, asked, list, rest.reading])
  const shown = asked === null || !kept ? NOTHING : { projects: kept.list.projects, found: kept.list.found, all: kept.list.all, isNear: kept.list.isNear, hasMore: list !== null }
  return { ...shown, error: error ?? rest.error, reading: reading || rest.reading, more, again: rest.error === null ? again : more }
}
