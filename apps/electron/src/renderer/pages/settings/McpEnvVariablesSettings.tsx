/**
 * Settings > Permissions > MCP config variables: the approved list for `${VAR}` expansion in MCP
 * source config (issue #17, KR-113).
 *
 * Only the variables listed here expand; any other `${VAR}` stays as written and the source page
 * says which variable to approve. Expansion rules: packages/shared/src/config/mcp-env-expansion.ts.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'
import {
  findInvalidApprovedEnvVars,
  splitApprovedEnvVarText,
} from '@nexgile/shared/config/mcp-env-expansion'
import type { McpApprovedEnvVarSettings } from '../../../shared/types'
import {
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsTextarea,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'

/** Fired on window after the approved list changes, so open source pages refresh their warnings. */
export const MCP_APPROVED_ENV_VARS_CHANGED = 'nexgile:mcp-approved-env-vars-changed'

export function notifyMcpApprovedEnvVarsChanged(settings: McpApprovedEnvVarSettings): void {
  window.dispatchEvent(new CustomEvent(MCP_APPROVED_ENV_VARS_CHANGED, { detail: settings }))
}

const toText = (variables: readonly string[]) => variables.join('\n')

export function McpEnvVariablesSettings() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<McpApprovedEnvVarSettings | null>(null)
  const [text, setText] = useState('')
  const [saveError, setSaveError] = useState<string | undefined>()
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  const apply = useCallback((next: McpApprovedEnvVarSettings) => {
    setSettings(next)
    setText(toText(next.variables))
  }, [])

  useEffect(() => {
    let cancelled = false
    window.electronAPI.getMcpApprovedEnvVars()
      .then((loaded) => { if (!cancelled) apply(loaded) })
      .catch((error) => console.error('Failed to load MCP config variables:', error))
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<McpApprovedEnvVarSettings>).detail
      if (detail) apply(detail)
    }
    window.addEventListener(MCP_APPROVED_ENV_VARS_CHANGED, onChanged)
    return () => {
      cancelled = true
      window.removeEventListener(MCP_APPROVED_ENV_VARS_CHANGED, onChanged)
    }
  }, [apply])

  const entries = useMemo(() => splitApprovedEnvVarText(text), [text])
  const invalid = useMemo(() => findInvalidApprovedEnvVars(entries), [entries])
  const savedText = settings ? toText(settings.variables) : ''
  const isDirty = settings !== null && toText(entries) !== savedText
  const errorText = invalid.length === 0
    ? undefined
    : invalid.map((e) => t('settings.mcpEnvVars.invalidEntry', { entry: e.entry, error: e.error })).join('\n')

  const save = useCallback(async (variables: string[] | null) => {
    setSaveError(undefined)
    setIsSaving(true)
    try {
      const saved = await window.electronAPI.setMcpApprovedEnvVars(variables)
      apply(saved)
      notifyMcpApprovedEnvVarsChanged(saved)
      setJustSaved(true)
      setTimeout(() => setJustSaved(false), 3000)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsSaving(false)
    }
  }, [apply])

  return (
    <SettingsSection
      title={t('settings.mcpEnvVars.title')}
      description={t('settings.mcpEnvVars.description')}
    >
      <SettingsCard>
        <SettingsTextarea
          label={t('settings.mcpEnvVars.listLabel')}
          description={settings?.isDefault ? t('settings.mcpEnvVars.listDescDefault') : t('settings.mcpEnvVars.listDesc')}
          value={text}
          onChange={setText}
          placeholder={'HOME\nPATH\nMY_SERVER_*'}
          rows={6}
          error={errorText}
          inCard
        />
        <p className={`${settingsUI.cardPadding} ${settingsUI.descriptionSmall} whitespace-pre-line`}>
          {t('settings.mcpEnvVars.formatHelp')}
        </p>
        <SettingsCardFooter>
          {saveError && <span className="mr-auto text-label-sm text-destructive">{saveError}</span>}
          {!saveError && justSaved && !isDirty && (
            <span className="mr-auto text-label-sm text-secondary" role="status">{t('settings.mcpEnvVars.saved')}</span>
          )}
          <Button
            variant="ghost"
            size="md"
            onClick={() => void save(null)}
            disabled={isSaving || !settings || settings.isDefault}
          >
            {t('settings.mcpEnvVars.useDefaults')}
          </Button>
          {isDirty && (
            <Button variant="ghost" size="md" onClick={() => { setText(savedText); setSaveError(undefined) }} disabled={isSaving}>
              {t('common.reset')}
            </Button>
          )}
          <Button
            variant="primary"
            size="md"
            onClick={() => void save(entries)}
            disabled={!isDirty || isSaving || invalid.length > 0}
            aria-label={t('settings.mcpEnvVars.save')}
          >
            {isSaving ? (
              <>
                <Spinner />
                {t('common.saving')}
              </>
            ) : (
              t('common.save')
            )}
          </Button>
        </SettingsCardFooter>
      </SettingsCard>
    </SettingsSection>
  )
}
