/**
 * The organization's managed settings (issue #79) in the renderer: read once,
 * shared by every component, refreshed when the main process reports a change.
 *
 * The main process enforces the settings whatever the renderer shows; the
 * renderer uses them to lock controls and hide choices that would be refused.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { keepRead, type KeptRead } from '@/lib/kept-read'
import {
  EMPTY_MANAGED_SETTINGS_STATE,
  type ManagedSettingsState,
} from '@nexgile/shared/managed-settings/types'
import { allowedModelOf, filterAllowedModels, isMcpServerAllowed, isModelAllowed, type McpServerIdentity } from '@nexgile/shared/managed-settings/match'

let current: ManagedSettingsState = EMPTY_MANAGED_SETTINGS_STATE
let loading: KeptRead | null = null
let subscribed = false
const listeners = new Set<(state: ManagedSettingsState) => void>()

function publish(state: ManagedSettingsState): void {
  current = state
  for (const listener of listeners) listener(state)
}

function ensureLoaded(): void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (!api?.getManagedSettings) return
  if (!subscribed && api.onManagedSettingsChanged) {
    subscribed = true
    // What is sent is the same for everybody; a person's own sets of rules (CTL-6) come with the answer
    api.onManagedSettingsChanged(state => { void api.getManagedSettings().then(publish, () => { publish(state) }) })
  }
  if (!loading) {
    const kept = keepRead({
      read: async (isCurrent) => {
        const state = await api.getManagedSettings()
        if (isCurrent()) publish(state)
      },
      // Refused: the next screen that wants them asks again
      onNothing: (_, willRetry) => {
        if (willRetry) return
        kept.stop()
        loading = null
      },
      onReconnected: api.onReconnected?.bind(api),
    })
    loading = kept
    void kept.refresh()
  }
}

/** Read the policies again in the main process (Settings > Enterprise "Check again"). */
export async function refreshManagedSettings(): Promise<ManagedSettingsState> {
  const state = await window.electronAPI.refreshManagedSettings()
  publish(state)
  return state
}

/** The managed settings in force; `{ active: false }` until loaded or when none are set. */
export function useManagedSettings(): ManagedSettingsState {
  const [state, setState] = useState<ManagedSettingsState>(current)
  useEffect(() => {
    listeners.add(setState)
    ensureLoaded()
    setState(current)
    return () => { listeners.delete(setState) }
  }, [])
  return state
}

/** Model helpers bound to the managed settings in force. */
export function useAllowedModels() {
  const { settings } = useManagedSettings()
  const allowedModels = settings.allowedModels
  return useMemo(() => ({
    restricted: !!allowedModels,
    isAllowed: (modelId: string | null | undefined) => isModelAllowed({ allowedModels }, modelId),
    filter: <T extends string | { id: string }>(models: readonly T[]): T[] => filterAllowedModels({ allowedModels }, models),
    /** What a chat of this connection works with while nobody chose a model: its default one, or an allowed one. */
    unchosen: (connection: Parameters<typeof allowedModelOf>[1] | null | undefined): string => connection?.defaultModel ? allowedModelOf({ allowedModels }, connection) ?? connection.defaultModel : '',
  }), [allowedModels])
}

/** MCP server helper bound to the managed settings in force. */
export function useMcpServerAllowed(): (server: McpServerIdentity) => boolean {
  const { settings } = useManagedSettings()
  const allowedMcpServers = settings.allowedMcpServers
  return useCallback((server: McpServerIdentity) => isMcpServerAllowed({ allowedMcpServers }, server), [allowedMcpServers])
}

/** Tests: reset the shared state. */
export function resetManagedSettingsForTests(state: ManagedSettingsState = EMPTY_MANAGED_SETTINGS_STATE): void {
  current = state
  loading = null
  subscribed = false
}
