/**
 * State of the Source Control pane for one folder: the repository status (refreshed while the
 * pane is visible, as the agent and the user change files), and a runner for git operations that
 * shows one operation at a time, reports git's error, and refreshes afterwards.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { SourceControlStatusResult } from '@nexgile/shared/protocol'
import { hookStopOf, type HookStop } from '@nexgile/shared/git/hook-words'
import { useInOrder } from '@/hooks/useInOrder'
import { gitErrorKey } from './git-error'

/** The notice of the last action git refused: one at a time. */
const REFUSED_TOAST = 'source-control-refused'

/** How often the status refreshes while the pane is visible and the window focused */
export const STATUS_POLL_MS = 3_000

export type SourceControlOperation =
  | 'init' | 'stage' | 'unstage' | 'discard' | 'commit' | 'generate'
  | 'branch' | 'fetch' | 'pull' | 'push' | 'sync'

export interface UseSourceControl {
  /** null until the first status arrives */
  result: SourceControlStatusResult | null
  /** The operation running now, if any */
  busy: SourceControlOperation | null
  refresh: () => Promise<void>
  /** What a check of the repository itself said that ended the last operation (#2305) */
  said: HookStop | null
  forget: () => void
  /** Runs `task` as `operation`; resolves to its value, or undefined after showing its error */
  run: <T>(operation: SourceControlOperation, task: () => Promise<T>) => Promise<T | undefined>
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  // RPC errors arrive as "Error invoking remote method '…': Error: <git's message>"
  return message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '')
}

/** Below each folder that is not in a repository: the repositories the server found there */
export type RepositoriesInside = Readonly<Record<string, readonly string[]>>

/** What the pane can show: the chat's folders, and in place of one that only holds repositories, those. */
export function repositoryChoices(folders: readonly string[], inside: RepositoriesInside): string[] {
  return [...new Set(folders.flatMap(folder => (inside[folder]?.length ? [...inside[folder]] : [folder])))]
}

/** The folder the pane shows: the picked one while it is a choice, else the first, or the only repository below it. */
export function shownFolder(folders: readonly string[], inside: RepositoriesInside, picked: string | null): string | undefined {
  if (picked && repositoryChoices(folders, inside).includes(picked)) return picked
  const first = folders[0]
  const below = first === undefined ? undefined : inside[first]
  return below?.length === 1 ? below[0] : first
}

/** A choice's name: its folder's name, or its path below the chat's folder (`acme/web`), as two owners can have a `web`. */
export function choiceName(choice: string, folders: readonly string[]): string {
  const parent = folders.find(folder => choice.startsWith(folder) && /^[\\/]/.test(choice.slice(folder.length)))
  const name = parent ? choice.slice(parent.length + 1).replace(/\\/g, '/') : choice.split(/[\\/]/).filter(Boolean).at(-1)
  return name || choice
}

export function useSourceControl(dir: string | undefined, onRepositoriesInside?: (folder: string, repositories: readonly string[]) => void): UseSourceControl {
  const { t } = useTranslation()
  const [result, setResult] = React.useState<SourceControlStatusResult | null>(null)
  const [busy, setBusy] = React.useState<SourceControlOperation | null>(null)
  const [said, setSaid] = React.useState<HookStop | null>(null)
  const forget = React.useCallback(() => setSaid(null), [])
  const dirRef = React.useRef(dir)
  dirRef.current = dir
  /** How many readings are on their way. */
  const waiting = React.useRef(0)
  const begin = useInOrder(dir ?? '')
  const onInside = React.useRef(onRepositoriesInside)
  onInside.current = onRepositoriesInside

  // Each call reads: after a commit or in another folder, the reading that is on its way tells what was before
  const refresh = React.useCallback(async () => {
    const current = dirRef.current
    if (!current) return
    const isToShow = begin()
    waiting.current++
    try {
      const next = await window.electronAPI.sourceControlStatus(current)
      if (isToShow()) {
        setResult(next)
        if (next.kind === 'not-a-repo') onInside.current?.(current, next.repositories ?? [])
      }
    } catch (error) {
      if (isToShow()) setResult({ kind: 'unavailable', reason: errorMessage(error) })
    } finally {
      waiting.current--
    }
  }, [begin])

  // New folder: forget the old status and load the new one
  React.useEffect(() => {
    setResult(null)
    setSaid(null)
    void refresh()
  }, [dir, refresh])

  // Keep up with changes made outside the pane (the agent, an editor, a terminal)
  React.useEffect(() => {
    if (!dir) return
    const tick = () => {
      if (waiting.current === 0 && document.visibilityState === 'visible' && document.hasFocus()) void refresh()
    }
    const timer = window.setInterval(tick, STATUS_POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
    }
  }, [dir, refresh])

  const busyRef = React.useRef(busy)
  busyRef.current = busy

  const run = React.useCallback(async <T,>(operation: SourceControlOperation, task: () => Promise<T>): Promise<T | undefined> => {
    if (busyRef.current) return undefined
    busyRef.current = operation
    setBusy(operation)
    // The next try answers the last refusal: it does not stand beside "Committed"
    toast.dismiss(REFUSED_TOAST)
    setSaid(null)
    const at = dirRef.current
    try {
      return await task()
    } catch (error) {
      const message = errorMessage(error)
      const check = hookStopOf(message)
      if (check) {
        // Whoever looks at another folder by now would take it for that one's
        if (dirRef.current === at) setSaid(check)
        return undefined
      }
      const key = gitErrorKey(message)
      const text = key ? t(key) : message
      // two commands to copy or type: they stay longer than a line that is only read
      toast.error(text, { id: REFUSED_TOAST, ...(key === 'sourceControl.noIdentity' ? { duration: 30_000 } : {}) })
      return undefined
    } finally {
      busyRef.current = null
      setBusy(null)
      await refresh()
    }
  }, [refresh, t])

  return { result, busy, refresh, said, forget, run }
}
