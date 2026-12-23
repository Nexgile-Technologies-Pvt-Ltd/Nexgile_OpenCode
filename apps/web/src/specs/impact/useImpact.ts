/**
 * The impact report of a spec while a component shows it (IMP-1): the newest one, or with `approval` the one an approval
 * was given with. It is read when `refreshKey` changes, and every few seconds while a new one is being worked out; a read
 * that fails keeps what is shown. The answer of a mark, or of holding rules, goes into the report at once, and a read that began before it is
 * thrown away, so that a mark never seems to be gone again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ImpactHeld, ImpactMarked, ImpactReport, SpecImpact } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { withHolds, withMarks } from './model'

export type ImpactState = { status: 'loading' } | { status: 'ready'; value: SpecImpact } | { status: 'error'; error: unknown }

/** The job tells the project's page when it is done; this is for a browser whose stream is not there. */
export const LOOKING_MS = 5_000

export interface ImpactReading {
  state: ImpactState
  reload(quiet: boolean): Promise<void>
  /** Shows an answer that a request brought: the report that is being made, or marks. */
  put(value: SpecImpact): void
  marked(answer: ImpactMarked): void
  held(answer: ImpactHeld): void
}

export function useImpact(client: Pick<SpecsClient, 'call'>, orgId: string, specId: string, approval: string | null = null, refreshKey: unknown = 0): ImpactReading {
  const [state, setState] = useState<ImpactState>({ status: 'loading' })
  const round = useRef(0)
  const reading = useRef(false)

  const reload = useCallback(async (quiet: boolean) => {
    const mine = ++round.current
    reading.current = true
    if (!quiet) setState({ status: 'loading' })
    try {
      const value = await client.call('specs.impact.get', { params: { orgId, specId }, query: approval ? { approval } : {} })
      if (mine === round.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === round.current) setState((now) => (quiet && now.status === 'ready' ? now : { status: 'error', error }))
    } finally {
      if (mine === round.current) reading.current = false
    }
  }, [client, orgId, specId, approval])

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

  const change = useCallback((next: (now: ImpactState) => ImpactState) => {
    const again = reading.current
    round.current++
    reading.current = false
    setState(next)
    if (again) void reload(true)
  }, [reload])
  const put = useCallback((value: SpecImpact) => change(() => ({ status: 'ready', value })), [change])
  const changeReport = useCallback((next: (report: ImpactReport) => ImpactReport) => change((now) => (now.status === 'ready' && now.value.report ? { status: 'ready', value: { ...now.value, report: next(now.value.report) } } : now)), [change])
  const marked = useCallback((answer: ImpactMarked) => changeReport((report) => withMarks(report, answer)), [changeReport])
  const held = useCallback((answer: ImpactHeld) => changeReport((report) => withHolds(report, answer)), [changeReport])
  return { state, reload, put, marked, held }
}
