/** The drafts of the agent as the page reads them (DRF-1): one that works is read again every two seconds, and everything that somebody presses shows what the platform answered. */
import { useEffect, useRef, useState } from 'react'
import type { CompanyMapDraftRun, CompanyMapDraftRuns, CompanyMapDraftRunSummary, CompanyMapDraftStart, MAP_DRAFT_ROUTES, PlatformClient } from '@nexgile/platform-client'
import { type Read, useAnswer } from '../../../cloud/use-answer'
import { useStep } from '../../../cloud/use-step'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { wayFromHere } from '../../../shell/router'

export type DraftsClient = Pick<PlatformClient<typeof MAP_DRAFT_ROUTES>, 'call'>

const WORKS_MS = 2_000
/** Somebody else may answer, or start one. */
const WAITS_MS = 15_000
const OVER_MS = 60_000

export interface RunsState extends Read<CompanyMapDraftRuns> {
  /** Those of the pages that somebody asked for, the newest first. */
  runs: CompanyMapDraftRunSummary[]
  more: (() => void) | null
  step: ReturnType<typeof useStep>
}
export function useRuns(client: DraftsClient, orgId: string): RunsState {
  const first = useAnswer(orgId, (signal) => client.call('companyMap.draftRuns.list', { params: { orgId }, query: {} }, { signal }))
  const [rest, setRest] = useState<{ of: string; runs: CompanyMapDraftRunSummary[]; next: string | null } | null>(null)
  const step = useStep()
  const { value, again, reading } = first
  usePeriodicRefresh(() => { if (!reading) again() }, WAITS_MS)
  const older = rest?.of === orgId ? rest : null
  const shown = new Set(value?.runs.map(({ id }) => id))
  const runs = [...(value?.runs ?? []), ...(older?.runs.filter(({ id }) => !shown.has(id)) ?? [])]
  const next = older ? older.next : value?.next ?? null
  return {
    ...first, runs, step,
    more: next === null ? null : () => step.run(async () => {
      const page = await client.call('companyMap.draftRuns.list', { params: { orgId }, query: { before: next } })
      setRest({ of: orgId, runs: [...(older?.runs ?? []), ...page.runs], next: page.next })
    }),
  }
}

export interface RunState extends Read<CompanyMapDraftRun> {
  stop: ReturnType<typeof useStep> & { press(): void }
  answer: ReturnType<typeof useStep> & { press(question: string, answer: string): void; /** The question that is answered now. */ of: string | null }
}
export function useRun(client: DraftsClient, orgId: string, runId: string): RunState {
  const params = { orgId, runId }
  const read = useAnswer(`${orgId}|${runId}`, (signal) => client.call('companyMap.draftRuns.get', { params }, { signal }))
  const { value, again, reading, put } = read
  const [stop, answer] = [useStep(), useStep()]
  const [of, setOf] = useState<string | null>(null)
  const state = value?.id === runId ? value.state : null
  usePeriodicRefresh(() => { if (!reading && !stop.busy && !answer.busy) again() }, state === 'waiting' ? WORKS_MS : state === 'asking' ? WAITS_MS : OVER_MS)
  // what was refused may be refused because it is another one by now
  const putOrRead = async (act: () => Promise<CompanyMapDraftRun>) => { try { put(await act()) } catch (refused) { again(); throw refused } }
  return {
    ...read, value: value?.id === runId ? value : null,
    stop: { ...stop, press: () => stop.run(() => putOrRead(() => client.call('companyMap.draftRuns.stop', { params, body: {} }))) },
    answer: { ...answer, of, press: (question, said) => { if (answer.busy) return; setOf(question); answer.run(() => putOrRead(() => client.call('companyMap.draftRuns.answer', { params, body: { question, answer: said } }))) } },
  }
}

export type NewDraft = Omit<CompanyMapDraftStart, 'id'>
/** Starts one. The same order that is sent once more after a lost line is the same draft, and one whose answer was lost is found again in `runs`, the drafts that the page reads. */
export function useStart(client: DraftsClient, orgId: string, runs: readonly { id: string }[], onStarted: (run: { id: string }, leadOn: ReturnType<typeof wayFromHere>) => void, onRefused: () => void) {
  const step = useStep()
  const sent = useRef<{ order: string; id: string; leadOn: ReturnType<typeof wayFromHere> } | null>(null)
  const isRefused = step.error !== null
  const begun = runs.find(({ id }) => id === sent.current?.id)?.id
  useEffect(() => { if (isRefused && begun !== undefined && sent.current) onStarted({ id: begun }, sent.current.leadOn) }, [isRefused, begun]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each draft, whatever was drawn again
  return {
    ...step,
    start: (order: NewDraft) => step.run(async () => {
      const text = JSON.stringify(order)
      // whoever goes on to another page meanwhile stays there
      const leadOn = wayFromHere()
      const { id } = sent.current = { order: text, id: sent.current?.order === text ? sent.current.id : crypto.randomUUID(), leadOn }
      try {
        onStarted(await client.call('companyMap.draftRuns.start', { params: { orgId }, body: { ...order, id } }), leadOn)
      } catch (refused) { onRefused(); throw refused }
    }),
  }
}
