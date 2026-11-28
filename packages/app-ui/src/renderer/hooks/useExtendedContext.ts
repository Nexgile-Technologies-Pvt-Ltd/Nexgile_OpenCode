/**
 * Settings → AI → "Extended Context (1M)" in the renderer (COW-04): while it is on, the model
 * pickers offer a 1M context window entry for the Claude models that have one
 * (`withContext1MEntries`). Read when a picker mounts and shared by every picker; the Settings
 * page publishes a change at once.
 */

import { useEffect, useState } from 'react'

let current = false
const listeners = new Set<(enabled: boolean) => void>()

function publish(enabled: boolean): void {
  current = enabled
  for (const listener of listeners) listener(enabled)
}

function load(): void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (!api?.getEnable1MContext) return
  api.getEnable1MContext().then(enabled => publish(enabled === true)).catch(() => {})
}

/** Tell the pickers the setting changed (the Settings page, after saving it). */
export function publishExtendedContext(enabled: boolean): void {
  publish(enabled)
}

/** Whether the model pickers offer the 1M context window entries. */
export function useExtendedContext(): boolean {
  const [enabled, setEnabled] = useState(current)
  useEffect(() => {
    listeners.add(setEnabled)
    load()
    return () => { listeners.delete(setEnabled) }
  }, [])
  return enabled
}
