/**
 * What a task may use at most, and what it used so far (AUT-5), kept current while its page is shown: read again when the workspace says that
 * something changed, and when an hour, a day or what was raised for today ends.
 *
 * `view` is null while nothing was read, for an automation without limits, and with a workspace of an earlier version, which has none.
 */
import { useCallback, useEffect, useState } from 'react'
import { hostNow } from '@nexgile/ui/host-clock'
import type { TaskLimitsView } from '@nexgile/shared/automations/task-limits'
import { useKeptRead } from './useKeptRead'

/** Until the workspace itself has seen that the hour is over. */
const AFTER_END_MS = 1_500
/** `setTimeout` takes no longer time than this. */
const LONGEST_MS = 2 ** 31 - 1

export interface TaskLimitsState {
  view: TaskLimitsView | null
  loading: boolean
  /** Why nothing can be shown. */
  error: unknown
  refresh(): Promise<void>
  /** What a change was answered with. */
  show(view: TaskLimitsView): void
}

const isOlderWorkspace = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'CHANNEL_NOT_FOUND' || code === 'CHANNEL_NOT_ALLOWED' || code === 'HANDLER_NOT_FOUND'
}

/** The next moment at which the numbers change by themselves. */
export function nextEndOf({ use, full, raised }: Pick<TaskLimitsView, 'use' | 'full' | 'raised'>): number {
  return Math.min(...[use.hour.until, use.day.until, full?.until, raised?.until].flatMap(at => (at ? [Date.parse(at)] : [])))
}

export function useTaskLimits(workspaceId: string | null | undefined, taskId: string): TaskLimitsState {
  const [state, setState] = useState<Pick<TaskLimitsState, 'view' | 'loading' | 'error'>>({ view: null, loading: true, error: null })
  const show = useCallback((view: TaskLimitsView | null) => setState({ view, loading: false, error: null }), [])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const view = await window.electronAPI.getTaskLimits(id, taskId)
    if (isCurrent()) show(view)
  }, [taskId, show])
  const onNothing = useCallback((error: unknown, willRetry: boolean) => {
    if (isOlderWorkspace(error)) return show(null)
    setState(before => ({ view: willRetry ? before.view : null, loading: false, error }))
  }, [show])
  const refresh = useKeptRead(workspaceId, read, onNothing)

  useEffect(() => {
    setState({ view: null, loading: true, error: null })
    if (!workspaceId) return
    return window.electronAPI.onTaskLimitsChanged((changedIn, changed) => {
      if (changedIn === workspaceId && changed === taskId) void refresh()
    })
  }, [workspaceId, taskId, refresh])

  const { view } = state
  useEffect(() => {
    if (!view) return
    const timer = setTimeout(() => void refresh(), Math.min(LONGEST_MS, Math.max(AFTER_END_MS, nextEndOf(view) - hostNow() + AFTER_END_MS)))
    return () => clearTimeout(timer)
  }, [view, refresh])

  return { ...state, refresh, show }
}
