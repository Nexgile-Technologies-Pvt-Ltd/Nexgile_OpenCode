/**
 * Settings → Permissions → Auto mode: the reviewer model Auto mode uses (Claude Code's auto mode,
 * Cowork's "Automatically approve"). Unset, it runs on the chat's own connection and model, as
 * Claude Code's CLAUDE_CODE_AUTO_MODE_MODEL is unset by default. The time limit leaves an action
 * the reviewer has not judged in time with the person; the notes describe infrastructure the person
 * trusts and are shown to the reviewer. App-wide; a change applies to the next check.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAppShellContext } from '@/context/AppShellContext'
import { SettingsCard, SettingsCardDivider, SettingsInput, SettingsMenuSelectRow, SettingsSection, SettingsTextarea } from '@/components/settings'

type AutoModeState = { connection?: string; model?: string; timeoutMs?: number; environmentNotes: string }
type AutoModeUpdate = { connection?: string | null; model?: string | null; timeoutMs?: number | null; environmentNotes?: string }

const SAME_AS_CHAT = '__chat__'

export function AutoModeSettings() {
  const { t } = useTranslation()
  const { llmConnections } = useAppShellContext()
  const [state, setState] = useState<AutoModeState | null>(null)
  const [model, setModel] = useState('')
  const [seconds, setSeconds] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getAutoModeSettings().then(value => {
      if (cancelled) return
      setState(value)
      setModel(value.model ?? '')
      setSeconds(value.timeoutMs ? String(Math.round(value.timeoutMs / 1000)) : '')
      setNotes(value.environmentNotes)
    })
    return () => { cancelled = true }
  }, [])

  // The notes are saved a moment after typing stops
  useEffect(() => {
    if (!state || notes === state.environmentNotes) return
    const timer = setTimeout(() => void save({ environmentNotes: notes }), 800)
    return () => clearTimeout(timer)
  }, [notes, state])

  const save = async (update: AutoModeUpdate) => {
    try {
      setState(await window.electronAPI.setAutoModeSettings(update))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const connectionOptions = [
    { value: SAME_AS_CHAT, label: t('settings.permissions.autoMode.sameAsChat') },
    ...llmConnections.map(connection => ({ value: connection.slug, label: connection.name || connection.slug })),
  ]

  return (
    <SettingsSection title={t('settings.permissions.autoMode.title')} description={t('settings.permissions.autoMode.description')}>
      <SettingsCard>
        <SettingsMenuSelectRow
          label={t('settings.permissions.autoMode.connection')}
          description={t('settings.permissions.autoMode.connectionDesc')}
          value={state?.connection ?? SAME_AS_CHAT}
          onValueChange={value => void save({ connection: value === SAME_AS_CHAT ? null : value })}
          options={connectionOptions}
          menuWidth={300}
          disabled={!state}
        />
        <SettingsCardDivider />
        <SettingsInput
          inCard
          label={t('settings.permissions.autoMode.model')}
          description={t('settings.permissions.autoMode.modelDesc')}
          value={model}
          onChange={setModel}
          onBlur={() => { if ((state?.model ?? '') !== model.trim()) void save({ model: model.trim() || null }) }}
          placeholder={t('settings.permissions.autoMode.modelPlaceholder')}
          disabled={!state}
        />
        <SettingsCardDivider />
        <SettingsInput
          inCard
          label={t('settings.permissions.autoMode.timeout')}
          description={t('settings.permissions.autoMode.timeoutDesc')}
          value={seconds}
          // Seconds as digits (the settings input has no number type); the server keeps it within 2 to 60
          onChange={(next) => setSeconds(next.replace(/[^0-9]/g, ''))}
          onBlur={() => {
            const value = Number(seconds)
            void save({ timeoutMs: seconds.trim() && Number.isFinite(value) ? value * 1000 : null })
          }}
          placeholder="15"
          disabled={!state}
        />
        <SettingsCardDivider />
        <SettingsTextarea
          inCard
          label={t('settings.permissions.autoMode.notes')}
          description={t('settings.permissions.autoMode.notesDesc')}
          value={notes}
          onChange={setNotes}
          placeholder={t('settings.permissions.autoMode.notesPlaceholder')}
          maxLength={2000}
          rows={4}
          disabled={!state}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
