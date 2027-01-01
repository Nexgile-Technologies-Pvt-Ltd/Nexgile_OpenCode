/**
 * SOU-3: what changed in the open page (`specs.valueChanges.list`), and the one that the person looks at with its places (`…get`). Both are read
 * again when the project tells of a changed value, of a suggestion or of a comment, and every second while something is still coming.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ValueChange, ValueChangeAction, ValueChangeSummary } from '@nexgile/platform-client'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecDocumentContext } from '../editor/registries'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useSendOf } from '../hooks/use-send'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { isComing } from './model'

export type ValuesClient = Pick<SpecsClient, 'call'>
export const COMING_MS = 1_000
/** An agent that takes long is asked for less often. */
export const LONG_COMING_MS = 5_000
const LONG_AFTER = 30

export type ValueProblem = SpecsProblem & { stale?: boolean }
const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  change_state: 'specs.valueChange.problem.state',
  nothing_to_change: 'specs.valueChange.problem.nothing',
  item_exists: 'specs.valueChange.problem.itemExists',
}
/** Somebody was faster: the sentence says so, and the list is read again. */
export function valueProblem(error: unknown): ValueProblem {
  const key = codeOf(error) === 'conflict' ? CONFLICT_KEYS[reasonOf(error) ?? ''] : undefined
  if (key) return { key, stale: true }
  const problem = specsProblem(error)
  return problem.gone ? { ...problem, key: 'specs.valueChange.problem.gone', stale: true } : problem
}

/** Something about a changed value: its own event, a suggestion or a comment of it that somebody decided, or a page that says something else now. */
const isOurs = (type: string): boolean => /^(?:value_change|suggestion|suggestions|comment|comments|thread|comment_thread|document)\./.test(type)

/** What one answer of a decision changes: the list knows it before it is read again. */
export interface ValueChangesOpen {
  /** Null until it was read; empty also when it could not be read: the page itself does not depend on it. */
  list: ValueChangeSummary[] | null
  /** So many more wait for a decision than the list has. */
  more: number
  reload(): void
}
export function useValueChangeList(client: ValuesClient, ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId'>, isOn: boolean): ValueChangesOpen {
  const { orgId, projectId, documentId } = ctx
  const read = useCallback(
    async () => (isOn ? await client.call('specs.valueChanges.list', { params: { orgId, projectId }, query: { documentId } }) : { changes: [] }),
    [client, isOn, orgId, projectId, documentId],
  )
  const { state, reload } = useQuietRead(read, orgId, null)
  const hasSome = state.status === 'ready' && state.value.changes.length > 0
  // whoever types tells of a stored page every few seconds: only the list that shows something follows that
  useProjectEventsOf(orgId, isOn ? projectId : null, (event) => event.type.startsWith('value_change.') || (hasSome && isOurs(event.type)), () => void reload(true))
  return { list: state.status === 'loading' ? null : state.status === 'ready' ? state.value.changes : [], more: (state.status === 'ready' && state.value.more) || 0, reload: useCallback(() => void reload(true), [reload]) }
}

export interface OpenValueChange {
  state: { status: 'loading' } | { status: 'ready'; change: ValueChange } | { status: 'error'; problem: ValueProblem }
  busy: ValueChangeAction | null
  problem: ValueProblem | null
  /** Reads it again after a failure. */
  retry(): void
  /** Whether it was done: what was ticked stays ticked after a press that did not arrive. */
  act(action: ValueChangeAction, placeIds?: readonly string[]): Promise<boolean>
}

/** One change with its places. `onActed`: the list of the page is another one now. */
export function useValueChange(client: ValuesClient, { orgId, projectId }: { orgId: string; projectId: string }, changeId: string, onActed: () => void): OpenValueChange {
  const params = useMemo(() => ({ orgId, projectId, changeId }), [orgId, projectId, changeId])
  /** An answer to a press is newer than the read that was under way. */
  const [answered, setAnswered] = useState<ValueChange | null>(null)
  const read = useCallback(() => client.call('specs.valueChanges.get', { params }), [client, params])
  const { state, reload } = useQuietRead(read, orgId, null, { isGone: true })
  const readValue = state.status === 'ready' ? state.value : null
  useEffect(() => setAnswered(null), [readValue, changeId])
  const change = answered ?? readValue
  const again = useCallback(() => void reload(true), [reload])
  useProjectEventsOf(orgId, projectId, (event) => isOurs(event.type), again)

  const rounds = useRef(0)
  const coming = change !== null && isComing(change)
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
  }, [coming, change, again])
  // what the job ended with counts in the list of the page, too
  const wasComing = useRef(coming)
  useEffect(() => {
    if (wasComing.current && !coming) onActed()
    wasComing.current = coming
  }, [coming, onActed])

  const [busy, setBusy] = useState<ValueChangeAction | null>(null)
  const { problem, send, busy: isSending } = useSendOf(valueProblem, again)
  const act = async (action: ValueChangeAction, placeIds: readonly string[] = []) => {
    let isDone = false
    await send(async () => {
      setBusy(action)
      const body = { placeIds: [...placeIds] }
      const made = await (action === 'back' ? client.call('specs.valueChanges.back', { params })
        : action === 'item' ? client.call('specs.valueChanges.item', { params })
        : action === 'change' ? client.call('specs.valueChanges.change', { params, body })
        : action === 'flag' ? client.call('specs.valueChanges.flag', { params, body })
        : client.call('specs.valueChanges.other', { params, body }))
      setAnswered(made)
      onActed()
      isDone = true
    })
    return isDone
  }
  return {
    state: change ? { status: 'ready', change } : state.status === 'error' ? { status: 'error', problem: valueProblem(state.error) } : { status: 'loading' },
    busy: isSending ? busy : null,
    problem,
    retry: () => void reload(false),
    act,
  }
}
