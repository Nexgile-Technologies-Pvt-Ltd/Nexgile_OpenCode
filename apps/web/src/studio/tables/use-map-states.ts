/**
 * What the business map says about the rules that call themselves approved. A file keeps the `state` that it came with, also in a project where
 * nobody has looked at it yet, and only an approval that somebody gave in this project counts.
 */
import { useEffect, useState } from 'react'
import { STUDIO_MAP_LIMITS, type StudioMapItem } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'

type State = StudioMapItem['state']
/** Of a rule by its id, or of a variant by `refund.austria`. `asking`: the answer is on its way. `unknown`: it did not come. */
export type MapStateOf = (rule: { id: string; state: State }) => State | 'asking' | 'unknown'

export function useMapStates(client: StudioClient, { orgId, projectId, version }: { orgId: string; projectId: string; version: number }, rules: Readonly<Record<string, { state: State; table?: { variants?: { of: readonly { state: State }[] } } }>>): MapStateOf {
  const about = `${projectId} ${version}`
  const [read, setRead] = useState<{ about: string; states: ReadonlyMap<string, State> | null } | null>(null)
  const isAsked = Object.values(rules).some(({ state }) => state === 'approved')
  const hasVariants = Object.values(rules).some(({ table }) => table?.variants?.of.some(({ state }) => state === 'approved'))
  useEffect(() => {
    const kinds = [...(isAsked ? ['rule' as const] : []), ...(hasVariants ? ['variant' as const] : [])]
    if (kinds.length === 0) return
    const stop = new AbortController()
    const ask = async () => {
      const states = new Map<string, State>()
      for (const kind of kinds) {
        let after: string | null = null
        do {
          const page: { entries: StudioMapItem[]; next: string | null } = await client.call('studio.map.list', {
            params: { orgId, projectId }, query: { state: 'all', kind, limit: STUDIO_MAP_LIMITS.page, ...(after !== null && { after }) },
          }, { signal: stop.signal })
          for (const { id, state } of page.entries) states.set(id, state)
          after = page.next
        } while (after !== null)
      }
      return states
    }
    ask().then((states) => setRead({ about, states }), () => { if (!stop.signal.aborted) setRead({ about, states: null }) })
    return () => stop.abort()
  }, [client, orgId, projectId, about, isAsked, hasVariants])
  return ({ id, state }) => {
    if (state !== 'approved') return state
    if (read?.about !== about) return 'asking'
    return read.states?.get(id) ?? 'unknown'
  }
}
