import { useCallback, useEffect, useRef, useState } from 'react'
import type { SpecPublication } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PUBLISHING_POLL_MS } from './model'

/** Otherwise the line is read with the page's events, and now and then. */
const QUIET_MS = 60_000

/**
 * Where a spec is published (SRC-17), read when the page opens, each time `refreshKey` changes (an approval, a reopened
 * phase), and every few seconds while it is being published. A read that fails keeps what is shown and says nothing: the page
 * is about the spec.
 */
export function usePublication(client: Pick<SpecsClient, 'call'>, orgId: string, specId: string, refreshKey: unknown) {
  const [publication, setPublication] = useState<SpecPublication | null>(null)
  const [isRead, setRead] = useState(false)
  const round = useRef(0)
  const latest = useRef(publication)
  latest.current = publication
  const reload = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await client.call('specs.publication.get', { params: { orgId, specId } })
      if (mine === round.current) setPublication(value)
    } catch {
      // what is shown stays; the next event of the project reads it again
    }
    if (mine === round.current) setRead(true)
  }, [client, orgId, specId])
  useEffect(() => {
    void reload()
    // the event of an approval can be here before the spec is marked as due
    const again = setTimeout(() => {
      if (latest.current?.target) void reload()
    }, PUBLISHING_POLL_MS)
    const running = round
    return () => {
      clearTimeout(again)
      running.current++
    }
  }, [reload, refreshKey])
  const busy = publication?.enabled === true && (publication.state === 'waiting' || publication.nextTryAt !== null)
  usePeriodicRefresh(() => {
    if (publication?.target) void reload()
  }, busy ? PUBLISHING_POLL_MS : QUIET_MS)
  return {
    publication,
    isReading: publication === null && !isRead,
    reload,
    /** What an action answered; an older read that is still on its way is not shown over it. */
    replace(value: SpecPublication) {
      round.current++
      setPublication(value)
    },
  }
}
