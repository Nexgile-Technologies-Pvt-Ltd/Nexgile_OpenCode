/** OLD-5: a sample of the rules of an old system, read again after every event of the project, and the rule that the reader grades (grading.ts). */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { GradeRuleBody, RuleSample, RuleSampleView, RuleToGrade } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { safeStorage } from '../agent/chat/drawer-state'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import { GradingStore, type GradingSnapshot } from './grading'
import { changesRule } from '../rule-checks/model'
import { isSwitchedOff, sampleProblem, type SampleProblem } from './model'

export const SAMPLE_REFRESH_MS = 60_000
/** So often an answer that is kept is tried again, beside each time the browser says that it is online. */
export const TRY_AGAIN_MS = 10_000

export interface SampleRead {
  view: RuleSampleView | null
  /** The view is of another sample than the one asked for: that one is on its way. */
  isOther: boolean
  isOff: boolean
  problem: SampleProblem | null
  readAgain(): void
  /** An answer to a change: what was asked for before is older than it. */
  show(sample: RuleSample): void
}

/** `sampleId` null: the newest one. `seq` counts the events of the project. */
export function useSample(client: Pick<SpecsClient, 'call'>, { orgId, projectId }: ProjectParams, systemId: string, sampleId: string | null, seq: number): SampleRead {
  const [read, setRead] = useState<{ of: string | null; view: RuleSampleView } | null>(null)
  const [problem, setProblem] = useState<SampleProblem | null>(null)
  const [isOff, setOff] = useState(false)
  const round = useRef(0)
  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const view = await client.call('specs.ruleSamples.get', { params: { orgId, projectId }, query: { system: systemId, ...(sampleId ? { sample: sampleId } : {}) } })
      if (mine !== round.current) return
      setRead({ of: sampleId, view })
      setProblem(null)
      setOff(false)
    } catch (error) {
      if (mine !== round.current) return
      setOff(isSwitchedOff(error))
      setProblem(sampleProblem(error))
    }
  }, [client, orgId, projectId, systemId, sampleId])
  useEffect(() => {
    void load()
    return () => {
      round.current += 1
    }
  }, [load, seq])
  usePeriodicRefresh(() => void load(), SAMPLE_REFRESH_MS)
  const readAgain = useCallback(() => void load(), [load])
  const show = useCallback((sample: RuleSample) => {
    round.current += 1
    setProblem(null)
    setRead((now) => {
      if (!now) return now
      const { id, number, createdAt, state, goal, size, graded, figure } = sample
      const head = { id, number, createdAt, state, goal, size, graded, figure }
      const others = now.view.samples.filter((s) => s.id !== id)
      return { of: now.of, view: { ...now.view, sample, samples: [head, ...others].toSorted((a, b) => b.number - a.number) } }
    })
  }, [])
  return { view: read?.view ?? null, isOther: read !== null && read.of !== sampleId, isOff, problem, readAgain, show }
}

export interface Grading extends GradingSnapshot {
  grade(rule: RuleToGrade, body: GradeRuleBody): void
  tryAgain(): void
}

/** The rule that the reader grades of this sample. `seq`: something happened in the project, so a rule may be free now. */
export function useGrading({ client, params: { orgId, projectId }, userId, sampleId, seq, onSample, onStale }: {
  client: Pick<SpecsClient, 'call'>
  params: ProjectParams
  userId: string
  sampleId: string
  seq: number
  onSample(sample: RuleSample): void
  onStale(): void
}): Grading {
  const did = useRef({ onSample, onStale })
  did.current = { onSample, onStale }
  const store = useMemo(
    () => new GradingStore({ client, params: { orgId, projectId, sampleId }, userId, storage: safeStorage(), onSample: (sample) => did.current.onSample(sample), onStale: () => did.current.onStale() }),
    [client, orgId, projectId, sampleId, userId],
  )
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    store.open(true)
    // the first rule, or first an answer that a page of before could not send
    void store.tryAgain()
    return () => store.open(false)
  }, [store])

  // somebody's 15 minutes are over, or a rule that nobody knew has another one in its place
  const isWaiting = snapshot.status === 'ready' && snapshot.rule === null
  const seen = useRef(seq)
  useEffect(() => {
    if (seen.current === seq) return
    seen.current = seq
    if (isWaiting) void store.next()
  }, [isWaiting, seq, store])
  usePeriodicRefresh(() => void (isWaiting && store.next()), SAMPLE_REFRESH_MS)

  // its lines of code and its words are those of now, and not those of the moment it came to the screen
  useProjectEventsOf(orgId, projectId, (event) => changesRule(event, snapshot.rule?.feature?.id), () => void store.again())

  const isKept = snapshot.status === 'kept'
  usePeriodicRefresh(() => void (isKept && store.tryAgain()), TRY_AGAIN_MS)
  useEffect(() => {
    if (!isKept) return
    const onOnline = () => void store.tryAgain()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [isKept, store])
  return useMemo(() => ({ ...snapshot, grade: (rule, body) => void store.grade(rule, body), tryAgain: () => void store.tryAgain() }), [snapshot, store])
}
