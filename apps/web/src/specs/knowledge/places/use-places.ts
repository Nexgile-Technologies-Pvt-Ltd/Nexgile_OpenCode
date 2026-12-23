/**
 * The places inside a place, or a connection's sites (`within` null), as the server lists them: page after page, with an
 * answer that came too late never shown. A page can be empty and have a next one (a folder of only files), so pages are
 * read on until one has something in it, up to `EMPTY_PAGES_MAX` at a time.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgePlace, PlatformClient } from '@nexgile/platform-client'
import { EMPTY_PAGES_MAX, placeProblem, type PlaceProblem } from './places-model'

export type PlacesState = { status: 'loading' } | { status: 'error'; problem: PlaceProblem } | { status: 'ready'; places: KnowledgePlace[]; next: string | null; more: boolean; moreProblem: PlaceProblem | null }

export interface Places {
  state: PlacesState
  /** Reads the list from its start. */
  reload(): void
  more(): void
  /** Puts a place in the list, in front, or in the place of the one with its id or address. */
  put(place: KnowledgePlace): void
}

export function usePlaces(client: Pick<PlatformClient, 'call'>, orgId: string, connectionId: string | null, within: string | null, wanted: (place: KnowledgePlace) => boolean = () => true): Places {
  const [state, setState] = useState<PlacesState>({ status: 'loading' })
  const turn = useRef(0)
  const filter = useRef(wanted)
  filter.current = wanted

  const read = useCallback(
    async (start: string | null, before: KnowledgePlace[]) => {
      if (!connectionId) return
      const mine = ++turn.current
      setState(start === null ? { status: 'loading' } : { status: 'ready', places: before, next: start, more: true, moreProblem: null })
      let page = start
      try {
        const had = new Set(before.map((p) => p.id))
        const found: KnowledgePlace[] = []
        for (let i = 0; i < EMPTY_PAGES_MAX; i += 1) {
          const answer = await client.call('specs.knowledgePlaces.list', { params: { orgId, connectionId }, query: { ...(within ? { within } : {}), ...(page ? { page } : {}) } })
          if (mine !== turn.current) return
          found.push(...answer.places.filter((p) => !had.has(p.id) && filter.current(p)))
          page = answer.next
          if (found.length > 0 || page === null) break
        }
        setState({ status: 'ready', places: [...before, ...found], next: page, more: false, moreProblem: null })
      } catch (error) {
        if (mine !== turn.current) return
        const problem = placeProblem(error)
        setState(start === null ? { status: 'error', problem } : { status: 'ready', places: before, next: page, more: false, moreProblem: problem })
      }
    },
    [client, connectionId, orgId, within],
  )

  useEffect(() => {
    void read(null, [])
    return () => {
      turn.current += 1
    }
  }, [read])

  return {
    state,
    reload: () => void read(null, []),
    more: () => {
      if (state.status === 'ready' && state.next !== null && !state.more) void read(state.next, state.places)
    },
    put: (place) =>
      setState((s) => {
        const places = s.status === 'ready' ? s.places : []
        const same = (p: KnowledgePlace) => p.id === place.id || (p.url !== null && p.url === place.url)
        const rest = { status: 'ready' as const, next: s.status === 'ready' ? s.next : null, more: false, moreProblem: null }
        return places.some(same) ? { ...rest, places: places.map((p) => (same(p) ? place : p)) } : { ...rest, places: [place, ...places] }
      }),
  }
}
