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
import { useSaveAfterTyping } from '@/hooks/useSaveAfterTyping'
import { modelChoicesOf } from '@/lib/connection-models'
import { SettingsCard, SettingsCardDivider, SettingsInput, SettingsMenuSelectRow, SettingsSection, SettingsTextarea } from '@/components/settings'

type AutoModeState = { connection?: string; model?: string; timeoutMs?: number; environmentNotes: string }
type AutoModeUpdate = { connection?: string | null; model?: string | null; timeoutMs?: number | null; environmentNotes?: string }

const SAME_AS_CHAT = '__chat__'
const DEFAULT_MODEL = ''
/** What the server keeps of the notes. Longer ones are not saved: cut in the middle of a name, they
 *  would tell the reviewer to trust another host. */
const MAX_NOTES = 2_000

const secondsOf = (state: AutoModeState): string => state.timeoutMs ? String(Math.round(state.timeoutMs / 1000)) : ''

export function AutoModeSettings() {
  const { t } = useTranslation()
  const { llmConnections } = useAppShellContext()
  const [state, setState] = useState<AutoModeState | null>(null)
  const [seconds, setSeconds] = useState('')
  const [notes, setNotes] = useState('')

  useEffect(() => {
    let cancelled = false
    void window.electronAPI.getAutoModeSettings().then(value => {
      if (cancelled) return
      setState(value)
      setSeconds(secondsOf(value))
      setNotes(value.environmentNotes)
    })
    return () => { cancelled = true }
  }, [])

  const save = async (update: AutoModeUpdate) => {
    try {
      const saved = await window.electronAPI.setAutoModeSettings(update)
      setState(saved)
      // The server keeps the time limit within 2 to 60: the box shows what holds, not what was typed
      if ('timeoutMs' in update) setSeconds(secondsOf(saved))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }
  const notesOver = notes.length - MAX_NOTES
  useSaveAfterTyping(notes, state?.environmentNotes, text => {
    if (text.length <= MAX_NOTES) void save({ environmentNotes: text })
  })

  const connectionOptions = [
    { value: SAME_AS_CHAT, label: t('settings.permissions.autoMode.sameAsChat') },
    ...llmConnections.map(connection => ({ value: connection.slug, label: connection.name || connection.slug })),
  ]

  // "Same as the chat" can be any connection, so it offers the models of all
  const modelsFor = (slug: string | undefined) =>
    modelChoicesOf(slug ? llmConnections.filter(connection => connection.slug === slug) : llmConnections)
  const models = modelsFor(state?.connection)
  const model = state?.model
  const modelOptions = [
    { value: DEFAULT_MODEL, label: t('settings.permissions.autoMode.modelPlaceholder') },
    ...models,
    // A model saved earlier that no connection lists (any more): shown, so that it can be seen and changed
    ...(model && !models.some(choice => choice.value === model)
      ? [{ value: model, label: model, description: t('settings.permissions.autoMode.modelNotListed') }]
      : []),
  ]

  const chooseConnection = (value: string) => {
    const connection = value === SAME_AS_CHAT ? null : value
    const keepsModel = !model || modelsFor(connection ?? undefined).some(choice => choice.value === model)
    void save({ connection, ...(keepsModel ? {} : { model: null }) })
  }

  return (
    <SettingsSection title={t('settings.permissions.autoMode.title')} description={t('settings.permissions.autoMode.description')}>
      <SettingsCard>
        <SettingsMenuSelectRow
          label={t('settings.permissions.autoMode.connection')}
          description={t('settings.permissions.autoMode.connectionDesc')}
          value={state?.connection ?? SAME_AS_CHAT}
          onValueChange={chooseConnection}
          options={connectionOptions}
          menuWidth={300}
          disabled={!state}
        />
        <SettingsCardDivider />
        <SettingsMenuSelectRow
          label={t('settings.permissions.autoMode.model')}
          description={t('settings.permissions.autoMode.modelDesc')}
          value={model ?? DEFAULT_MODEL}
          onValueChange={value => void save({ model: value || null })}
          options={modelOptions}
          menuWidth={300}
          searchable={modelOptions.length > 8}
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
          maxLength={MAX_NOTES}
          error={notesOver > 0 ? t('settings.permissions.autoMode.notesTooLong', { max: MAX_NOTES, over: notesOver }) : undefined}
          rows={4}
          disabled={!state}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
