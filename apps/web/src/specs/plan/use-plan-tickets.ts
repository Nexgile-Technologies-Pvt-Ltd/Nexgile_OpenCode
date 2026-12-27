/**
 * The tickets of a spec's plan while a component shows them: read again when `refreshKey` changes, and every few seconds
 * while tickets are made. The plan needs none of it: a read that fails leaves out the tickets, or keeps what is there.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlanTickets } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { nextLook } from './tickets-model'

export function usePlanTickets(client: SpecsClient, orgId: string, specId: string, refreshKey: unknown): { tickets: PlanTickets | null; reload(): Promise<void>; show(next: PlanTickets): void } {
  const [tickets, setTickets] = useState<PlanTickets | null>(null)
  const round = useRef(0)
  /** An answer of a request of the person: what was asked for before it is older. */
  const show = useCallback((next: PlanTickets) => {
    round.current++
    setTickets(next)
  }, [])
  const reload = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await client.call('specs.workItems.planTickets', { params: { orgId, specId } })
      if (mine === round.current) setTickets(value)
    } catch {
      // the next event or look reads it again
    }
  }, [client, orgId, specId])
  useEffect(() => {
    void reload()
    const running = round
    return () => {
      running.current++
    }
  }, [reload, refreshKey])
  const wait = nextLook(tickets)
  useEffect(() => {
    if (wait === null) return
    const timer = setInterval(() => void reload(), wait)
    return () => clearInterval(timer)
  }, [wait, reload])
  return { tickets, reload, show }
}
