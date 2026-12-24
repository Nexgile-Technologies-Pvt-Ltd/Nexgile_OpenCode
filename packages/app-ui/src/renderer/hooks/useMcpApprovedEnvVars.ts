import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { McpApprovedEnvVarSettings } from '../../shared/types'
import { MCP_APPROVED_ENV_VARS_CHANGED, notifyMcpApprovedEnvVarsChanged } from '@/lib/mcp-approved-env-vars'

/**
 * The approved list for `${NAME}` references in MCP server config, kept up to date with changes made elsewhere, and
 * `approve`, which adds one variable to it (false when it could not be saved; the user is told either way).
 */
export function useMcpApprovedEnvVars(): { settings: McpApprovedEnvVarSettings | null; approve: (variable: string) => Promise<boolean> } {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<McpApprovedEnvVarSettings | null>(null)

  useEffect(() => {
    let isMounted = true
    window.electronAPI.getMcpApprovedEnvVars()
      .then((loaded) => { if (isMounted) setSettings(loaded) })
      .catch((err) => console.error('[MCP] Failed to load the approved variables:', err))
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<McpApprovedEnvVarSettings>).detail
      if (detail) setSettings(detail)
    }
    window.addEventListener(MCP_APPROVED_ENV_VARS_CHANGED, onChanged)
    return () => {
      isMounted = false
      window.removeEventListener(MCP_APPROVED_ENV_VARS_CHANGED, onChanged)
    }
  }, [])

  const approve = useCallback(async (variable: string) => {
    if (!settings) return false
    try {
      notifyMcpApprovedEnvVarsChanged(await window.electronAPI.setMcpApprovedEnvVars([...settings.variables, variable]))
      toast.success(t('sourceInfo.envVarApproved', { name: variable }))
      return true
    } catch (err) {
      toast.error(t('sourceInfo.envVarApproveFailed'), { description: err instanceof Error ? err.message : undefined })
      return false
    }
  }, [settings, t])

  return { settings, approve }
}
