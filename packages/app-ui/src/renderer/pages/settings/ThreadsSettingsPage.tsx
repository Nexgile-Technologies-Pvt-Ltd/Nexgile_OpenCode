/**
 * ThreadsSettingsPage (THR-01, issue #142)
 *
 * The Coding Agent's `threads.*` settings, with the same names and defaults: Threads on or off,
 * Threads at once, Daily cap, minutes between pull request checks, where a thread works, the
 * first look and condensing idle threads. `threadsLocation` does not apply: threads live on each
 * project's page.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsInput,
  SettingsRadioGroup,
  SettingsRadioCard,
} from '@/components/settings'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import { useThreadsSettings } from '@/hooks/useThreadsSettings'
import { THREADS_SETTING_LIMITS, type ThreadIsolation, type ThreadsSettings } from '@nexgile/shared/threads/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'threads',
}

type NumberKey = keyof typeof THREADS_SETTING_LIMITS

/** A whole number within its limits, saved when the field loses focus or Enter is pressed. */
function NumberSetting({ name, value, label, description, onSave }: {
  name: NumberKey
  value: number
  label: string
  description: string
  onSave: (value: number) => Promise<void>
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(String(value))
  const [error, setError] = useState<string | undefined>()
  useEffect(() => { setText(String(value)) }, [value])
  const { min, max } = THREADS_SETTING_LIMITS[name]
  const commit = () => {
    const n = Number(text.trim())
    if (!Number.isInteger(n) || n < min || n > max) {
      setError(t('settings.threads.outOfRange', { min, max }))
      return
    }
    setError(undefined)
    if (n !== value) void onSave(n)
  }
  return (
    <SettingsInput
      inCard
      label={label}
      description={description}
      value={text}
      onChange={setText}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
      error={error}
    />
  )
}

export default function ThreadsSettingsPage() {
  const { t } = useTranslation()
  const { settings, loaded, update } = useThreadsSettings()

  const save = async (patch: Partial<ThreadsSettings>) => {
    try {
      await update(patch)
    } catch (err) {
      toast.error(t('settings.threads.saveFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <SettingsPage
      title={t('settings.threads.title')}
      description={t('settings.threads.description')}
      actions={<HeaderMenu route={routes.view.settings('threads')} />}
    >
      {loaded && (
        <>
          <SettingsCard>
            <SettingsToggle
              label={t('settings.threads.enabled')}
              description={t('settings.threads.enabledDesc')}
              checked={settings.enabled}
              onCheckedChange={(enabled) => { void save({ enabled }) }}
            />
          </SettingsCard>

          <SettingsSection title={t('settings.threads.limits')}>
            <SettingsCard>
              <NumberSetting
                name="maxAtOnce"
                value={settings.maxAtOnce}
                label={t('settings.threads.maxAtOnce')}
                description={t('settings.threads.maxAtOnceDesc')}
                onSave={(maxAtOnce) => save({ maxAtOnce })}
              />
              <NumberSetting
                name="dailyCap"
                value={settings.dailyCap}
                label={t('settings.threads.dailyCap')}
                description={t('settings.threads.dailyCapDesc')}
                onSave={(dailyCap) => save({ dailyCap })}
              />
              <NumberSetting
                name="prPollMinutes"
                value={settings.prPollMinutes}
                label={t('settings.threads.prPollMinutes')}
                description={t('settings.threads.prPollMinutesDesc')}
                onSave={(prPollMinutes) => save({ prPollMinutes })}
              />
            </SettingsCard>
          </SettingsSection>

          <SettingsSection title={t('settings.threads.defaultIsolation')} description={t('settings.threads.defaultIsolationDesc')}>
            <SettingsRadioGroup<ThreadIsolation> label={t('settings.threads.defaultIsolation')} value={settings.defaultIsolation} onValueChange={(defaultIsolation) => { void save({ defaultIsolation }) }}>
              <SettingsRadioCard value="worktree" label={t('settings.threads.isolationWorktree')} description={t('settings.threads.isolationWorktreeDesc')} />
              <SettingsRadioCard value="folder" label={t('settings.threads.isolationFolder')} description={t('settings.threads.isolationFolderDesc')} />
            </SettingsRadioGroup>
          </SettingsSection>

          <SettingsCard>
            <SettingsToggle
              label={t('settings.threads.exploreOnFirstOpen')}
              description={t('settings.threads.exploreOnFirstOpenDesc')}
              checked={settings.exploreOnFirstOpen}
              onCheckedChange={(exploreOnFirstOpen) => { void save({ exploreOnFirstOpen }) }}
            />
            <SettingsToggle
              label={t('settings.threads.condenseIdle')}
              description={t('settings.threads.condenseIdleDesc')}
              checked={settings.condenseIdle}
              onCheckedChange={(condenseIdle) => { void save({ condenseIdle }) }}
            />
          </SettingsCard>
        </>
      )}
    </SettingsPage>
  )
}
