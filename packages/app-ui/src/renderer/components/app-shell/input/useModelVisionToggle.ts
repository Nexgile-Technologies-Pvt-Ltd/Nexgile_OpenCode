import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  isCompatProvider,
  setModelSupportsImages,
  type LlmConnection,
  type LlmConnectionWithStatus,
} from '@config/llm-connections'
import { isOrgManagedConnection } from '@/components/apisetup/cloud-setup'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { useProviderHost } from '@/host'

const NO_CONNECTIONS: LlmConnectionWithStatus[] = []

export type ToggleModelVision = (
  connectionSlug: string,
  modelId: string,
  enabled: boolean,
) => Promise<void>

const PREFIX_ONLY = { orgConnectionSlugs: [] }

/**
 * Whether the person may say that a model of this connection takes images: only a custom endpoint has the choice, and
 * a connection the organisation shares is changed in the organisation's AI settings (its runner refuses every change).
 */
export function useMayToggleVision(): (connection: Pick<LlmConnection, 'slug' | 'providerType'>) => boolean {
  const host = useProviderHost()
  return React.useCallback(connection => isCompatProvider(connection.providerType) && !isOrgManagedConnection(connection.slug, host, PREFIX_ONLY), [host])
}

/**
 * Toggle per-model image support on a pi_compat (custom endpoint) connection.
 *
 * Same implementation as the inline callback that used to live in
 * `FreeFormInput.tsx` — extracted so the desktop dropdown and the compact
 * (drawer) model picker share one source of truth and stay aligned with
 * `setModelSupportsImages` / `modelSupportsImages` in `@config/llm-connections`.
 *
 * The connections come from the app shell, or from `source` in a window without one (Crafty).
 */
export function useModelVisionToggle(source?: {
  llmConnections: LlmConnectionWithStatus[]
  refresh: () => Promise<void>
}): ToggleModelVision {
  const { t } = useTranslation()
  const appShellCtx = useOptionalAppShellContext()
  const llmConnections = source?.llmConnections ?? appShellCtx?.llmConnections ?? NO_CONNECTIONS
  const refreshLlmConnections = source?.refresh ?? appShellCtx?.refreshLlmConnections

  return React.useCallback(async (connectionSlug, modelId, enabled) => {
    if (!window.electronAPI) return
    const conn = llmConnections.find(c => c.slug === connectionSlug)
    if (!conn) return
    try {
      const { isAuthenticated: _a, authError: _b, isDefault: _c, ...bare } = conn
      const updated = setModelSupportsImages(bare as LlmConnection, modelId, enabled)
      const result = await window.electronAPI.saveLlmConnection(updated)
      if (!result.success) {
        console.error('Failed to toggle model vision:', result.error)
        toast.error(t('chat.modelPicker.toggleVisionFailed'))
        return
      }
      await refreshLlmConnections?.()
    } catch (error) {
      console.error('Failed to toggle model vision:', error)
      toast.error(t('chat.modelPicker.toggleVisionFailed'), { description: error instanceof Error ? error.message : undefined })
    }
  }, [llmConnections, refreshLlmConnections, t])
}
