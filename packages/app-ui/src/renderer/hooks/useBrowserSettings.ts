/**
 * Settings > Browser (BRW-01): the switches and "Let the agent use a browser", kept current from
 * the main process. `update` applies a change at once and saves it; one that is not saved goes back and is said.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { BrowserSettings, BrowserSettingsState } from '../../shared/types'

type BrowserSettingsPatch = { enabled?: boolean; settings?: Partial<BrowserSettings> }
type ShowState = (next: (prev: BrowserSettingsState | null) => BrowserSettingsState | null) => void

/** Shows a change at once and saves it. When it is not saved, what is saved shows again, and `failed` says why. */
export async function saveBrowserSettings(
  api: Pick<Window['electronAPI']['browserSettings'], 'get' | 'set'>,
  patch: BrowserSettingsPatch,
  show: ShowState,
  failed: (error: unknown) => void,
): Promise<void> {
  show(prev => prev && { enabled: patch.enabled ?? prev.enabled, settings: { ...prev.settings, ...patch.settings } })
  try {
    const saved = await api.set(patch)
    show(() => saved)
  } catch (error) {
    failed(error)
    // Read again, not what stood here before: another change may have been saved meanwhile
    const saved = await api.get().catch(() => null)
    if (saved) show(() => saved)
  }
}

export function useBrowserSettings() {
  const { t } = useTranslation()
  const [state, setState] = useState<BrowserSettingsState | null>(null)
  useEffect(() => {
    const api = window.electronAPI?.browserSettings
    if (!api) return
    let cancelled = false
    void api.get().then((next) => { if (!cancelled) setState(next) }).catch(() => {})
    const off = api.onChanged(setState)
    return () => { cancelled = true; off() }
  }, [])
  const update = useCallback((patch: BrowserSettingsPatch) => saveBrowserSettings(window.electronAPI.browserSettings, patch, setState, (error) => {
    toast.error(t('settings.browser.saveFailed'), { description: error instanceof Error ? error.message : undefined })
  }), [t])
  return { state, update }
}
