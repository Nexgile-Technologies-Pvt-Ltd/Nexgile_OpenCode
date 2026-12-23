import { useCallback, useEffect, useRef, useState } from 'react'
import type { SpecOverlapList } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'

/**
 * The open specs that change the same as this one (IMP-6), read when the page opens and each time `refreshKey` changes;
 * null until the first answer. A read that fails keeps what is shown, and says nothing: the page is about the spec.
 */
export function useOverlaps(client: Pick<SpecsClient, 'call'>, orgId: string, specId: string, refreshKey: unknown): { list: SpecOverlapList | null; reload(): Promise<void> } {
  const on = useFlag('specs.overlaps', orgId)
  const [list, setList] = useState<SpecOverlapList | null>(null)
  const round = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++round.current
    if (!on) return setList(null)
    try {
      const value = await client.call('specs.overlaps.list', { params: { orgId, specId } })
      if (mine === round.current) setList(value)
    } catch {
      // what is shown stays; the next event of the project reads it again
    }
  }, [client, on, orgId, specId])
  useEffect(() => {
    void reload()
    const running = round
    return () => {
      running.current++
    }
  }, [reload, refreshKey])
  return { list, reload }
}
