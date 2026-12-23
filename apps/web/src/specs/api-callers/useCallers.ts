/**
 * The callers of a contract's API while a component shows them (IMP-4): read once, again when `refreshKey` changes, and every
 * few seconds while the code is looked at. A read that fails keeps what is shown.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiCallers } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

export type CallersState = { status: 'loading' } | { status: 'ready'; value: ApiCallers } | { status: 'error'; error: unknown }

export const LOOKING_MS = 5_000

export function useCallers(client: Pick<SpecsClient, 'call'>, orgId: string, documentId: string, refreshKey: unknown = 0): { state: CallersState; reload(quiet: boolean): Promise<void> } {
  const [state, setState] = useState<CallersState>({ status: 'loading' })
  const round = useRef(0)

  const reload = useCallback(async (quiet: boolean) => {
    const mine = ++round.current
    if (!quiet) setState({ status: 'loading' })
    try {
      const value = await client.call('specs.apiCallers.get', { params: { orgId, documentId } })
      if (mine === round.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setState((now) => (quiet && now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId, documentId])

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
    else void reload(true)
  }, [reload, refreshKey])

  const looking = state.status === 'ready' && state.value.looking !== null
  useEffect(() => {
    if (!looking) return
    const timer = setInterval(() => void reload(true), LOOKING_MS)
    return () => clearInterval(timer)
  }, [looking, reload])
  return { state, reload }
}
