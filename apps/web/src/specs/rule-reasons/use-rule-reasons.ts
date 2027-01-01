/** SOU-5: the reasons of a project's rules as a page keeps them: read once, again when somebody changed something, and every few seconds while they are compared. */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { ListRuleReasonsQuery, RuleReasonRow, RuleReasonRows, RuleReasons, RuleWishRow, RuleWishRows } from '@nexgile/platform-client'
import { useLoaded, type Loaded } from '../../settings/components/use-loaded'
import { roomIn } from '../components/text-scale'
import { useLongList, type LongList } from '../components/use-long-list'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { AT_WORK_MS, isAtWork, type Show } from './model'

export interface ReasonParams {
  orgId: string
  projectId: string
}

/** The kinds of things whose events change what the page shows: the comparison and what people say, and the texts that the rules stand in. */
const RELEVANT: ReadonlySet<string> = new Set(['rule_reasons', 'document'])

export interface ReasonStore {
  state: Loaded<RuleReasons>
  /** Changes with everything that the lists and the card of a rule have to be read again for. */
  round: number
  reload(): void
  refresh(): void
  /** An answer that holds the numbers: shown at once, and the lists are read again. */
  set(reasons: RuleReasons): void
}

export function useRuleReasons(client: SpecsClient, { orgId, projectId }: ReasonParams): ReasonStore {
  const { state, reload, refresh, set } = useLoaded(`rule-reasons:${projectId}`, () => client.call('specs.ruleReasons.get', { params: { orgId, projectId } }))
  const [round, setRound] = useState(0)
  const again = useCallback(() => {
    refresh()
    setRound((n) => n + 1)
  }, [refresh])
  useProjectEventsOf(orgId, projectId, (event) => RELEVANT.has(event.objectType), again)
  const atWork = state.status === 'ready' && isAtWork(state.data.check)
  useEffect(() => {
    if (!atWork) return
    // the numbers grow while it is compared, and the list with them
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') again()
    }, AT_WORK_MS)
    return () => {
      clearInterval(timer)
      setRound((n) => n + 1)
    }
  }, [atWork, again])
  const put = useCallback((reasons: RuleReasons) => {
    set(reasons)
    setRound((n) => n + 1)
  }, [set])
  return { state, round, reload, refresh: again, set: put }
}

/** A list that is read again, as long as it is, with every new `round`. */
function useAgain({ reads }: { reads: { refresh(): Promise<unknown> } }, round: number): void {
  const seen = useRef(round)
  useEffect(() => {
    if (seen.current === round) return
    seen.current = round
    void reads.refresh()
  }, [reads, round])
}

export type RuleRowsPage = RuleReasonRows & { items: RuleReasonRow[] }
export type RuleRowsList = LongList<RuleReasonRow, RuleRowsPage>
/** The rules, all or those of one number, a hundred at a time. */
export function useRuleRows(client: SpecsClient, params: ReasonParams, show: Exclude<Show, 'wishes'>, search: string, round: number): RuleRowsList {
  const query: ListRuleReasonsQuery = { ...(show === '' ? {} : { state: show }), ...(search === '' ? {} : { search }) }
  const list = useLongList<RuleReasonRow, RuleRowsPage>({
    of: `${params.projectId}:${JSON.stringify(query)}`,
    read: async (cursor) => {
      const page = await client.call('specs.ruleReasons.rules', { params, query: { ...query, ...(cursor ? { cursor } : {}) } })
      return { ...page, items: page.rules }
    },
    keyOf: (row) => row.ruleId,
    keeps: true,
  })
  useAgain(list, round)
  return list
}

export type WishRowsPage = RuleWishRows & { items: RuleWishRow[] }
/** The tickets and change requests that fit no rule, a hundred at a time. */
export function useWishRows(client: SpecsClient, params: ReasonParams, search: string, round: number): LongList<RuleWishRow, WishRowsPage> {
  const list = useLongList<RuleWishRow, WishRowsPage>({
    of: `${params.projectId}:${search}`,
    read: async (cursor) => {
      const page = await client.call('specs.ruleReasons.wishes', { params, query: { ...(search === '' ? {} : { search }), ...(cursor ? { cursor } : {}) } })
      return { ...page, items: page.wishes }
    },
    keyOf: (row) => row.wish.id,
    keeps: true,
  })
  useAgain(list, round)
  return list
}

/** Whether a box has room for `px` and more, in letters of 16 pixels; false until it is measured. */
export function useHasRoom(box: RefObject<HTMLElement>, px: number): boolean {
  const [has, setHas] = useState(false)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setHas(roomIn(element) >= px)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [box, px])
  return has
}
