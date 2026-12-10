/**
 * Settings > Permissions > MCP config variables: the approved list for `${VAR}` expansion in MCP
 * source config (issue #17, KR-113).
 *
 * Only the variables listed here expand; any other `${VAR}` stays as written and the source page
 * says which variable to approve. Expansion rules: packages/shared/src/config/mcp-env-expansion.ts.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, List, Plus, Search, SquarePen, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
} from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { useRoleAllows } from '@/host'

/** Fired on window after the approved list changes, so open source pages refresh their warnings. */
export const MCP_APPROVED_ENV_VARS_CHANGED = 'nexgile:mcp-approved-env-vars-changed'

export function notifyMcpApprovedEnvVarsChanged(settings: McpApprovedEnvVarSettings): void {
  window.dispatchEvent(new CustomEvent(MCP_APPROVED_ENV_VARS_CHANGED, { detail: settings }))
}

const toText = (variables: readonly string[]) => variables.join('\n')

export function McpEnvVariablesSettings() {
  // The approved variables reach every member's MCP servers: the workspace's owner only, in the cloud (WEB-16, D11)
  const readOnly = !useRoleAllows('settings:setMcpApprovedEnvVars')
  const { t } = useTranslation()
  const [settings, setSettings] = useState<McpApprovedEnvVarSettings | null>(null)
  const [text, setText] = useState('')
  const [saveError, setSaveError] = useState<string | undefined>()
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [bulkEditing, setBulkEditing] = useState(false)
  const [query, setQuery] = useState('')
  const [newVariable, setNewVariable] = useState('')
  const [addError, setAddError] = useState<string | undefined>()
  const [loadFailed, setLoadFailed] = useState(false)
  const editorId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const apply = useCallback((next: McpApprovedEnvVarSettings) => {
    setSettings(next)
    setText(toText(next.variables))
    setNewVariable('')
    setAddError(undefined)
    setLoadFailed(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    window.electronAPI.getMcpApprovedEnvVars()
      .then((loaded) => { if (!cancelled) apply(loaded) })
      .catch(() => { if (!cancelled) setLoadFailed(true) })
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

  useEffect(() => {
    if (!justSaved) return
    const timer = setTimeout(() => setJustSaved(false), 3000)
    return () => clearTimeout(timer)
  }, [justSaved])

  const entries = useMemo(() => splitApprovedEnvVarText(text), [text])
  const invalid = useMemo(() => findInvalidApprovedEnvVars(entries), [entries])
  const savedText = settings ? toText(settings.variables) : ''
  const isDirty = settings !== null && toText(entries) !== savedText
  const filteredEntries = useMemo(() => entries.filter(entry => entry.toLowerCase().includes(query.trim().toLowerCase())), [entries, query])
  const errorText = invalid.length === 0
    ? undefined
    : invalid.map((e) => t('settings.mcpEnvVars.invalidEntry', { entry: e.entry, error: e.error })).join('\n')

  const edit = (value: string) => {
    setText(value)
    setSaveError(undefined)
    setJustSaved(false)
  }

  const addVariables = () => {
    const additions = splitApprovedEnvVarText(newVariable)
    const errors = findInvalidApprovedEnvVars(additions)
    if (errors.length > 0) {
      setAddError(errors.map(e => t('settings.mcpEnvVars.invalidEntry', { entry: e.entry, error: e.error })).join('\n'))
      return
    }
    if (additions.length === 0) {
      setAddError(t('settings.mcpEnvVars.enterName'))
      return
    }
    const next = splitApprovedEnvVarText(toText([...entries, ...additions]))
    if (next.length === entries.length) {
      setAddError(t('settings.mcpEnvVars.alreadyAdded'))
      return
    }
    edit(toText(next))
    setNewVariable('')
    setAddError(undefined)
    setQuery('')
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
        <div className={`${settingsUI.cardPadding} space-y-4`} data-testid="mcp-approved-variables">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h4 id={`${editorId}-label`} className={settingsUI.label}>{t('settings.mcpEnvVars.listLabel')}</h4>
                {settings && <span className="rounded-full bg-fill-hover px-2 py-0.5 text-label-sm tabular-nums text-secondary">{t('settings.mcpEnvVars.count', { count: entries.length })}</span>}
              </div>
              <p className={settingsUI.description}>{t('settings.mcpEnvVars.compactDesc')}</p>
            </div>
            <Button variant="ghost" size="sm" disabled={!settings || isSaving || readOnly} onClick={() => { setBulkEditing(!bulkEditing); setNewVariable(''); setAddError(undefined) }}>
              {bulkEditing ? <List aria-hidden /> : <SquarePen aria-hidden />}
              {t(bulkEditing ? 'settings.mcpEnvVars.showList' : 'settings.mcpEnvVars.editList')}
            </Button>
          </div>
          {loadFailed ? (
            <p role="alert" className="text-label-sm text-destructive">{t('settings.mcpEnvVars.loadFailed')}</p>
          ) : !settings ? (
            <div className="flex items-center gap-2 text-label-sm text-secondary"><Spinner />{t('common.loading')}</div>
          ) : bulkEditing ? (
            <div className="space-y-2">
              <Textarea
                id={editorId}
                aria-labelledby={`${editorId}-label`}
                aria-describedby={`${editorId}-bulk-help${errorText ? ` ${editorId}-error` : ''}`}
                aria-invalid={!!errorText}
                value={text}
                onChange={event => edit(event.target.value)}
                placeholder={'HOME\nPATH\nMY_SERVER_*'}
                rows={7}
                disabled={isSaving}
                spellCheck={false}
                className="field-sizing-fixed h-48 min-h-32 max-h-64 resize-y overflow-y-auto font-mono text-label-sm leading-6"
              />
              <p id={`${editorId}-bulk-help`} className={settingsUI.descriptionSmall}>{t('settings.mcpEnvVars.bulkHelp')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden />
                <Input type="search" aria-label={t('settings.mcpEnvVars.search')} placeholder={t('settings.mcpEnvVars.search')} value={query} onChange={event => setQuery(event.target.value)} className="h-control pl-8" />
              </div>
              <div role="region" aria-labelledby={`${editorId}-list-title`} className="overflow-hidden rounded-lg border border-border">
                <div className="border-b border-border bg-fill-hover px-3 py-2">
                  <h5 id={`${editorId}-list-title`} className="text-label-sm font-medium text-secondary">{t('settings.mcpEnvVars.approvedList')}</h5>
                </div>
                <ul aria-label={t('settings.mcpEnvVars.listLabel')} className="flex max-h-52 flex-wrap content-start gap-2 overflow-y-auto p-3">
                  {filteredEntries.map(entry => (
                    <li key={entry} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-background py-0.5 pl-2.5 pr-0.5">
                      <code className="break-all text-label-sm" title={entry}>{entry}</code>
                      <IconButton size="sm" aria-label={t('settings.mcpEnvVars.remove', { name: entry })} icon={<X className="size-3" />} disabled={isSaving || readOnly} onClick={() => { edit(toText(entries.filter(value => value !== entry))); inputRef.current?.focus() }} />
                    </li>
                  ))}
                  {filteredEntries.length === 0 && <li className="py-3 text-label-sm text-secondary">{t(query.trim() ? 'settings.mcpEnvVars.noMatches' : 'settings.mcpEnvVars.empty')}</li>}
                </ul>
              </div>
              <form onSubmit={event => { event.preventDefault(); addVariables() }} className="space-y-2">
                <div className="flex items-center gap-2">
                  <Textarea ref={inputRef} rows={1} aria-label={t('settings.mcpEnvVars.variableName')} aria-invalid={!!addError} aria-describedby={addError ? `${editorId}-add-error` : `${editorId}-add-help`} placeholder={t('settings.mcpEnvVars.addPlaceholder')} value={newVariable} onChange={event => { setNewVariable(event.target.value); setAddError(undefined) }} onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      addVariables()
                    }
                  }} disabled={isSaving || readOnly} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} className="min-h-control max-h-24 min-w-0 flex-1 resize-none font-mono text-label-sm" />
                  <Button type="submit" variant="secondary" size="md" disabled={isSaving || readOnly || !newVariable.trim()}><Plus aria-hidden />{t('settings.mcpEnvVars.add')}</Button>
                </div>
                {addError ? <p id={`${editorId}-add-error`} role="alert" className="whitespace-pre-line text-label-sm text-destructive">{addError}</p> : <p id={`${editorId}-add-help`} className={settingsUI.descriptionSmall}>{t('settings.mcpEnvVars.addHelp')}</p>}
              </form>
            </div>
          )}
          {errorText && <p id={`${editorId}-error`} role="alert" className="whitespace-pre-line text-label-sm text-destructive">{errorText}</p>}
          <details className="group text-label-sm text-secondary">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm py-1 hover:text-foreground [&::-webkit-details-marker]:hidden"><ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />{t('settings.mcpEnvVars.formatHelpLabel')}</summary>
            <p className="mt-2 whitespace-pre-line leading-relaxed">{t('settings.mcpEnvVars.formatHelp')}</p>
          </details>
        </div>
        <SettingsCardFooter className="flex-wrap">
          {readOnly && <span className="mr-auto text-label-sm text-secondary" data-testid="mcp-env-owner-only">{t('cloud.sources.ownerOnly')}</span>}
          {saveError && <span className="mr-auto text-label-sm text-destructive" role="alert">{saveError}</span>}
          {!saveError && justSaved && !isDirty && (
            <span className="mr-auto text-label-sm text-secondary" role="status">{t('settings.mcpEnvVars.saved')}</span>
          )}
          {!saveError && (!justSaved || isDirty) && settings && <span className="mr-auto text-label-sm text-secondary">{t(isDirty ? 'settings.mcpEnvVars.unsaved' : settings.isDefault ? 'settings.mcpEnvVars.defaultList' : 'settings.mcpEnvVars.customList')}</span>}
          <Button
            variant="ghost"
            size="md"
            onClick={() => void save(null)}
            disabled={isSaving || readOnly || !settings || (settings.isDefault && !isDirty)}
          >
            {t('settings.mcpEnvVars.useDefaults')}
          </Button>
          {isDirty && (
            <Button variant="ghost" size="md" onClick={() => { if (settings) apply(settings); setSaveError(undefined); setJustSaved(false) }} disabled={isSaving}>
              {t('common.reset')}
            </Button>
          )}
          <Button
            variant="primary"
            size="md"
            onClick={() => void save(entries)}
            disabled={!isDirty || isSaving || readOnly || invalid.length > 0 || newVariable.trim().length > 0}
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
