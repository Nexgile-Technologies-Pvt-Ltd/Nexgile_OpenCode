/**
 * NXT-1: one list of what to do in other systems, as new as it is there: read again when the project tells of a change of it, and every
 * second while something is under way. The answer of a press is shown at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OutsideAction, OutsideChangeBody, OutsideList, OutsideLists } from '@nexgile/platform-client'
import { codeOf, reasonOf } from '../../shell/errors'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { isComing, sentOf } from './model'

export type OutsideClient = Pick<SpecsClient, 'call'>
export const COMING_MS = 1_000
/** What takes long is asked for less often. */
export const LONG_COMING_MS = 5_000
const LONG_AFTER = 30

export type OutsideProblem = SpecsProblem & { stale?: boolean }
const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  changed_meanwhile: 'specs.outsideActions.refused.changedMeanwhile',
  entry_state: 'specs.outsideActions.refused.entryState',
  not_allowed: 'specs.outsideActions.refused.notAllowed',
  hindered: 'specs.outsideActions.refused.hindered',
  list_full: 'specs.outsideActions.refused.listFull',
  looking: 'specs.outsideActions.refused.looking',
  nothing_to_look_at: 'specs.outsideActions.refused.nothingToLookAt',
  not_yours: 'specs.outsideActions.refused.notYours',
}
/** Somebody was faster: the sentence says so, and the list is read again. */
export function outsideProblem(error: unknown): OutsideProblem {
  const key = codeOf(error) === 'conflict' ? CONFLICT_KEYS[reasonOf(error) ?? ''] : undefined
  if (key) return { key, stale: true }
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, key: 'specs.outsideActions.refused.gone', stale: true } : problem
}

export const isOfLists = (event: { type: string }): boolean => event.type === 'outside_action_list.changed'

/** Reads again while `coming`: soon at first, then less often. */
export function useSoonAgain(coming: boolean, shown: unknown, again: () => void): void {
  const rounds = useRef(0)
  useEffect(() => {
    if (!coming) {
      rounds.current = 0
      return
    }
    const timer = setTimeout(() => {
      rounds.current++
      again()
    }, rounds.current < LONG_AFTER ? COMING_MS : LONG_COMING_MS)
    return () => clearTimeout(timer)
  }, [coming, shown, again])
}

export type OpenListState = { status: 'loading' } | { status: 'ready'; list: OutsideList } | { status: 'error'; problem: OutsideProblem; error: unknown }
export type ListAction = 'approve' | 'leave_out' | 'bring_back' | 'change' | 'again' | 'back'
export interface OpenList {
  state: OpenListState
  /** What was pressed and is not answered yet, and for which entry. */
  busy: { action: ListAction; entryId: string | null } | null
  problem: OutsideProblem | null
  clear(): void
  retry(): void
  reload(): void
  /** Each says whether it was done. */
  approve(entries: ReadonlyArray<Pick<OutsideAction, 'id' | 'version' | 'digest'>>): Promise<boolean>
  leaveOut(entryIds: readonly string[], out: boolean): Promise<boolean>
  change(entryId: string, body: OutsideChangeBody): Promise<boolean>
  again(entryId: string): Promise<boolean>
  back(entryId: string): Promise<boolean>
}

export function useOutsideList(client: OutsideClient, { orgId, projectId }: { orgId: string; projectId: string }, listId: string): OpenList {
  const params = useMemo(() => ({ orgId, projectId, listId }), [orgId, projectId, listId])
  /** An answer to a press is newer than the read that was under way. */
  const [answered, setAnswered] = useState<OutsideList | null>(null)
  const read = useCallback(() => client.call('specs.outsideActions.get', { params }), [client, params])
  const { state, reload } = useQuietRead(read, orgId, null, { isGone: true })
  const readList = state.status === 'ready' ? state.value : null
  useEffect(() => setAnswered(null), [readList, listId])
  const list = answered ?? readList
  const reloadNow = useCallback(() => void reload(true), [reload])
  useProjectEventsOf(orgId, projectId, isOfLists, reloadNow)
  useSoonAgain(list !== null && isComing(list), list, reloadNow)

  const [busy, setBusy] = useState<OpenList['busy']>(null)
  const { problem, send, busy: isSending, clear } = useSendOf(outsideProblem, reloadNow)
  const shown = useRef(list)
  shown.current = list
  const act = async (action: ListAction, entryId: string | null, work: () => Promise<OutsideList | OutsideAction>) => {
    let isDone = false
    await send(async () => {
      setBusy({ action, entryId })
      const answer = await work()
      const now = shown.current
      if ('entries' in answer) setAnswered(answer)
      else if (now) setAnswered({ ...now, entries: now.entries.map((e) => (e.id === answer.id ? answer : e)) })
      isDone = true
    })
    return isDone
  }
  return {
    state: list ? { status: 'ready', list } : state.status === 'error' ? { status: 'error', problem: outsideProblem(state.error), error: state.error } : { status: 'loading' },
    busy: isSending ? busy : null,
    problem,
    clear,
    retry: () => void reload(false),
    reload: reloadNow,
    approve: (entries) => act('approve', null, () => client.call('specs.outsideActions.approve', { params, body: { entries: sentOf(entries) } })),
    leaveOut: (entryIds, out) => act(out ? 'leave_out' : 'bring_back', entryIds.length === 1 ? entryIds[0]! : null, () => client.call('specs.outsideActions.leaveOut', { params, body: { entryIds: [...entryIds], out } })),
    change: (entryId, body) => act('change', entryId, () => client.call('specs.outsideActions.change', { params: { ...params, entryId }, body })),
    again: (entryId) => act('again', entryId, () => client.call('specs.outsideActions.again', { params: { ...params, entryId } })),
    back: (entryId) => act('back', entryId, () => client.call('specs.outsideActions.back', { params: { ...params, entryId } })),
  }
}

/** All lists of the project, the newest first, with a further page behind a press. */
export function useOutsideLists(client: OutsideClient, { orgId, projectId }: { orgId: string; projectId: string }) {
  /** Up to which list the person looked back: read again as far, so that nothing jumps. */
  const [pages, setPages] = useState(1)
  const [isMore, setMore] = useState(false)
  const read = useCallback(async (): Promise<OutsideLists> => {
    let all: OutsideLists | null = null
    for (let page = 0; page < pages; page++) {
      const before = all?.lists.at(-1)?.id
      const next: OutsideLists = await client.call('specs.outsideActions.lists', { params: { orgId, projectId }, query: before ? { before } : {} })
      all = all ? { ...next, lists: [...all.lists, ...next.lists] } : next
      if (!next.more) break
    }
    return all!
  }, [client, orgId, projectId, pages])
  const { state, reload } = useQuietRead(read, orgId, null)
  const [last, setLast] = useState<OutsideLists | null>(null)
  useEffect(() => {
    if (state.status !== 'ready') return
    setLast(state.value)
    setMore(false)
  }, [state])
  const again = useCallback(() => void reload(true), [reload])
  useProjectEventsOf(orgId, projectId, isOfLists, again)
  const lists = state.status === 'ready' ? state.value : last
  useSoonAgain(lists?.lists.some((l) => l.state === 'looking' || l.counts.working > 0) ?? false, lists, again)
  return {
    lists,
    problem: state.status === 'error' && !lists ? outsideProblem(state.error) : null,
    isMore,
    more: () => {
      setMore(true)
      setPages((now) => now + 1)
    },
    retry: () => void reload(false),
  }
}
