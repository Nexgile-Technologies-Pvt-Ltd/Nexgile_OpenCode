/** Drafts that came out of a database, compared with the map and taken into it (DAT-4), with the same two calls as those of a service or a file. */
import { useCallback, useMemo, useRef, useState } from 'react'
import type { TablesDrafted } from '@nexgile/agent-spec/studio-link'
import type { StudioMapCompared, StudioMapDrafted, StudioMapDrafts } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'

/** The name that the command has. The same table gives the same entry here and there. */
const FROM = 'draft-map'

export interface DraftsState {
  body: StudioMapDrafts
  compared: StudioMapCompared | null
  report: StudioMapDrafted | null
  sending: 'compare' | 'take' | null
  /** Of the entry that is taken over by itself: its place among the finds. */
  takingOne: number | null
  error: unknown
}

export function useDrafts(client: StudioClient, params: { orgId: string; projectId: string }, finds: TablesDrafted['finds']) {
  const body = useMemo<StudioMapDrafts>(() => ({ from: FROM, entries: finds as unknown as StudioMapDrafts['entries'] }), [finds])
  const [state, setState] = useState<Omit<DraftsState, 'body'>>({ compared: null, report: null, sending: null, takingOne: null, error: null })
  const busy = useRef(false)
  const once = useOnce()

  const compare = useCallback(async () => {
    if (busy.current || body.entries.length === 0) return
    busy.current = true
    setState((now) => ({ ...now, sending: 'compare', error: null }))
    try {
      const compared = await client.call('studio.map.compare', { params, body })
      setState((now) => ({ ...now, compared, sending: null }))
    } catch (error) {
      setState((now) => ({ ...now, sending: null, error }))
    } finally {
      busy.current = false
    }
  }, [client, params, body])

  /** Null: it did not go through, or something is on its way already. */
  const take = async (more: Pick<StudioMapDrafts, 'owner' | 'valid' | 'timeZone'>, only: readonly number[]): Promise<StudioMapDrafted | null> => {
    if (busy.current) return null
    busy.current = true
    const sent: StudioMapDrafts = { ...body, ...more, only: [...only] }
    setState((now) => ({ ...now, sending: 'take', takingOne: only.length === 1 ? only[0]! : null, error: null }))
    try {
      const report = await once(sent, (idempotencyKey) => client.call('studio.map.drafts', { params, body: sent }, { idempotencyKey }))
      setState((now) => ({ ...now, report, sending: null, takingOne: null }))
      return report
    } catch (error) {
      setState((now) => ({ ...now, sending: null, takingOne: null, error }))
      throw error
    } finally {
      busy.current = false
    }
  }
  return { ...state, body, compare, take }
}
