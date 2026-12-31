/**
 * DOC-2.2: a project's feature tree for the Features page and the left rail (`GET …/features/tree`, DOC-2.1): read at
 * once, again when the project's event stream says something changed (a move, a new or deleted feature, a comment,
 * another person's edit), when the person opens an unread comment thread on the page, and every minute; and a move
 * (`PATCH …/documents/:documentId/position`) that shows at once and goes back when the server refuses it. Moves made
 * quickly one after another (Alt+Up twice on a slow network) are sent in order, each after the one before is answered.
 * A quiet read that fails keeps the tree and says so.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureTreeNode, MoveFeatureBody, RetiredFeature, RoomLeft } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { onCommentRead } from '../comments/read-event'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import type { MoveOutcome } from './FeatureTree'
import { moveProblem } from './model'
import { applyMove } from './tree-model'

/** How often an open tree reads itself again when no event came. */
export const FEATURE_TREE_REFRESH_MS = 60_000

export type FeatureTreeState = { status: 'loading' } | { status: 'ready'; nodes: FeatureTreeNode[]; /** IMP-11: those the product no longer has. */ retired?: RetiredFeature[]; /** BIG-1: once little room is left for more. */ room?: RoomLeft; error: unknown } | { status: 'error'; error: unknown }

/** What is shown stays when it is read again and nothing changed: a tree of 1,000 features is not drawn anew each minute. */
const kept = (prev: FeatureTreeState, next: FeatureTreeState): FeatureTreeState => (prev.status === 'ready' && prev.error === null && JSON.stringify(prev) === JSON.stringify(next) ? prev : next)

export function useFeatureTree(client: SpecsClient, orgId: string, projectId: string): { state: FeatureTreeState; reload(quiet: boolean): Promise<void>; move(featureId: string, body: MoveFeatureBody): Promise<MoveOutcome> } {
  const { t } = useTranslation()
  const [state, setState] = useState<FeatureTreeState>({ status: 'loading' })
  const round = useRef(0)
  const mounted = useRef(true)
  const moving = useRef(0)
  const latest = useRef(state)
  latest.current = state

  const reload = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const tree = await client.call('specs.features.tree', { params: { orgId, projectId } })
        // a move in flight wins over a read that started before it
        if (mine === round.current && mounted.current && moving.current === 0) setState((prev) => kept(prev, { status: 'ready', nodes: tree.items, retired: tree.retired, room: tree.room, error: null }))
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        setState((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
      }
    },
    [client, orgId, projectId],
  )

  useEffect(() => {
    mounted.current = true
    void reload(false)
    return () => {
      mounted.current = false
    }
  }, [reload])
  useProjectEvents(orgId, projectId, () => void reload(true))
  // a thread the person opened on this page clears its mark at once
  useEffect(() => onCommentRead(() => void reload(true)), [reload])
  usePeriodicRefresh(() => void reload(true), FEATURE_TREE_REFRESH_MS)

  // moves go to the server one after another, in the order they were made; each shows at once
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const move = useCallback(
    (featureId: string, body: MoveFeatureBody): Promise<MoveOutcome> => {
      const now = latest.current
      const before = now.status === 'ready' ? now.nodes : null
      if (now.status === 'ready') {
        const next: FeatureTreeState = { ...now, nodes: applyMove(now.nodes, featureId, body) }
        latest.current = next
        setState(next)
      }
      moving.current++
      const sent = queue.current.then(async (): Promise<MoveOutcome> => {
        try {
          await client.call('specs.features.move', { params: { orgId, documentId: featureId }, body })
          return { ok: true }
        } catch (error) {
          if (before && mounted.current) setState((prev) => (prev.status === 'ready' ? { ...prev, nodes: before } : prev))
          const problem = moveProblem(error)
          return { ok: false, message: t(problem.key, problem.values) }
        } finally {
          moving.current--
          // the tree as the server has it, once the last move is answered
          if (moving.current === 0) void reload(true)
        }
      })
      queue.current = sent.catch(() => undefined)
      return sent
    },
    [client, orgId, reload, t],
  )

  return { state, reload, move }
}
