/**
 * The goal of a workstream that is a number (AUT-7), kept current while its page is shown. `view` is undefined until it was read, and null where there are no
 * such goals: on the desktop, while `cloud.workstream_goal` is off, and in a workspace of an earlier version.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { hostNow } from '@nexgile/ui/host-clock'
import type { GoalView } from '@nexgile/shared/threads/goals'
import { useFeatureOn } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'

/** Threads at work change something many times a second: the page reads at most so often. */
const PAUSE_MS = 1_000
/** Until the workspace itself has begun the round, or the new week. */
const AFTER_MS = 2_000
/** `setTimeout` takes no longer time than this. */
const LONGEST_MS = 2 ** 31 - 1

export interface WorkstreamGoalState {
  view: GoalView | null | undefined
  /** Why the last read brought nothing; what was read before stays. */
  error: unknown
  refresh(): Promise<void>
  /** What a change was answered with. */
  show(view: GoalView): void
}

const isOlderWorkspace = (error: unknown): boolean => ['CHANNEL_NOT_FOUND', 'CHANNEL_NOT_ALLOWED', 'HANDLER_NOT_FOUND'].includes(String((error as { code?: unknown } | null)?.code))

/** When the numbers change next without anybody doing something. */
export function goalChangesAt({ nextAt, weekEndsAt }: Pick<GoalView, 'nextAt' | 'weekEndsAt'>): number {
  return Math.min(...[nextAt, weekEndsAt].flatMap(at => (at ? [Date.parse(at)] : [])))
}

export function useWorkstreamGoal(workspaceId: string, projectId: string, slug: string, isShown: boolean): WorkstreamGoalState {
  const isOn = useFeatureOn('cloud.workstream_goal')
  const [state, setState] = useState<Pick<WorkstreamGoalState, 'view' | 'error'>>({ view: undefined, error: null })
  const show = useCallback((view: GoalView | null) => setState({ view, error: null }), [])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const view = await window.electronAPI.threads.getGoal(id, slug)
    if (isCurrent()) show(view)
  }, [slug, show])
  const onNothing = useCallback((error: unknown) => {
    if (isOlderWorkspace(error)) return show(null)
    setState(before => ({ view: before.view, error }))
  }, [show])
  const refresh = useKeptRead(isOn ? workspaceId : null, read, onNothing)

  useEffect(() => { setState({ view: undefined, error: null }) }, [workspaceId, slug, isOn])

  // Only the page needs what is new. Whoever opens it reads it then
  const isWatched = isOn && isShown
  const wasWatched = useRef(false)
  useEffect(() => {
    if (!isWatched) {
      wasWatched.current = false
      return
    }
    if (!wasWatched.current) void refresh()
    wasWatched.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.electronAPI.threads.onChanged(event => {
      if (event.workspaceId !== workspaceId || event.projectId !== projectId) return
      timer ??= setTimeout(() => {
        timer = undefined
        void refresh()
      }, PAUSE_MS)
    })
    return () => {
      off()
      clearTimeout(timer)
    }
  }, [isWatched, workspaceId, projectId, refresh])

  const { view } = state
  useEffect(() => {
    const at = view && isWatched ? goalChangesAt(view) : Infinity
    if (at === Infinity) return
    const timer = setTimeout(() => void refresh(), Math.min(LONGEST_MS, Math.max(AFTER_MS, at - hostNow() + AFTER_MS)))
    return () => clearTimeout(timer)
  }, [view, isWatched, refresh])

  return { view: isOn ? state.view : null, error: state.error, refresh, show }
}
