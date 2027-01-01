/** PAS-2: the past work of a project as a page keeps it: read once, again when somebody changed it, and every few seconds while its history is read. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeatureTreeNode, PastWork, PastWorkItem, PastWorkItems } from '@nexgile/platform-client'
import { useLoaded, type Loaded } from '../../../settings/components/use-loaded'
import { useProjectEventsOf } from '../../design-docs/links-store'
import { useLongList, type LongList } from '../../components/use-long-list'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { AT_WORK_MS, isAtWork, pastWorkProblem, queryOf, type Correction, type PastProblem, type PastShow } from './model'

export interface PastParams {
  orgId: string
  projectId: string
}

/** The kinds of things whose events change what the page shows: the past work itself, a work item that was made of it, a feature, a phase. */
const RELEVANT: ReadonlySet<string> = new Set(['past_work', 'work_item', 'phase', 'document'])

export interface PastStore {
  state: Loaded<PastWork>
  /** Changes with everything that the lists of items have to be read again for. */
  round: number
  reload(): void
  refresh(): void
  /** An answer that holds the whole of it: shown at once, and the lists are read again. */
  set(past: PastWork): void
}

export function usePastWork(client: SpecsClient, { orgId, projectId }: PastParams): PastStore {
  const { state, reload, refresh, set } = useLoaded(`past-work:${projectId}`, () => client.call('specs.pastWork.get', { params: { orgId, projectId } }))
  const [round, setRound] = useState(0)
  const again = useCallback(() => {
    refresh()
    setRound((n) => n + 1)
  }, [refresh])
  useProjectEventsOf(orgId, projectId, (event) => RELEVANT.has(event.objectType), again)
  const atWork = state.status === 'ready' && isAtWork(state.data.reading)
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, AT_WORK_MS)
    // its last step brings the items and the phases
    return () => {
      clearInterval(timer)
      setRound((n) => n + 1)
    }
  }, [atWork, refresh])
  const put = useCallback((past: PastWork) => {
    set(past)
    setRound((n) => n + 1)
  }, [set])
  return { state, round, reload, refresh: again, set: put }
}

/** The items of one phase, or of one kind, page by page. */
export function usePastItems(client: SpecsClient, params: PastParams, which: { phase: string } | { show: Exclude<PastShow, ''> }, round: number): LongList<PastWorkItem, PastWorkItems> {
  const query = 'phase' in which ? { phase: which.phase } : queryOf(which.show)
  const list = useLongList<PastWorkItem, PastWorkItems>({
    of: `${params.projectId}:${JSON.stringify(query)}`,
    read: (cursor) => client.call('specs.pastWork.items', { params, query: { ...query, ...(cursor ? { cursor } : {}) } }),
    keyOf: (item) => item.id,
  })
  const { reads } = list
  const seen = useRef(round)
  useEffect(() => {
    if (seen.current === round) return
    seen.current = round
    void reads.refresh()
  }, [reads, round])
  return list
}

export type Send = (correction: Correction) => Promise<PastProblem | null>

/** One correction after the other. A refusal comes back as words; what is there now is read again in any case. */
export function useCorrections(client: SpecsClient, params: PastParams, store: Pick<PastStore, 'set' | 'refresh'>, locale: string): Send {
  const latest = useRef({ client, params, store, locale })
  latest.current = { client, params, store, locale }
  return useCallback(async (correction) => {
    const { client, params, store, locale } = latest.current
    try {
      store.set(await client.call('specs.pastWork.correct', { params, body: correction }))
      return null
    } catch (error) {
      const problem = pastWorkProblem(error, locale)
      if (problem.stale) store.refresh()
      return problem
    }
  }, [])
}

export interface FeatureChoice {
  id: string
  title: string
  /** 1 at the top. */
  level: number
}
const choicesOf = (nodes: readonly FeatureTreeNode[]): FeatureChoice[] => nodes.map(({ id, title, level }) => ({ id, title, level }))

/** Null until they are there. Whoever asks after they could not be read reads them again. */
export type PastFeatures = readonly FeatureChoice[] | 'notRead' | null

/** The features of the project, asked for when somebody first wants to choose one. */
export function useFeatureChoices(client: SpecsClient, { orgId, projectId }: PastParams): { features: PastFeatures; ask(): void } {
  const [features, setFeatures] = useState<PastFeatures>(null)
  const asked = useRef(false)
  const ask = useCallback(() => {
    if (asked.current) return
    asked.current = true
    setFeatures(null)
    client.call('specs.features.tree', { params: { orgId, projectId } }).then(
      (tree) => setFeatures(choicesOf(tree.items)),
      () => {
        asked.current = false
        setFeatures('notRead')
      },
    )
  }, [client, orgId, projectId])
  return { features, ask }
}
