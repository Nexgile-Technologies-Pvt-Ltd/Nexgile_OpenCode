/**
 * PRQ-5: "People may approve their own pull requests", a section of `/o/<slug>/settings/git`, behind `cloud.pull_request_page`. It speaks of the approvals that
 * are given in Nexgile, of a pull request that the person opened and of one that an agent opened for them; what the Git host forbids stays forbidden. Off in a new
 * organisation. Every member reads it (`git.settings.get`); Owners and Admins switch it (`git.settings.update`, audited as `git.settings_changed`).
 *
 * The switch saves at once: it is disabled while its request runs, shows what the server answered, and goes back with the words of a refusal.
 */
import { useEffect, useId, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { SettingsSwitch } from './components/SettingsSwitch'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

const problemOf = (error: unknown): SettingsProblem => {
  const problem = settingsProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

export function OwnApprovalsPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  const { t } = useTranslation()
  /** `null`: not read yet; `undefined`: the platform has no such choice. */
  const [isAllowed, setAllowed] = useState<boolean | null | undefined>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let isCurrent = true
    setLoadProblem(null)
    platform.call('git.settings.get', { params: { orgId } }).then(
      (answer) => { if (isCurrent) setAllowed(answer.approveOwn) },
      (error: unknown) => { if (isCurrent) setLoadProblem(problemOf(error)) },
    )
    return () => { isCurrent = false }
  }, [orgId, round])

  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setSaved(false)
    setProblem(null)
    try {
      setAllowed((await platform.call('git.settings.update', { params: { orgId }, body: { approveOwn: next } })).approveOwn)
      setSaved(true)
    } catch (error) {
      setProblem(problemOf(error))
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
  if (isAllowed === null) return <SettingsLoading />
  if (isAllowed === undefined) return null
  return <OwnApprovalsView isAllowed={isAllowed} canEdit={canEdit} busy={busy} saved={saved} problem={problem} onChange={next => void change(next)} />
}

export interface OwnApprovalsViewProps {
  isAllowed: boolean
  /** Owners and Admins (`git.installation.manage`): a switch; everybody else: the value in words. */
  canEdit: boolean
  busy: boolean
  saved: boolean
  problem: SettingsProblem | null
  onChange(next: boolean): void
}

/** The section once read (tested on its own: `own-approvals.test.tsx`). */
export function OwnApprovalsView({ isAllowed, canEdit, busy, saved, problem, onChange }: OwnApprovalsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div data-own-approvals={isAllowed ? 'on' : 'off'}>
      <SettingsCard id={`${id}-title`} icon={UserCheck} title={t('web.settings.git.ownApprovals.title')}>
        <div className="flex flex-col gap-3 text-label-sm">
          {canEdit ? (
            <label className="flex cursor-pointer items-center justify-between gap-4 font-medium">
              {t('web.settings.git.ownApprovals.label')}
              <SettingsSwitch checked={isAllowed} disabled={busy} aria-describedby={`${id}-help`} onChange={event => onChange(event.target.checked)} data-own-approvals-switch="" />
            </label>
          ) : (
            <p className="font-medium" data-own-approvals-read-only="">{t(isAllowed ? 'web.settings.git.ownApprovals.onReadOnly' : 'web.settings.git.ownApprovals.offReadOnly')}</p>
          )}
          <p id={`${id}-help`} className="leading-relaxed text-secondary">{t('web.settings.git.ownApprovals.help')}</p>
          <div role="status" data-press-result="" className="contents">
            {saved && <Notice tone="info">{t(isAllowed ? 'web.settings.git.ownApprovals.savedOn' : 'web.settings.git.ownApprovals.savedOff')}</Notice>}
          </div>
          {problem && <ProblemNotice problem={problem} />}
        </div>
      </SettingsCard>
    </div>
  )
}
