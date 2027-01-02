/**
 * The `threads.*` settings (THR-01, issue #142), kept current from the server and shared by every
 * reader through one atom: the project page shows Chat, Threads and Overview, and the command
 * palette lists the Threads commands, only while `enabled` is on. `update` applies a change at
 * once and saves it.
 */

import { useCallback, useEffect } from 'react'
import { atom, useAtom } from 'jotai'
import { DEFAULT_THREADS_SETTINGS, type ThreadsSettings } from '@nexgile/shared/threads/settings'
import { readUntilAnswered } from '@/lib/read-until-answered'

/** null until the server answered: readers treat it as the defaults (Threads on). */
export const threadsSettingsAtom = atom<ThreadsSettings | null>(null)

let subscribers = 0
let unsubscribe: (() => void) | null = null

export function useThreadsSettings() {
  const [settings, setSettings] = useAtom(threadsSettingsAtom)

  useEffect(() => {
    const api = window.electronAPI?.threads
    if (!api) return
    subscribers++
    // Without an answer a project page has no threads at all
    const stop = readUntilAnswered(() => api.getSettings(), setSettings)
    if (!unsubscribe) unsubscribe = api.onSettingsChanged((next) => setSettings(next))
    return () => {
      stop()
      subscribers--
      if (subscribers === 0 && unsubscribe) {
        unsubscribe()
        unsubscribe = null
      }
    }
  }, [setSettings])

  const update = useCallback(async (patch: Partial<ThreadsSettings>) => {
    setSettings(prev => ({ ...(prev ?? DEFAULT_THREADS_SETTINGS), ...patch }))
    try {
      setSettings(await window.electronAPI.threads.setSettings(patch))
    } catch (error) {
      setSettings(await window.electronAPI.threads.getSettings())
      throw error
    }
  }, [setSettings])

  return { settings: settings ?? DEFAULT_THREADS_SETTINGS, loaded: settings !== null, update }
}

/** Whether Threads is turned on (`threads.enabled`); false until the server answered, so nothing flashes in and out. */
export function useThreadsEnabled(): boolean {
  const { settings, loaded } = useThreadsSettings()
  return loaded && settings.enabled
}
