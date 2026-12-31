/**
 * Which model judges on the page "Checks by a model", and how often it was right (GRD-4). Only the model of an area for tests can be asked from here: Studio has
 * none of its own, and a text never goes to an area with real work.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { memberAllows, type StudioProject, type StudioRuleMeasure, type StudioRuleMeasures, type StudioRuleMeasuresArea, type StudioRuntime, studioRightAllows, type StudioWhichRules } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import type { StudioClient } from '../home-store'
import { useKept, useKeptFresh } from '../tests/use-kept'

export interface JudgingPlace {
  key: string
  runtimeId: string
  area: string
  /** Of the Runtime. */
  name: string
  models: ReadonlyArray<{ role: string; model: string }>
}
/** The connected areas for tests that take a text from Studio. */
export const judgingPlaces = ({ runtimes }: { runtimes: readonly StudioRuntime[] }): JudgingPlace[] =>
  runtimes.flatMap(({ id, name, state, areas }) => (state === 'connected' ? areas.filter(({ texts }) => texts).map(({ id: area, models }) => ({ key: `${id} ${area}`, runtimeId: id, area, name, models })) : []))

export interface Judging {
  /** Null: still reading. */
  places: readonly JudgingPlace[] | null
  place: JudgingPlace | null
  choosePlace(key: string): void
  /** The projects for which the person may give an order to a Runtime. */
  projects: readonly StudioProject[]
  project: StudioProject | null
  chooseProject(id: string): void
  measures: StudioRuleMeasures | null
  /** What the Runtimes have told of this place. Null: nothing. */
  told: StudioRuleMeasuresArea | null
  error: unknown
  isReading: boolean
  again(): void
}

/** `revision`: another one when somebody changed the version. */
export function useJudging(client: StudioClient, org: Pick<CurrentOrg, 'orgId' | 'role' | 'studioApprover' | 'auditor'>, rules: StudioWhichRules, revision: string): Judging {
  const { orgId } = org
  const readRuntimes = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId } }, { signal }), [client, orgId])
  const readProjects = useCallback((signal: AbortSignal) => client.call('studio.projects.list', { params: { orgId } }, { signal }), [client, orgId])
  // a new revision is another question, so the callback is another one too
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const readMeasures = useCallback((signal: AbortSignal) => client.call('studio.contentRules.measures', { params: { orgId }, query: { rules } }, { signal }), [client, orgId, rules, revision])
  const [runtimes, projects, measures] = [useKeptFresh(readRuntimes), useKept(readProjects), useKept(readMeasures)]
  const [chosen, setChosen] = useState<{ place: string | null; project: string | null }>({ place: null, project: null })
  const places = useMemo(() => runtimes.value && judgingPlaces(runtimes.value), [runtimes.value])
  const place = places?.find(({ key }) => key === chosen.place) ?? places?.[0] ?? null
  const mine = useMemo(() => (projects.value?.projects ?? []).filter((project) => memberAllows(org, 'studio.package.edit') && studioRightAllows(project, 'studio.package.edit')), [projects.value, org])
  const project = mine.find(({ id }) => id === chosen.project) ?? mine[0] ?? null
  const told = (place && measures.value?.areas.find(({ runtime, area }) => runtime.id === place.runtimeId && area === place.area)) ?? null
  const [{ again: runtimesAgain }, { again: projectsAgain }, { again: measuresAgain }] = [runtimes, projects, measures]
  const again = useCallback(() => { runtimesAgain(); projectsAgain(); measuresAgain() }, [runtimesAgain, projectsAgain, measuresAgain])
  return {
    places, place, choosePlace: (key) => setChosen((was) => ({ ...was, place: key })), projects: mine, project, chooseProject: (id) => setChosen((was) => ({ ...was, project: id })),
    measures: measures.value, told, error: runtimes.error ?? projects.error ?? measures.error, isReading: runtimes.reading || projects.reading || measures.reading, again,
  }
}

export interface Measured {
  measure: StudioRuleMeasure | null
  /** Of so many texts. */
  texts: number
}
export interface Measuring {
  /** The rule whose texts are judged now, and those that wait. */
  running: string | null
  waiting: readonly string[]
  /** What was measured here, newer than what the Runtimes have told. */
  measured: ReadonlyMap<string, Measured>
  /** Why the last one ended before its last text. */
  problem: { rule: string; what: 'away' | 'no_model' } | { rule: string; error: unknown } | null
  /** `again`: from the first text on. */
  start(rules: readonly string[], again: boolean): void
  stop(): void
}

/** One rule after the other, and each in requests of some seconds: the Runtime goes on where it was. */
export function useMeasuring(client: StudioClient, orgId: string, rules: StudioWhichRules, revision: string, place: JudgingPlace | null, projectId: string | null, onMeasured: (rule: string, measured: Measured) => void): Measuring {
  const at = `${rules} ${revision} ${place?.key ?? ''}`
  const [state, setState] = useState<{ at: string; running: string | null; waiting: readonly string[]; problem: Measuring['problem']; measured: ReadonlyMap<string, Measured> }>({ at, running: null, waiting: [], problem: null, measured: new Map() })
  const running = useRef<AbortController | null>(null)
  const said = useRef(onMeasured)
  said.current = onMeasured
  const stop = useCallback(() => {
    running.current?.abort()
    running.current = null
    setState((was) => ({ ...was, running: null, waiting: [] }))
  }, [])
  // another version or another area: what is measured now is about something that the page does not show any more
  useEffect(() => stop, [at, stop])
  const start = (asked: readonly string[], again: boolean): void => {
    if (running.current || !place || projectId === null || asked.length === 0) return
    const now = (running.current = new AbortController())
    const set = (change: (was: typeof state) => typeof state) => { if (!now.signal.aborted) setState((was) => change(was.at === at ? was : { at, running: null, waiting: [], problem: null, measured: new Map() })) }
    void (async () => {
      for (const [index, rule] of asked.entries()) {
        set((was) => ({ ...was, running: rule, waiting: asked.slice(index + 1), problem: null }))
        let of = -1
        for (let isFirst = true; ; isFirst = false) {
          try {
            const answer = await client.call('studio.contentRules.measure', { params: { orgId }, body: { rules, projectId, runtimeId: place.runtimeId, area: place.area, rule, ...(again && isFirst && { again }) } }, { signal: now.signal })
            const one: Measured = { measure: answer.measure, texts: answer.texts }
            set((was) => ({ ...was, measured: new Map(was.measured).set(rule, one) }))
            const next = answer.measure?.of ?? 0
            const isDone = next >= answer.texts
            // it came no further, so asking once more would not help
            if (!isDone && (answer.problem !== null || next <= of)) {
              set((was) => ({ ...was, running: null, waiting: [], problem: { rule, what: answer.problem ?? 'away' } }))
              if (running.current === now) running.current = null
              return
            }
            of = next
            if (!isDone) continue
            if (!now.signal.aborted) said.current(rule, one)
            break
          } catch (error) {
            set((was) => ({ ...was, running: null, waiting: [], problem: { rule, error } }))
            if (running.current === now) running.current = null
            return
          }
        }
      }
      set((was) => ({ ...was, running: null, waiting: [] }))
      if (running.current === now) running.current = null
    })()
  }
  const isNow = state.at === at
  return { running: isNow ? state.running : null, waiting: isNow ? state.waiting : [], measured: isNow ? state.measured : new Map(), problem: isNow ? state.problem : null, start, stop }
}
