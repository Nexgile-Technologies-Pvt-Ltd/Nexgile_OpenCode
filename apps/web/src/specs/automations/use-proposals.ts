/**
 * LRN-5: what the box **The agents learned something** and its two sheets know and do. The proposals that wait are read as one list, again
 * when the person comes back and every so often; a sheet reads its proposal whole. A press changes nothing on the page before its answer is
 * there, and one proposal takes one press at a time. What was decided here stays where it stood until the page is left.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createIdempotencyKey, type SkillProposal, type SkillProposalKind, type SkillProposalSummary } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import { useOwnRoleChange } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { AUTOMATIONS_REFRESH_MS } from './model'
import { afterRead, decideProblem, WAITING_READ, withOne } from './proposals-model'

export type ProposalsList = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; items: SkillProposalSummary[]; canDecide: boolean }
/** A proposal read whole for a sheet: `missing` for one that is not there, or not for the reader. */
export type WholeProposal = { status: 'loading' } | { status: 'missing' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; proposal: SkillProposal }

type Decided = Pick<SkillProposalSummary, 'id' | 'kind' | 'revision'>
export interface Proposals {
  list: ProposalsList
  /** The decided ones, once somebody opened them (**Decided before**). */
  before: readonly SkillProposalSummary[]
  setBefore(items: readonly SkillProposalSummary[]): void
  /** By the proposal's id. */
  whole: Readonly<Record<string, WholeProposal>>
  busy: ReadonlySet<string>
  problems: Readonly<Record<string, SpecsProblem>>
  reload(): Promise<void>
  read(id: string): Promise<void>
  accept(p: Decided): Promise<boolean>
  goBack(p: Decided): Promise<boolean>
  reject(p: Decided, reason: string): Promise<boolean>
  recommend(p: Decided, recommend: boolean): Promise<boolean>
  send(p: Decided): Promise<boolean>
}

const without = <V>(record: Readonly<Record<string, V>>, id: string): Record<string, V> => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id))

/** `onDecided`: something in the project was changed by a press here. */
export function useProposals(client: SpecsClient, orgId: string, projectId: string, onDecided?: () => void): Proposals {
  const [list, setList] = useState<ProposalsList>({ status: 'loading' })
  const [before, setBefore] = useState<readonly SkillProposalSummary[]>([])
  const [whole, setWhole] = useState<Readonly<Record<string, WholeProposal>>>({})
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const pressed = useRef(new Set<string>())
  const [problems, setProblems] = useState<Readonly<Record<string, SpecsProblem>>>({})
  const scope = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const told = useRef(onDecided)
  told.current = onDecided

  // the newest read is shown: an answer that was asked for before a press says nothing about it
  const newest = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++newest.current
    try {
      const page = await client.call('specs.skillProposals.list', { params: scope, query: { limit: WAITING_READ } })
      if (mine === newest.current) setList((was) => ({ status: 'ready', items: afterRead(was.status === 'ready' ? was.items : [], page.items), canDecide: page.canDecide }))
    } catch (error) {
      if (mine === newest.current) setList((was) => (was.status === 'ready' ? was : { status: 'error', error }))
    }
  }, [client, scope])
  useEffect(() => {
    const turn = newest
    void reload()
    return () => void turn.current++
  }, [reload])
  usePeriodicRefresh(() => void reload(), AUTOMATIONS_REFRESH_MS)

  const show = useCallback((proposal: SkillProposal) => {
    setWhole((was) => ({ ...was, [proposal.id]: { status: 'ready', proposal } }))
    setList((was) => (was.status === 'ready' ? { ...was, items: withOne<SkillProposalSummary>(was.items, proposal) } : was))
    setBefore((was) => withOne<SkillProposalSummary>(was, proposal))
  }, [])
  const reads = useRef(new Map<string, number>())
  const read = useCallback(
    async (id: string) => {
      const mine = (reads.current.get(id) ?? 0) + 1
      reads.current.set(id, mine)
      const isNewest = () => reads.current.get(id) === mine
      try {
        const proposal = await client.call('specs.skillProposals.get', { params: { ...scope, proposalId: id } })
        if (isNewest()) show(proposal)
      } catch (error) {
        const problem = specsProblem(error)
        // what is on the screen stays when a later read fails, unless it is gone
        if (isNewest()) setWhole((was) => (problem.gone || statusOf(error) === 403 ? { ...was, [id]: { status: 'missing' } } : was[id]?.status === 'ready' ? was : { ...was, [id]: { status: 'error', problem } }))
      }
    },
    [client, scope, show],
  )

  // with another role the buttons of this person are other ones: also those of what was decided here, and of a sheet that is open
  const shown = useRef<readonly string[]>([])
  shown.current = [...new Set([...(list.status === 'ready' ? list.items.filter((p) => p.state !== 'waits').map((p) => p.id) : []), ...Object.keys(whole)])]
  useOwnRoleChange(orgId, projectId, () => {
    void reload()
    for (const id of shown.current) void read(id)
  })

  const press = async (p: { id: string; kind: SkillProposalKind }, call: (at: { params: { orgId: string; projectId: string; proposalId: string } }, once: { idempotencyKey: string }) => Promise<SkillProposal>): Promise<boolean> => {
    if (pressed.current.has(p.id)) return false
    pressed.current.add(p.id)
    setBusy(new Set(pressed.current))
    setProblems((was) => without(was, p.id))
    try {
      const answer = await call({ params: { ...scope, proposalId: p.id } }, { idempotencyKey: createIdempotencyKey() })
      // reads that are on their way say how it was before
      newest.current++
      reads.current.set(p.id, (reads.current.get(p.id) ?? 0) + 1)
      show(answer)
      // another proposal can be about the same skill, whose text is another one now
      void reload()
      told.current?.()
      return true
    } catch (error) {
      setProblems((was) => ({ ...was, [p.id]: decideProblem(error, p.kind) }))
      // somebody else was quicker, or the skill is another one now: show how it stands
      await read(p.id)
      return false
    } finally {
      pressed.current.delete(p.id)
      setBusy(new Set(pressed.current))
    }
  }

  return {
    list,
    before,
    setBefore,
    whole,
    busy,
    problems,
    reload,
    read,
    accept: (p) => press(p, (at, once) => client.call('specs.skillProposals.accept', { ...at, body: p.kind === 'change_skill' && p.revision !== null ? { revision: p.revision } : {} }, once)),
    goBack: (p) => press(p, (at, once) => client.call('specs.skillProposals.goBack', { ...at, body: {} }, once)),
    reject: (p, reason) => press(p, (at, once) => client.call('specs.skillProposals.reject', { ...at, body: reason.trim() ? { reason: reason.trim() } : {} }, once)),
    recommend: (p, recommend) => press(p, (at, once) => client.call('specs.skillProposals.recommend', { ...at, body: { recommend } }, once)),
    send: (p) => press(p, (at, once) => client.call('specs.skillProposals.send', { ...at, body: {} }, once)),
  }
}
