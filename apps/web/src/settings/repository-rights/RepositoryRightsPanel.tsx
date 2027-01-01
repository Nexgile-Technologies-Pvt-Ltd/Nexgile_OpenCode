/**
 * CTL-5: "Which repositories does a person see?", a section of `/o/<slug>/settings/git`, behind `cloud.repository_rights` (docs/cloud/repository-rights.md).
 * Every member reads the rule; Owners and Admins choose it, see how many people have linked an account and remind the others, read which Git servers cannot
 * say what a person may read, and open the list of the workspaces that are closed for somebody.
 *
 * Both rules ask before they are saved: the rights of each person close workspaces at once for whoever has not linked an account, and the list opens
 * for everybody what the Git host keeps from them.
 */
import { useEffect, useId, useState } from 'react'
import { ArrowUpRight, FolderLock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommitIdentity, OrgGitSettings, RepositoriesBy } from '@nexgile/platform-client'
import { RIGHTS_GUIDE_PATH } from '../../cloud/repository-rights/my-rights'
import { formatList, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { takesAway } from '../CommitNamesPanel'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { reportSettingsProblem } from '../settings-crash'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { ClosedPlacesDialog } from './ClosedPlacesDialog'
import { RULES } from './rights-words'

export type RepositoryRule = NonNullable<OrgGitSettings['repositories']>
export type RuleSaid = { kind: 'chosen' } | { kind: 'reminded'; people: number }

const problemOf = (error: unknown): SettingsProblem => {
  const problem = settingsProblem(error)
  if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'git')
  return problem
}

/** After a choice the Git hosts are asked behind it, and close or open workspaces as they answer: the numbers are read again meanwhile. */
const LOOKS_AGAIN_MS = [3_000, 10_000, 30_000]

export function RepositoryRightsPanel({ canEdit, connections, identity, onRule }: {
  canEdit: boolean
  /** How many Git connections the page shows: with another one the servers are read again. */
  connections: number
  /** Whose name stands on commits: with a person's, their accounts stay linked also without this rule. */
  identity: CommitIdentity
  onRule(by: RepositoriesBy): void
}) {
  const { t } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const params = { orgId }
  const { state, reload, refresh, set } = useLoaded(`repository-rights:${orgId}:${connections}`, async () => (await platform.call('git.settings.get', { params: { orgId } })).repositories ?? null)
  const [asks, setAsks] = useState<RepositoriesBy | null>(null)
  const [isListOpen, setListOpen] = useState(false)
  const [said, setSaid] = useState<RuleSaid | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const rule = state.status === 'ready' ? state.data : null
  const by = rule?.by
  useEffect(() => { if (by) onRule(by) }, [by, onRule])
  const isChosen = said?.kind === 'chosen'
  useEffect(() => {
    if (!isChosen) return
    const timers = LOOKS_AGAIN_MS.map(ms => setTimeout(refresh, ms))
    return () => timers.forEach(clearTimeout)
  }, [isChosen, refresh])
  // what somebody else chose, or the same person in another tab
  usePeriodicRefresh(refresh, LOOKS_AGAIN_MS.at(-1)!)

  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={problemOf(state.error)} inline />
        <div><SecondaryButton onClick={reload}>{t('cloud.common.retry')}</SecondaryButton></div>
      </div>
    )
  }
  // switched off meanwhile; and somebody alone in their own space chose the repositories themselves
  if (!rule || (personal && rule.by === 'list')) return null

  async function remind() {
    if (busy) return
    setBusy(true)
    setSaid(null)
    setProblem(null)
    try {
      setSaid({ kind: 'reminded', people: (await platform.call('git.settings.remind', { params })).people })
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <RepositoryRightsView rule={rule} canEdit={canEdit} busy={busy} said={said} problem={problem} onChoose={setAsks} onRemind={() => void remind()} onOpenList={() => setListOpen(true)} />
      {asks && (
        <ConfirmDialog
          name="repository-rule"
          title={t(RULES[asks].name)}
          description={asks === 'person' ? <BeforePerson rule={rule} /> : <BeforeList rule={rule} identity={identity} />}
          confirmLabel={t('web.settings.git.commitNames.takeAway')}
          busyLabel={t('web.settings.git.commitNames.saving')}
          onClose={() => setAsks(null)}
          onConfirm={async () => {
            setSaid(null)
            setProblem(null)
            const answer = await platform.call('git.settings.update', { params, body: { repositories: { by: asks } } })
            set(answer.repositories ?? null)
            setSaid({ kind: 'chosen' })
            setAsks(null)
          }}
        />
      )}
      {isListOpen && <ClosedPlacesDialog onClose={() => setListOpen(false)} onChanged={refresh} />}
    </>
  )
}

const silentHosts = (rule: RepositoryRule, why: 'no_sign_in' | 'no_rights'): string[] => [...new Set((rule.silent ?? []).filter(one => one.why === why).map(one => one.host))]

/** What follows from asking the Git host for each person, before it is saved. */
function BeforePerson({ rule }: { rule: RepositoryRule }) {
  const { t } = useTranslation()
  const { people } = rule
  const silent = [...silentHosts(rule, 'no_sign_in'), ...silentHosts(rule, 'no_rights')]
  return (
    <>
      {people && <p className="font-medium" data-rule-people={`${people.linked}/${people.total}`}>{t('web.settings.git.rights.people', { count: people.total, linked: formatNumber(people.linked), total: formatNumber(people.total) })}</p>}
      <p>{t('web.settings.git.rights.beforePerson')}</p>
      {silent.length > 0 && <p>{t('web.settings.git.rights.beforeSilent', { hosts: formatList(silent), count: silent.length })}</p>}
    </>
  )
}

function BeforeList({ rule, identity }: { rule: RepositoryRule; identity: CommitIdentity }) {
  const { t } = useTranslation()
  const closed = rule.closedWorkspaces ?? 0
  const linked = rule.people?.linked ?? 0
  const takes = takesAway({ identity: 'person', people: rule.people }, identity)
  return (
    <>
      <p>{t('web.settings.git.rights.beforeList')}</p>
      {closed > 0 && <p>{t('web.settings.git.rights.beforeListOpens', { count: closed, number: formatNumber(closed) })}</p>}
      {takes && <p data-takes={takes}>{t(takes === 'accounts' ? 'web.settings.git.commitNames.takesAccounts' : 'web.settings.git.commitNames.takesAccess', { count: linked, number: formatNumber(linked) })}</p>}
    </>
  )
}

export interface RepositoryRightsViewProps {
  rule: RepositoryRule
  /** Owners and Admins (`git.installation.manage`) choose; everybody else reads the choice in words. */
  canEdit: boolean
  busy: boolean
  said: RuleSaid | null
  problem: SettingsProblem | null
  onChoose(next: RepositoriesBy): void
  onRemind(): void
  onOpenList(): void
}

/** The section once read (tested on its own: `repository-rights.test.tsx`). */
export function RepositoryRightsView({ rule, canEdit, busy, said, problem, onChoose, onRemind, onOpenList }: RepositoryRightsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { by, people } = rule
  const closed = rule.closedWorkspaces ?? 0
  const [noSignIn, noRights] = [silentHosts(rule, 'no_sign_in'), silentHosts(rule, 'no_rights')]
  return (
    <div data-repository-rule={by}>
      <SettingsCard
        id={`${id}-title`}
        icon={FolderLock}
        title={t('web.settings.git.rights.title')}
        footer={
          <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-label-sm">
            <a href={RIGHTS_GUIDE_PATH} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center gap-1 font-medium text-accent hover:underline pointer-coarse:min-h-11">{t('web.settings.git.rights.guide')}<ArrowUpRight aria-hidden="true" className="size-4" /></a>
            {by === 'person' && <a href="/account/git-accounts" className="inline-flex min-h-6 items-center gap-1 font-medium text-accent hover:underline pointer-coarse:min-h-11">{t('web.settings.git.commitNames.linkAccount')}<ArrowUpRight aria-hidden="true" className="size-4" /></a>}
          </p>
        }
      >
        {canEdit ? (
          <div role="radiogroup" aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1">
            {(['list', 'person'] as const).map(value => (
              <label key={value} className="grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 rounded-md py-1.5 text-label-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent">
                <input
                  type="radio"
                  name={id}
                  value={value}
                  checked={by === value}
                  disabled={busy}
                  onChange={() => onChoose(value)}
                  aria-labelledby={`${id}-${value}`}
                  aria-describedby={`${id}-${value}-hint`}
                  className="mt-1 size-3.5 accent-accent-solid outline-none"
                  data-choice={`repository-rule:${value}`}
                />
                <span id={`${id}-${value}`} className="text-label font-semibold">{t(RULES[value].name)}</span>
                <span id={`${id}-${value}-hint`} className="col-start-2 text-secondary">{t(RULES[value].hint)}</span>
              </label>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1 text-label-sm" data-repository-rule-read-only="">
            <p className="font-medium">{t(RULES[by].name)}</p>
            <p className="text-secondary">{t(RULES[by].hint)}</p>
            <p className="text-secondary">{t('web.settings.git.commitNames.whoChanges')}</p>
          </div>
        )}
        {closed > 0 && (
          <button
            type="button"
            onClick={onOpenList}
            aria-haspopup="dialog"
            className="inline-flex min-h-7 max-w-full items-center self-start rounded-full bg-info-tint px-3 py-1 text-start text-label-sm font-medium text-info hover:underline pointer-coarse:min-h-11"
            data-closed-workspaces={closed}
          >
            {t('web.settings.git.rights.closed', { count: closed, number: formatNumber(closed) })}
          </button>
        )}
        {by === 'person' && people && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-rule-people={`${people.linked}/${people.total}`}>
            <span>{t('web.settings.git.rights.people', { count: people.total, linked: formatNumber(people.linked), total: formatNumber(people.total) })}</span>
            {people.linked < people.total && <button type="button" onClick={onRemind} disabled={busy} className="min-h-6 rounded-sm font-medium text-accent hover:underline disabled:opacity-50 pointer-coarse:min-h-11" data-rule-remind="">{t('web.settings.git.commitNames.remind')}</button>}
          </p>
        )}
        {by === 'person' && noSignIn.length > 0 && <Notice tone="info"><span data-silent="no_sign_in">{t('web.settings.git.rights.silentSignIn', { hosts: formatList(noSignIn), count: noSignIn.length })}</span></Notice>}
        {by === 'person' && noRights.length > 0 && <Notice tone="info"><span data-silent="no_rights">{t('web.settings.git.rights.silentRights', { hosts: formatList(noRights), count: noRights.length })}</span></Notice>}
        <div role="status" data-press-result="" className="contents">
          {said?.kind === 'chosen' && <Notice tone="info">{t(by === 'person' ? 'web.settings.git.rights.savedPerson' : 'web.settings.git.rights.savedList')}</Notice>}
          {said?.kind === 'reminded' && (
            <Notice tone="info">
              {said.people > 0 ? t('web.settings.git.commitNames.reminded', { count: said.people, number: formatNumber(said.people) }) : t('web.settings.git.commitNames.remindedToday')}
            </Notice>
          )}
        </div>
        {problem && <ProblemNotice problem={problem} />}
      </SettingsCard>
    </div>
  )
}
