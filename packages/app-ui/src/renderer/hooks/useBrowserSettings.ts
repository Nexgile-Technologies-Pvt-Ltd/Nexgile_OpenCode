/**
 * Settings > Browser (BRW-01): the switches and "Let the agent use a browser", kept current from
 * the main process. `update` applies a change at once and saves it.
 */

import { useCallback, useEffect, useState } from 'react'
import type { BrowserSettings, BrowserSettingsState } from '../../shared/types'

export function useBrowserSettings() {
  const [state, setState] = useState<BrowserSettingsState | null>(null)
  useEffect(() => {
    const api = window.electronAPI?.browserSettings
    if (!api) return
    let cancelled = false
    void api.get().then((next) => { if (!cancelled) setState(next) }).catch(() => {})
    const off = api.onChanged(setState)
    return () => { cancelled = true; off() }
  }, [])
  const update = useCallback(async (patch: { enabled?: boolean; settings?: Partial<BrowserSettings> }) => {
    setState(prev => prev && { enabled: patch.enabled ?? prev.enabled, settings: { ...prev.settings, ...patch.settings } })
    setState(await window.electronAPI.browserSettings.set(patch))
  }, [])
  return { state, update }
}
