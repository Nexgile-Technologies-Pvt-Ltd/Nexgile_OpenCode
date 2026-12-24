/**
 * Code graph (Settings > App): whether the agent looks code up in an index of each repository. Shown only where the
 * host can keep code graphs.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { SettingsCard, SettingsSection, SettingsToggle } from '@/components/settings'

export function CodeGraphSettings() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<{ available: boolean; enabled: boolean } | null>(null)
  const readOnly = !useRoleAllows(RPC_CHANNELS.tools.SET_CODE_GRAPH_ENABLED)
  const offered = useHostCapabilities().isMethodAvailable('getCodeGraphSettings')

  useEffect(() => {
    if (!offered) return
    let cancelled = false
    window.electronAPI.getCodeGraphSettings()
      .then(value => { if (!cancelled) setSettings(value) })
      .catch(error => console.error('Failed to load the code graph setting:', error))
    return () => { cancelled = true }
  }, [offered])

  const handleChange = useCallback(async (enabled: boolean) => {
    setSettings(current => current && { ...current, enabled })
    try {
      await window.electronAPI.setCodeGraphEnabled(enabled)
    } catch (error) {
      setSettings(current => current && { ...current, enabled: !enabled })
      toast.error(t("settings.codeGraph.saveFailed"), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [t])

  if (!settings?.available) return null
  return (
    <SettingsSection title={t("settings.codeGraph.title")}>
      <SettingsCard>
        <SettingsToggle
          label={t("settings.codeGraph.enabled")}
          description={t("settings.codeGraph.enabledDesc")}
          checked={settings.enabled}
          disabled={readOnly}
          onCheckedChange={handleChange}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
