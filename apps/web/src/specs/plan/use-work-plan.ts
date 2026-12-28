/**
 * The plan of a spec while a component shows it: read again when `refreshKey` changes, which the page does on each event
 * of the project, and now and then while an agent works on it. A read that fails keeps what is on the screen.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SpecWorkPlan } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useReadAgain } from '../items/run/run-live'
import { RUN_OVER_POLL_MS } from '../items/run/run-model'
import { isBeingBuilt } from './build-model'

export type PlanState = { status: 'loading' } | { status: 'ready'; value: SpecWorkPlan } | { status: 'error'; error: unknown }

export function useWorkPlan(client: SpecsClient, orgId: string, specId: string, refreshKey: unknown = 0): { state: PlanState; reload(quiet?: boolean): Promise<void> } {
  const [state, setState] = useState<PlanState>({ status: 'loading' })
  const round = useRef(0)
  const reload = useCallback(async (quiet = true) => {
    const mine = ++round.current
    if (!quiet) setState({ status: 'loading' })
    try {
      const value = await client.call('specs.workItems.plan', { params: { orgId, specId } })
      if (mine === round.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setState(now => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId, specId])
  useEffect(() => {
    void reload(false)
    const running = round
    return () => {
      running.current++
    }
  }, [reload])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) first.current = false
    else void reload()
  }, [reload, refreshKey])
  useReadAgain(reload, state.status === 'ready' && isBeingBuilt(state.value) ? RUN_OVER_POLL_MS : null)
  return { state, reload }
}
