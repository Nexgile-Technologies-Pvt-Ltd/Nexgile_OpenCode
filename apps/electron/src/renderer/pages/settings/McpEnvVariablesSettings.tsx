/**
 * Settings > Permissions > MCP config variables: the approved list for `${VAR}` expansion in MCP
 * source config (issue #17, KR-113).
 *
 * Only the variables listed here expand; any other `${VAR}` stays as written and the source page
 * says which variable to approve. Expansion rules: packages/shared/src/config/mcp-env-expansion.ts.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Info_Badge } from '@/components/info/Info_Badge'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@nexgile/ui'
import {
  findInvalidApprovedEnvVars,
  normalizeApprovedEnvVarList,
  splitApprovedEnvVarText,
} from '@nexgile/shared/config/mcp-env-expansion'
import type { McpApprovedEnvVarSettings } from '../../../shared/types'
import {
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'

/** Fired on window after the approved list changes, so open source pages refresh their warnings. */
export const MCP_APPROVED_ENV_VARS_CHANGED = 'nexgile:mcp-approved-env-vars-changed'

export function notifyMcpApprovedEnvVarsChanged(settings: McpApprovedEnvVarSettings): void {
  window.dispatchEvent(new CustomEvent(MCP_APPROVED_ENV_VARS_CHANGED, { detail: settings }))
}

export function McpEnvVariablesSettings() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<McpApprovedEnvVarSettings | null>(null)
  const [variables, setVariables] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fieldId = useId()
  const [saveError, setSaveError] = useState<string | undefined>()
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  const apply = useCallback((next: McpApprovedEnvVarSettings) => {
    setSettings(next)
    setVariables(next.variables)
    setDraft('')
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

  const pending = splitApprovedEnvVarText(draft)
  const entries = normalizeApprovedEnvVarList([...variables, ...pending])
  const invalid = findInvalidApprovedEnvVars(entries)
  const isDirty = settings !== null && entries.join('\n') !== settings.variables.join('\n')
  const editingDisabled = isSaving || !settings
  const errorText = invalid.length === 0
    ? undefined
    : invalid.map((e) => t('settings.mcpEnvVars.invalidEntry', { entry: e.entry, error: e.error })).join('\n')

  const addVariables = () => {
    if (editingDisabled || !pending.length || invalid.length) return
    setVariables(entries)
    setDraft('')
    setSaveError(undefined)
    inputRef.current?.focus()
  }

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
        <div className={`${settingsUI.cardPadding} space-y-2`}>
          <div>
            <h3 id={fieldId} className={settingsUI.label}>{t('settings.mcpEnvVars.listLabel')}</h3>
            <p className={settingsUI.description}>{t(settings?.isDefault && !isDirty ? 'settings.mcpEnvVars.listDescDefault' : 'settings.mcpEnvVars.listDesc')}</p>
          </div>
          {variables.length > 0 && (
            <ul aria-labelledby={fieldId} className="flex flex-wrap gap-x-1.5 gap-y-1">
              {variables.map(name => (
                <li key={name} className="flex min-w-0 max-w-full">
                  <Info_Badge className="gap-0.5 pr-0 font-normal">
                    <span className="truncate font-mono" title={name}>{name}</span>
                    <button type="button" aria-label={t('settings.mcpEnvVars.remove', { name })} disabled={editingDisabled}
                      className="grid size-5 shrink-0 place-items-center rounded-xs text-secondary hover:bg-accent/10 hover:text-accent focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => {
                        setVariables(current => current.filter(entry => entry !== name))
                        setSaveError(undefined)
                        inputRef.current?.focus()
                      }}>
                      <X className="size-3" aria-hidden />
                    </button>
                  </Info_Badge>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-start gap-1.5">
            <Textarea ref={inputRef} rows={1} value={draft} disabled={editingDisabled}
              className="min-h-control-sm max-h-24 min-w-0 flex-1 resize-none rounded-sm py-1 text-label-sm leading-4 md:text-label-sm"
              aria-label={t('settings.mcpEnvVars.addLabel')} placeholder={t('settings.mcpEnvVars.placeholder')}
              aria-invalid={!!errorText} aria-describedby={errorText ? `${fieldId}-error` : undefined}
              autoCapitalize="none" autoCorrect="off" spellCheck={false}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  addVariables()
                }
              }}
            />
            <Button type="button" variant="secondary" size="sm" disabled={editingDisabled || !pending.length || !!errorText} onClick={addVariables}>
              {t('settings.mcpEnvVars.add')}
            </Button>
          </div>
          {errorText && <p id={`${fieldId}-error`} className="whitespace-pre-line text-label-sm text-destructive">{errorText}</p>}
        </div>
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
          {settings && (isDirty || draft.trim()) && (
            <Button variant="ghost" size="md" onClick={() => { apply(settings); setSaveError(undefined) }} disabled={isSaving}>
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
