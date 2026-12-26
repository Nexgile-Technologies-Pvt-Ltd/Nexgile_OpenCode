/**
 * PreferencesPage
 *
 * Form-based editor for stored user preferences (~/.nexgile-opencode/preferences.json).
 * Features:
 * - Fixed input fields for known preferences (name, timezone, location, language)
 * - Free-form textarea for notes
 * - Auto-saves on change with debouncing; what else the file holds stays as it is
 */

import * as React from 'react'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import { openFileFromSettings } from '@/atoms/workbench'
import { useRoleAllows } from '@/host'
import { changedPreferences, emptyPreferencesForm, preferencesEditContext, readPreferencesForm, withPreferencesForm, type PreferencesFormState } from '@/lib/preferences-form'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsInput,
  SettingsTextarea,
} from '@/components/settings'
import { EditPopover, EditButton, getEditConfig } from '@/components/ui/EditPopover'
import type { DetailsPageMeta } from '@/lib/navigation-registry'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'preferences',
}

const SAVE_WAIT_MS = 500

export default function PreferencesPage() {
  const { t } = useTranslation()
  const [formState, setFormState] = useState<PreferencesFormState>(emptyPreferencesForm)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [preferencesPath, setPreferencesPath] = useState<string | null>(null)
  const readOnly = !useRoleAllows(RPC_CHANNELS.preferences.WRITE)
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const formStateRef = useRef(formState)
  // The page's fields as they are in the file: a save changes only what differs from it
  const savedRef = useRef(formState)
  const savingRef = useRef<Promise<void>>(Promise.resolve())

  const load = useCallback(async () => {
    // Read again, the page stays as it is until the answer is there
    setLoadState(state => state === 'ready' ? state : 'loading')
    try {
      const { content, path } = await window.electronAPI.readPreferences()
      setPreferencesPath(path)
      const stored = readPreferencesForm(content)
      savedRef.current = stored
      formStateRef.current = stored
      setFormState(stored)
      setLoadState('ready')
    } catch (error) {
      console.error('Failed to load stored user preferences:', error)
      setLoadState('failed')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = useCallback(() => {
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    saveTimeoutRef.current = null
    // One after the other: each save reads the file that the one before it wrote
    savingRef.current = savingRef.current.then(async () => {
      const next = formStateRef.current
      if (changedPreferences(savedRef.current, next).length === 0) return
      try {
        const { content } = await window.electronAPI.readPreferences()
        const result = await window.electronAPI.writePreferences(withPreferencesForm(content, savedRef.current, next, Date.now()))
        if (!result.success) throw new Error(result.error)
        savedRef.current = next
      } catch (error) {
        toast.error(t('settings.preferences.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
      }
    })
  }, [t])

  // Leaving the page saves what was typed last
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => () => saveRef.current(), [])

  const updateField = useCallback((field: keyof PreferencesFormState, value: string) => {
    formStateRef.current = { ...formStateRef.current, [field]: value }
    setFormState(formStateRef.current)
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current)
    saveTimeoutRef.current = setTimeout(save, SAVE_WAIT_MS)
  }, [save])

  // The agent changes the file, not the page: when its panel closes, the page shows what the file says now
  const [askOpen, setAskOpen] = useState(false)
  const openAsk = (open: boolean) => {
    setAskOpen(open)
    save()
    if (!open) void savingRef.current.then(load)
  }

  if (loadState === 'loading') {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner className="text-lg text-tertiary" />
      </div>
    )
  }

  if (loadState === 'failed') {
    return (
      <SettingsPage title={t('settings.preferences.title')} description={t('settings.preferences.description')}>
        <p role="alert" className="text-label text-secondary">{t('settings.preferences.loadFailed')}</p>
        <div className="flex gap-2">
          <Button variant="secondary" size="md" onClick={() => { void load() }}>{t('common.retry')}</Button>
          {preferencesPath && (
            <Button variant="secondary" size="md" onClick={() => openFileFromSettings(preferencesPath)}>{t('common.editFile')}</Button>
          )}
        </div>
      </SettingsPage>
    )
  }

  const askConfig = getEditConfig('preferences-notes', preferencesPath ?? '')

  return (
    <SettingsPage
      title={t("settings.preferences.title")}
      description={t("settings.preferences.description")}
      actions={<HeaderMenu route={routes.view.settings('preferences')} helpFeature="preferences" />}
    >
      {/* Basic Info */}
      <SettingsSection
        title={t("settings.preferences.basicInfo")}
        description={t("settings.preferences.basicInfoDesc")}
      >
        <SettingsCard divided>
          <SettingsInput
            label={t("settings.preferences.name")}
            description={t("settings.preferences.nameDesc")}
            value={formState.name}
            onChange={(v) => updateField('name', v)}
            disabled={readOnly}
            placeholder={t("settings.preferences.namePlaceholder")}
            inCard
          />
          <SettingsInput
            label={t("settings.preferences.timezone")}
            description={t("settings.preferences.timezoneDesc")}
            value={formState.timezone}
            onChange={(v) => updateField('timezone', v)}
            disabled={readOnly}
            placeholder={t("settings.preferences.timezonePlaceholder")}
            inCard
          />
        </SettingsCard>
      </SettingsSection>

      {/* Location */}
      <SettingsSection
        title={t("settings.preferences.location")}
        description={t("settings.preferences.locationDesc")}
      >
        <SettingsCard divided>
          <SettingsInput
            label={t("settings.preferences.city")}
            description={t("settings.preferences.cityDesc")}
            value={formState.city}
            onChange={(v) => updateField('city', v)}
            disabled={readOnly}
            placeholder={t("settings.preferences.cityPlaceholder")}
            inCard
          />
          <SettingsInput
            label={t("settings.preferences.country")}
            description={t("settings.preferences.countryDesc")}
            value={formState.country}
            onChange={(v) => updateField('country', v)}
            disabled={readOnly}
            placeholder={t("settings.preferences.countryPlaceholder")}
            inCard
          />
        </SettingsCard>
      </SettingsSection>

      {/* Notes */}
      <SettingsSection
        title={t("settings.preferences.notes")}
        description={t("settings.preferences.notesDesc")}
        action={
          // EditPopover for AI-assisted notes editing with "Edit File" as secondary action
          preferencesPath ? (
            <EditPopover
              trigger={<EditButton />}
              {...askConfig}
              context={{ ...askConfig.context, context: preferencesEditContext(formState.notes) }}
              open={askOpen}
              onOpenChange={openAsk}
              secondaryAction={{
                label: t("common.editFile"),
                filePath: preferencesPath!,
              }}
            />
          ) : null
        }
      >
        <SettingsCard divided={false}>
          <SettingsTextarea
            ariaLabel={t("settings.preferences.notes")}
            value={formState.notes}
            onChange={(v) => updateField('notes', v)}
            disabled={readOnly}
            placeholder={t("settings.preferences.notesPlaceholder")}
            rows={5}
            inCard
          />
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}
