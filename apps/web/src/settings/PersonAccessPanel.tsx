/**
 * BRN-4: "Agents read only repositories the person can open on the Git host", a section of `/o/<slug>/settings/git`.
 * Every member reads it (`git.settings.get`); owners and admins switch it (`git.settings.update`,
 * `git.installation.manage`, audited as `git.settings_changed`). It is off in a new organisation. While it is on, a
 * person's chats, agent jobs and test runs read only the GitHub repositories their linked GitHub account can open
 * (public ones for everyone) and no GitLab or other repository; an answer names the repositories it did not read.
 *
 * CTL-5: where each person sees the repositories that they may read at the Git host, this is part of it, at every host (`isIncluded`).
 *
 * The switch saves at once: it is disabled while its request runs, shows the value the server answered, and puts the
 * switch back with the refusal's words when the request fails.
 */
import { useEffect, useId, useState } from 'react'
import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from './components/SettingsLoading'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsSwitch } from './components/SettingsSwitch'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export function PersonAccessPanel({ canEdit, isIncluded = false }: { canEdit: boolean; isIncluded?: boolean }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [saveProblem, setSaveProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('git.settings.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setEnabled(answer.agentReadsPersonAccess) },
      (error: unknown) => {
        if (!current) return
        const problem = settingsProblem(error)
        if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
        setLoadProblem(problem)
      },
    )
    return () => { current = false }
  }, [org.orgId, round])

  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setSaved(false)
    setSaveProblem(null)
    try {
      const answer = await platform.call('git.settings.update', { params: { orgId: org.orgId }, body: { agentReadsPersonAccess: next } })
      setEnabled(answer.agentReadsPersonAccess)
      setSaved(true)
    } catch (error) {
      const problem = settingsProblem(error)
      if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
      setSaveProblem(problem)
    } finally {
      setBusy(false)
    }
  }

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (enabled === null) return <SettingsLoading />
  return <PersonAccessView enabled={enabled || isIncluded} isIncluded={isIncluded} canEdit={canEdit} busy={busy} saved={saved} problem={saveProblem} onChange={next => void change(next)} />
}

export interface PersonAccessViewProps {
  enabled: boolean
  /** It is on because of which repositories a person sees (CTL-5), so there is nothing to switch here. */
  isIncluded?: boolean
  /** Owners and admins (`git.installation.manage`): a switch; everyone else: the value in words. */
  canEdit: boolean
  busy: boolean
  /** The last change was stored (its notice says what follows). */
  saved: boolean
  problem: SettingsProblem | null
  onChange(next: boolean): void
}

/** The section once read (tested on its own: `person-access.test.tsx`). */
export function PersonAccessView({ enabled, isIncluded = false, canEdit, busy, saved, problem, onChange }: PersonAccessViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div data-person-access={enabled ? 'on' : 'off'}>
      <SettingsCard
        id={`${id}-title`}
        icon={ShieldCheck}
        title={t('web.settings.git.personAccess.title')}
        footer={
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
            {t('web.settings.git.personAccess.linkHint')}
            <a href="/account/git-accounts" className="inline-flex items-center gap-1 pointer-coarse:min-h-11 font-medium text-accent hover:underline" data-person-access-link-account="">
              {t('web.settings.git.personAccess.linkAccount')}
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </a>
          </p>
        }
      >
        <div className="flex flex-col gap-3 text-label-sm">
          {canEdit ? (
            <label className="flex cursor-pointer items-center justify-between gap-4 font-medium">
              {t('web.settings.git.personAccess.label')}
              <SettingsSwitch
                checked={enabled}
                disabled={busy || isIncluded}
                aria-describedby={`${id}-help`}
                onChange={event => onChange(event.target.checked)}
                data-person-access-switch=""
              />
            </label>
          ) : (
            <p className="font-medium" data-person-access-read-only="">
              {isIncluded ? t('web.settings.git.personAccess.label') : enabled ? t('web.settings.git.personAccess.onReadOnly') : t('web.settings.git.personAccess.offReadOnly')}
            </p>
          )}
          <p id={`${id}-help`} className="leading-relaxed text-secondary">{t(isIncluded ? 'web.settings.git.personAccess.included' : 'web.settings.git.personAccess.help')}</p>
          {saved && !isIncluded && <Notice tone="info">{enabled ? t('web.settings.git.personAccess.savedOn') : t('web.settings.git.personAccess.savedOff')}</Notice>}
          {problem && <ProblemNotice problem={problem} />}
        </div>
      </SettingsCard>
    </div>
  )
}
