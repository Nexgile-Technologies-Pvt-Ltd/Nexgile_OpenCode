/**
 * The look through the notes of one memory (WIS-7), kept current while its page is shown. `view` is undefined until it was read, and null where nobody looks
 * through notes: while `cloud.memory_tidy` is off, and in a workspace of an earlier version.
 */
import { useCallback, useEffect, useState } from 'react'
import type { TidyScope, TidyView } from '@nexgile/shared/memory/tidy/types'
import { useFeatureOn } from '@/host'
import { useKeptRead } from '@/hooks/useKeptRead'

export interface TidyMemoryState {
  view: TidyView | null | undefined
  /** Why the last read brought nothing; what was read before stays. */
  error: unknown
  refresh(): Promise<void>
  /** What a change was answered with. */
  show(view: TidyView): void
}

const isOlderWorkspace = (error: unknown): boolean => ['CHANNEL_NOT_FOUND', 'CHANNEL_NOT_ALLOWED', 'HANDLER_NOT_FOUND', 'FEATURE_DISABLED'].includes(String((error as { code?: unknown } | null)?.code))

/** `memory`: the id of a workstream, or `account`. `onChanged`: somebody or the look changed something. */
export function useTidyMemory(workspaceId: string | null, memory: string, onChanged: () => void): TidyMemoryState {
  const isOn = useFeatureOn('cloud.memory_tidy')
  const [state, setState] = useState<Pick<TidyMemoryState, 'view' | 'error'>>({ view: undefined, error: null })
  const show = useCallback((view: TidyView | null) => setState({ view, error: null }), [])
  const read = useCallback(async (id: string, isCurrent: () => boolean) => {
    const view = await window.electronAPI.getMemoryTidy(id, scopeOf(memory))
    if (isCurrent()) show(view)
  }, [memory, show])
  const onNothing = useCallback((error: unknown) => {
    if (isOlderWorkspace(error)) return show(null)
    setState(before => ({ view: before.view, error }))
  }, [show])
  const refresh = useKeptRead(isOn ? workspaceId : null, read, onNothing)
  useEffect(() => { setState({ view: undefined, error: null }) }, [workspaceId, memory, isOn])
  useEffect(() => {
    if (!isOn) return
    return window.electronAPI.onMemoryTidyChanged((id, changed) => {
      if (id !== workspaceId || changed !== memory) return
      void refresh()
      onChanged()
    })
  }, [isOn, workspaceId, memory, refresh, onChanged])
  return { view: isOn ? state.view : null, error: state.error, refresh, show }
}

export const scopeOf = (memory: string): TidyScope => (memory === 'account' ? 'account' : { projectId: memory })

/* What was typed and not saved is there again after a new sign-in or a reload. */

export interface KeptWords { id: string; text: string }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const keyOf = (workspaceId: string, memory: string): string => `nexgile:tidy-typed:${workspaceId}:${memory}`

export function keptWords(workspaceId: string, memory: string, storage: () => Store = () => window.sessionStorage): KeptWords | null {
  try {
    const kept = JSON.parse(storage().getItem(keyOf(workspaceId, memory)) ?? 'null') as Partial<KeptWords> | null
    return typeof kept?.id === 'string' && typeof kept.text === 'string' ? { id: kept.id, text: kept.text } : null
  } catch {
    return null
  }
}

export function keepWords(workspaceId: string, memory: string, kept: KeptWords | null, storage: () => Store = () => window.sessionStorage): void {
  try {
    if (kept) storage().setItem(keyOf(workspaceId, memory), JSON.stringify(kept))
    else storage().removeItem(keyOf(workspaceId, memory))
  } catch { /* A browser that keeps nothing */ }
}
