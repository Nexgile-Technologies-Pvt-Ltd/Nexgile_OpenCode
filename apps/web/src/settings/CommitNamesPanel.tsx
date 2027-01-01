/**
 * PRQ-6: "Whose name stands on a commit and a pull request?", a section of `/o/<slug>/settings/git`, behind `cloud.person_commits`.
 * Every member reads it (`git.settings.get`); Owners and Admins choose (`git.settings.update`), see how many people have linked an
 * account, and remind the others (`git.settings.remind`).
 *
 * A choice is saved at once. One that takes something away asks first: with our bot every linked account is unlinked, and with the
 * person beside it our access to them is deleted. Under a choice with a name of people stands how they sign in at the servers that are
 * not GitHub (`GitSignInsPanel.tsx`). The page shows the last commits with the name that each has under it (`LastCommitsPanel.tsx`).
 */
import { useEffect, useId, useState } from 'react'
import { ArrowUpRight, UserPen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommitIdentity, OrgGitSettings } from '@nexgile/platform-client'
import { formatNumber } from '../format'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { hasRoute } from '../account/AccountLayout'
import { PullRequestGuide } from '../cloud/PullRequestGuide'
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { ChoiceCards } from './components/ChoiceCards'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsCard } from './components/SettingsCard'
import { SettingsLoading } from './components/SettingsLoading'
import { SettingsSwitch } from './components/SettingsSwitch'
import { GitSignInsPanel } from './GitSignInsPanel'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export type Commits = NonNullable<OrgGitSettings['commits']>
/** What stands under the choice after something was done. */
export type Said = { kind: 'chosen' } | { kind: 'reminded'; people: number }

const NAMES: Record<CommitIdentity, { name: string; hint: string }> = {
  bot: { name: 'web.settings.git.commitNames.bot', hint: 'web.settings.git.commitNames.botHint' },
  bot_with_person: { name: 'web.settings.git.commitNames.botWithPerson', hint: 'web.settings.git.commitNames.botWithPersonHint' },
  person: { name: 'web.settings.git.commitNames.person', hint: 'web.settings.git.commitNames.personHint' },
}
const ORDER: readonly CommitIdentity[] = ['bot', 'bot_with_person', 'person']

/** What a choice takes away from people who have linked an account; null: nothing. `accountsStay`: they are asked for what each person may read too (CTL-5). */
export function takesAway(now: Pick<Commits, 'identity' | 'people'>, next: CommitIdentity, accountsStay = false): 'accounts' | 'access' | null {
  if (accountsStay || (now.people?.linked ?? 0) === 0 || next === now.identity || next === 'person') return null
  if (next === 'bot') return 'accounts'
  return now.identity === 'person' ? 'access' : null
}

const problemOf = (error: unknown): SettingsProblem => {
  const problem = settingsProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

export function CommitNamesPanel({ canEdit, connections, accountsStay = false, onIdentity }: {
  canEdit: boolean
  /** How many Git connections the page shows. */
  connections: number
  /** CTL-5: each person sees what they may read at the Git host, so their accounts stay linked with every choice here. */
  accountsStay?: boolean
  /** Whose name stands on commits: with a person's there are commits to show. */
  onIdentity(identity: CommitIdentity): void
}) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [commits, setCommits] = useState<Commits | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<Said | null>(null)
  const [asks, setAsks] = useState<{ next: CommitIdentity; what: 'accounts' | 'access' } | null>(null)
  const [round, setRound] = useState(0)
  const params = { orgId: org.orgId }
  const hasNames = commits !== null && commits.identity !== 'bot'
  const identity = commits?.identity
  useEffect(() => { if (identity) onIdentity(identity) }, [identity, onIdentity])

  useEffect(() => {
    let isCurrent = true
    setLoadProblem(null)
    platform.call('git.settings.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (isCurrent) setCommits(answer.commits ?? null) },
      (error: unknown) => { if (isCurrent) setLoadProblem(problemOf(error)) },
    )
    return () => { isCurrent = false }
  }, [org.orgId, round])

  const save = async (identity: CommitIdentity, required: boolean) => {
    const answer = await platform.call('git.settings.update', { params, body: { commits: { identity, required } } })
    setCommits(answer.commits ?? null)
    setSaid({ kind: 'chosen' })
  }
  async function run(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setSaid(null)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  /** The numbers again, without a word when it fails: what is shown stays. */
  const readAgain = () => void platform.call('git.settings.get', { params }).then(answer => setCommits(answer.commits ?? null), () => {})

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('cloud.common.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (!commits) return <SettingsLoading />
  return (
    <>
      <CommitNamesView
        commits={commits}
        accountsStay={accountsStay}
        canEdit={canEdit}
        busy={busy}
        said={said}
        problem={problem}
        onChoose={(next) => {
          const what = takesAway(commits, next, accountsStay)
          if (what) setAsks({ next, what })
          else void run(() => save(next, false))
        }}
        onRequire={required => void run(() => save(commits.identity, required))}
        onRemind={() => void run(async () => setSaid({ kind: 'reminded', people: (await platform.call('git.settings.remind', { params })).people }))}
      />
      {/* nobody signs in anywhere while everything is our bot's */}
      {canEdit && hasNames && hasRoute('git.signIns.list') && <GitSignInsPanel connections={connections} onPeople={readAgain} />}
      {asks && (
        <ConfirmDialog
          name="commit-names"
          danger
          title={t(NAMES[asks.next].name)}
          description={<p>{t(asks.what === 'accounts' ? 'web.settings.git.commitNames.takesAccounts' : 'web.settings.git.commitNames.takesAccess', { count: commits.people?.linked ?? 0, number: formatNumber(commits.people?.linked ?? 0) })}</p>}
          confirmLabel={t('web.settings.git.commitNames.takeAway')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          onClose={() => setAsks(null)}
          onConfirm={async () => {
            setSaid(null)
            setProblem(null)
            await save(asks.next, false)
            setAsks(null)
          }}
        />
      )}
    </>
  )
}

export interface CommitNamesViewProps {
  commits: Commits
  accountsStay?: boolean
  /** Owners and Admins (`git.installation.manage`) choose; everybody else reads the choice in words. */
  canEdit: boolean
  busy: boolean
  said: Said | null
  problem: SettingsProblem | null
  onChoose(next: CommitIdentity): void
  onRequire(required: boolean): void
  onRemind(): void
}

/** The section once read (tested on its own: `commit-names.test.tsx`). */
export function CommitNamesView({ commits, accountsStay = false, canEdit, busy, said, problem, onChoose, onRequire, onRemind }: CommitNamesViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { identity, required, people } = commits
  const hintOf = (one: CommitIdentity) => t(one === 'bot' && accountsStay ? 'web.settings.git.commitNames.botHintStays' : NAMES[one].hint)
  const isOthers = people !== null && people.linked < people.total
  return (
    <div data-commit-names={identity}>
      <SettingsCard
        id={`${id}-title`}
        icon={UserPen}
        title={t('web.settings.git.commitNames.title')}
        footer={identity === 'bot' ? undefined : (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
            {t('web.settings.git.commitNames.linkHint')}
            <a href="/account/git-accounts" className="inline-flex items-center gap-1 font-medium text-accent hover:underline" data-commit-names-account="">
              {t('web.settings.git.commitNames.linkAccount')}
              <ArrowUpRight aria-hidden="true" className="size-4" />
            </a>
          </p>
        )}
      >
        {canEdit ? (
          <ChoiceCards
            name="commit-names"
            labelledBy={`${id}-title`}
            value={identity}
            disabled={busy}
            choices={ORDER.map(value => ({ value, name: t(NAMES[value].name), hint: hintOf(value) }))}
            onPick={onChoose}
          />
        ) : (
          <div className="flex flex-col gap-1 text-label-sm" data-commit-names-read-only="">
            <p className="font-medium">{t(NAMES[identity].name)}</p>
            <p className="text-secondary">{hintOf(identity)}{required && <> {t('web.settings.git.commitNames.requiredReadOnly')}</>}</p>
            <p className="text-secondary">{t('web.settings.git.commitNames.whoChanges')}</p>
          </div>
        )}
        {canEdit && identity !== 'bot' && (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-label-sm">
            {identity === 'person' && (
              <label className="flex min-w-0 cursor-pointer items-center gap-3">
                <SettingsSwitch checked={required} disabled={busy} onChange={event => onRequire(event.target.checked)} data-commit-names-required="" />
                {t('web.settings.git.commitNames.required')}
              </label>
            )}
            {people && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:ms-auto" data-commit-names-people={`${people.linked}/${people.total}`}>
                <span>{t('web.settings.git.commitNames.people', { count: people.total, linked: formatNumber(people.linked), total: formatNumber(people.total) })}</span>
                {isOthers && (
                  <button type="button" onClick={onRemind} disabled={busy} className="min-h-6 rounded-sm font-medium text-accent hover:underline disabled:opacity-50" data-commit-names-remind="">
                    {t('web.settings.git.commitNames.remind')}
                  </button>
                )}
              </p>
            )}
          </div>
        )}
        <div role="status" data-press-result="" className="contents">
          {said?.kind === 'chosen' && <Notice tone="info">{t(SAVED[identity])}</Notice>}
          {said?.kind === 'reminded' && (
            <Notice tone="info">
              {said.people > 0 ? t('web.settings.git.commitNames.reminded', { count: said.people, number: formatNumber(said.people) }) : t('web.settings.git.commitNames.remindedToday')}
            </Notice>
          )}
        </div>
        {problem && <ProblemNotice problem={problem} />}
        <PullRequestGuide part="names" />
      </SettingsCard>
    </div>
  )
}

const SAVED: Record<CommitIdentity, string> = {
  bot: 'web.settings.git.commitNames.savedBot',
  bot_with_person: 'web.settings.git.commitNames.savedBotWithPerson',
  person: 'web.settings.git.commitNames.savedPerson',
}
