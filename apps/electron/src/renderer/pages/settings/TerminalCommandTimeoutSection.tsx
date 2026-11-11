/**
 * Settings → AI → Terminal commands: how long one agent shell command may run (KR-44).
 *
 * Stored in config.json (`terminalCommandTimeoutSeconds`) and read by both agent backends on every
 * tool call, so a change applies to running sessions at once. See
 * packages/shared/src/agent/core/command-timeout.ts for how the limit is enforced.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_COMMAND_TIMEOUT_SECONDS,
  MAX_COMMAND_TIMEOUT_SECONDS,
} from '@nexgile/shared/agent/command-timeout'
import {
  SettingsSection,
  SettingsCard,
  SettingsMenuSelectRow,
  SettingsInput,
} from '@/components/settings'
import { TerminalProfileRow } from './TerminalProfileRow'

/** Timeouts offered as presets (seconds); anything else from 1 to 600 is "Custom". */
const PRESETS = [30, 60, 120, 300, 600] as const

/** Parses "45", "45s", "3m" or "1.5m" into whole seconds; null when it is not a number. */
export function parseTimeoutSeconds(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?)?$/i.exec(text.trim())
  if (!match) return null
  const value = Number(match[1]) * (match[2]?.toLowerCase().startsWith('m') ? 60 : 1)
  return Number.isFinite(value) ? Math.round(value) : null
}

export function TerminalCommandTimeoutSection() {
  const { t } = useTranslation()
  // undefined until loaded; null = no limit
  const [timeout, setTimeoutValue] = useState<number | null | undefined>(undefined)
  const [custom, setCustom] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    window.electronAPI?.getTerminalCommandTimeout().then((seconds) => {
      if (cancelled) return
      setTimeoutValue(seconds)
      setCustom(seconds !== null && !(PRESETS as readonly number[]).includes(seconds))
      setDraft(seconds !== null ? String(seconds) : '')
    }).catch((err) => {
      console.error('Failed to load terminal command timeout:', err)
    })
    return () => { cancelled = true }
  }, [])

  const save = useCallback(async (seconds: number | null) => {
    const previous = timeout
    setTimeoutValue(seconds)
    try {
      await window.electronAPI?.setTerminalCommandTimeout(seconds)
    } catch (err) {
      console.error('Failed to set terminal command timeout:', err)
      setTimeoutValue(previous)
    }
  }, [timeout])

  const handleSelect = useCallback((value: string) => {
    if (value === 'custom') {
      setCustom(true)
      setDraft(String(timeout ?? DEFAULT_COMMAND_TIMEOUT_SECONDS))
      return
    }
    setCustom(false)
    setError(undefined)
    void save(value === 'off' ? null : Number(value))
  }, [timeout, save])

  const commitDraft = useCallback(() => {
    const seconds = parseTimeoutSeconds(draft)
    if (seconds === null || seconds < 1 || seconds > MAX_COMMAND_TIMEOUT_SECONDS) {
      setError(t('settings.ai.commandTimeoutInvalid'))
      return
    }
    setError(undefined)
    setDraft(String(seconds))
    if (seconds !== timeout) void save(seconds)
  }, [draft, timeout, save, t])

  if (timeout === undefined) return null

  const presetLabels: Record<(typeof PRESETS)[number], string> = {
    30: t('settings.ai.commandTimeout30s'),
    60: t('settings.ai.commandTimeout1m'),
    120: t('settings.ai.commandTimeout2m'),
    300: t('settings.ai.commandTimeout5m'),
    600: t('settings.ai.commandTimeout10m'),
  }

  return (
    <SettingsSection title={t('settings.ai.terminal')} description={t('settings.ai.terminalDesc')}>
      <SettingsCard>
        <TerminalProfileRow />
        <SettingsMenuSelectRow
          label={t('settings.ai.commandTimeout')}
          description={t('settings.ai.commandTimeoutDesc')}
          value={custom ? 'custom' : timeout === null ? 'off' : String(timeout)}
          onValueChange={handleSelect}
          options={[
            ...PRESETS.map(seconds => ({
              value: String(seconds),
              label: presetLabels[seconds],
              description: seconds === DEFAULT_COMMAND_TIMEOUT_SECONDS
                ? t('settings.ai.commandTimeoutDefaultDesc')
                : seconds === MAX_COMMAND_TIMEOUT_SECONDS ? t('settings.ai.commandTimeoutMaxDesc') : undefined,
            })),
            { value: 'custom', label: t('settings.ai.commandTimeoutCustom'), description: t('settings.ai.commandTimeoutCustomDesc') },
            { value: 'off', label: t('settings.ai.commandTimeoutOff'), description: t('settings.ai.commandTimeoutOffDesc') },
          ]}
          menuWidth={320}
        />
        {custom && (
          <SettingsInput
            inCard
            label={t('settings.ai.commandTimeoutSeconds')}
            value={draft}
            onChange={(value) => { setDraft(value); setError(undefined) }}
            onBlur={commitDraft}
            onKeyDown={(e) => { if (e.key === 'Enter') commitDraft() }}
            placeholder="90"
            error={error}
          />
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
