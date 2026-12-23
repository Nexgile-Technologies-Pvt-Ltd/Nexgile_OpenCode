/**
 * One on or off of the organisation: every member reads it, owners and admins (`org.update`) switch it.
 *
 * The switch saves at once: it is disabled while its request runs, shows the value the server answered, and puts the
 * switch back with the refusal's words when the request fails.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsLoading } from './components/SettingsLoading'
import { SettingsSwitch } from './components/SettingsSwitch'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

/** The sentences, as catalogue keys. */
export interface OrgSwitchWords {
  help: string
  label: string
  /** Its value for people who may not change it. */
  onReadOnly: string
  offReadOnly: string
  /** What follows from the change that was just stored. */
  savedOn: string
  savedOff: string
}

export interface OrgSwitchViewProps {
  /** `data-<name>` and `data-<name>-switch`, for the tests. */
  name: string
  words: OrgSwitchWords
  enabled: boolean
  canEdit: boolean
  busy: boolean
  /** The last change was stored (its notice says what follows). */
  saved: boolean
  problem: SettingsProblem | null
  onChange(next: boolean): void
}

export function OrgSwitchView({ name, words, enabled, canEdit, busy, saved, problem, onChange }: OrgSwitchViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-4" {...{ [`data-${name}`]: enabled ? 'on' : 'off' }}>
      <p id={`${id}-help`} className="text-label-sm leading-relaxed text-secondary">{t(words.help)}</p>
      {canEdit ? (
        <label className="flex cursor-pointer items-center gap-3 border-t border-border pt-4 text-label-sm font-medium">
          <SettingsSwitch checked={enabled} disabled={busy} aria-describedby={`${id}-help`} onChange={event => onChange(event.target.checked)} {...{ [`data-${name}-switch`]: '' }} />
          {t(words.label)}
        </label>
      ) : (
        <p className="text-label-sm" {...{ [`data-${name}-read-only`]: '' }}>{t(enabled ? words.onReadOnly : words.offReadOnly)}</p>
      )}
      {saved && <Notice tone="info">{t(enabled ? words.savedOn : words.savedOff)}</Notice>}
      {problem && <ProblemNotice problem={problem} />}
    </div>
  )
}

export interface OrgSwitchPanelProps extends Pick<OrgSwitchViewProps, 'name' | 'words' | 'canEdit'> {
  /** The settings page it stands on, for the report of a problem. */
  page?: string
  read(): Promise<{ enabled: boolean }>
  write(enabled: boolean): Promise<{ enabled: boolean }>
}

/** Reads the value when it is shown; give it a `key` where `read` changes what it reads. */
export function OrgSwitchPanel({ name, page = 'ai', words, canEdit, read, write }: OrgSwitchPanelProps) {
  const { t } = useTranslation()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [saveProblem, setSaveProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    read().then(
      (answer) => { if (current) setEnabled(answer.enabled) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
    // once, and again when a person tries again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round])

  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setSaved(false)
    setSaveProblem(null)
    try {
      setEnabled((await write(next)).enabled)
      setSaved(true)
    } catch (error) {
      const problem = settingsProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, page)
      setSaveProblem(problem)
    } finally {
      setBusy(false)
    }
  }

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.settings.ai.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (enabled === null) return <SettingsLoading />
  return <OrgSwitchView name={name} words={words} enabled={enabled} canEdit={canEdit} busy={busy} saved={saved} problem={saveProblem} onChange={next => void change(next)} />
}
