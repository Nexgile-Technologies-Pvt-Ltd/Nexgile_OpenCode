/**
 * `/o/<slug>/settings/git` (WEB-07 step 5): the organisation's Git installations and their repositories. Every member
 * sees them (`repo.list`); owners and admins (`git.installation.manage`) install the GitHub App on another account,
 * refresh an installation's repositories from GitHub (`repositories.sync`, once per 5 minutes: a 429 says when it can
 * run again) and remove an installation after typing its account login (`git.installations.detach`), after which the
 * page shows where to uninstall the App on GitHub (detaching does not uninstall it).
 *
 * RPO-3: while `cloud.azure_devops` is on, they also connect an Azure DevOps organisation and replace what it signs in with
 * (`AzureDevOpsDialog.tsx`), and get the password for its service hooks (`HostHooksDialog.tsx`, RPO-3.3). RPO-4: while
 * `cloud.bitbucket` is on, the same of a workspace, a project or a repository of Bitbucket (`BitbucketDialog.tsx`) and of its
 * webhook. GitLab (`GitLabDialog.tsx`) and any other server with Git over HTTPS (`GitServerDialog.tsx`), whose repositories a
 * person adds and removes one by one, have no switch (PLT-06). RPO-9: while `cloud.git_relay` is on, a Git server inside the company's network, which a relay there reaches
 * (`RelayGitDialog.tsx`); its card says how that relay does (`RelayedConnection.tsx`), and is read again while the page is open.
 *
 * PRQ-1: while `cloud.auto_review` is on, each repository of a host whose pull requests can be reviewed has the switch of the automatic review
 * (`ReviewSwitch.tsx`), which owners and admins press and everybody else reads. DOR-9: while `cloud.comment_commands` and `cloud.start_outside` are on, it has the
 * switch of the commands in comments too, with a dialog for what a command may cost and who stands for unknown people (`CommandSwitch.tsx`, `CommandLimitsDialog.tsx`).
 *
 * CTL-5: while `cloud.repository_rights` is on, a card says which repositories a person sees (`repository-rights/RepositoryRightsPanel.tsx`). The lists of this page name all of them.
 *
 * WIS-1: while `cloud.platform_code_index` is on, a card shows of which commit the platform has an index of each repository (`code-index/CodeIndexPanel.tsx`).
 *
 * A colleague who was handed this step (`org.handedStep`, docs/cloud/setup.md) sees what is connected and connects a host;
 * the repositories, removing a connection and the rules below stay with the organisation's people.
 *
 * PLT-05's install callback lands here: `?installed=1` shows a banner with "Create a workspace", `?error=<code>` the
 * words of `cloud.github.installError.<code>` (never an unknown value as it came) with Try again; the query is then
 * taken out of the address, so a reload does not say it again. This page replaces WEB-04's install return page.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BookOpen, Cable, GitBranch, Globe, KeyRound, LockKeyhole, Plus, RefreshCw, Unplug, Webhook, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../server-clock'
import { SettingsLoading } from '../components/SettingsLoading'
import { GIT_CONNECTION_REPOSITORIES_MAX, type CommitIdentity, type GitInstallation, type RepositoriesBy, type Repository } from '@nexgile/platform-client'
import { canCreateWorkspace, newWorkspacePath } from '../../cloud/agents/agents-model'
import { InstallButton } from '../../cloud/agents/InstallButton'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { flagsStore, useFlag, useSetFlag } from '../../shell/flags'
import { hostNameKey } from '../../shell/git-host-name'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { hasRoute } from '../../account/AccountLayout'
import { ConfirmByTyping } from '../components/ConfirmByTyping'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { CodeIndexPanel } from '../code-index/CodeIndexPanel'
import { CommitNamesPanel } from '../CommitNamesPanel'
import { LastCommitsPanel } from '../LastCommitsPanel'
import { OwnApprovalsPanel } from '../OwnApprovalsPanel'
import { PersonAccessPanel } from '../PersonAccessPanel'
import { SignedCommitsPanel } from '../signing/SignedCommitsPanel'
import { RepositoryTemplatesPanel } from '../RepositoryTemplatesPanel'
import { RepositoryRightsPanel } from '../repository-rights/RepositoryRightsPanel'
import { commandsOf, useCommandRepositories, type CommandRepositories } from '../command-repositories'
import { CommandLimitsDialog } from '../CommandLimitsDialog'
import { CommandSwitch } from '../CommandSwitch'
import { choiceOf, useReviewRepositories, type ReviewRepositories } from '../review-repositories'
import { ReviewSwitch } from '../ReviewSwitch'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty } from '../components/SettingsList'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { useCountdown } from '../components/use-countdown'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useWayBack } from '../components/WayBack'
import { wayBackWords } from '../../shell/way-back'
import { wholeList } from '../../shell/whole-list'
import { formatDollars, formatNumber } from '../../format'
import { guidePath } from '../../guides/guides'
import { formatDate } from '../format'
import { settingsPath } from '../registry'
import type { SettingsProblem } from '../settings-errors'
import { METHOD_KEYS } from './azure-devops-model'
import { AzureDevOpsDialog } from './AzureDevOpsDialog'
import { BitbucketDialog } from './BitbucketDialog'
import { ConnectionCredential } from './ConnectionCredential'
import { ConnectionFunctions } from './ConnectionFunctions'
import { connectionName, firstReading, gitControls, gitProblem, installationTypeKey, installReturnOf, pushesByScope, removedLinkKey, safeExternalUrl, selectionKey, suspendedFixUrl, withoutInstallReturn } from './git-model'
import { GitLabDialog } from './GitLabDialog'
import { AddRepositoriesDialog, GitServerDialog } from './GitServerDialog'
import type { HostConnected } from './HostConnectionDialog'
import { HostHooksDialog, hooksHostOf, hooksWords, type HooksHost } from './HostHooksDialog'
import { RelayedConnection } from './RelayedConnection'
import { RelayGitDialog } from './RelayGitDialog'

/** After "Refresh list" is queued, and again and again after a new connection, the list is read this much later (PLT-05's sync job runs in the background). */
export const SYNC_REREAD_MS = 3_000
/** After "Refresh list": soon, and once more for a host that takes longer, or refuses and is asked why. */
const SYNC_REREADS_MS = [SYNC_REREAD_MS, 12_000]
/** The server is asked once a person stops typing for this long. */
const SEARCH_PAUSE_MS = 250
/** How often the connections are read again while one goes through a relay, which can stop and come back at any time. */
const REREAD_MS = 30_000

/** The hosts that are connected in a dialog of this page, each while its switch is on: the words of what it says of them. */
const HOSTS = {
  gitlab: { Dialog: GitLabDialog, words: { connect: 'web.settings.git.gitlab.connect', connected: 'web.settings.git.bitbucket.connected', replaced: 'web.settings.git.bitbucket.replaced', limitReached: 'web.settings.git.gitlab.limitReached', cannotPush: 'web.settings.git.gitlab.cannotPush' } },
  azure_devops: { Dialog: AzureDevOpsDialog, words: { connect: 'web.settings.git.azure.connect', connected: 'web.settings.git.azure.connected', replaced: 'web.settings.git.azure.replaced', limitReached: 'web.settings.git.azure.limitReached', cannotPush: 'web.settings.git.azure.cannotPush' } },
  bitbucket: { Dialog: BitbucketDialog, words: { connect: 'web.settings.git.bitbucket.connect', connected: 'web.settings.git.bitbucket.connected', replaced: 'web.settings.git.bitbucket.replaced', limitReached: 'web.settings.git.bitbucket.limitReached', cannotPush: 'web.settings.git.bitbucket.cannotPush' } },
  generic: { Dialog: GitServerDialog, words: { connect: 'web.settings.git.server.connect', connected: 'web.settings.git.bitbucket.connected', replaced: 'web.settings.git.bitbucket.replaced', limitReached: 'web.settings.git.gitlab.limitReached', cannotPush: 'web.settings.git.server.cannotPush' } },
  relay: { Dialog: RelayGitDialog, words: { connect: 'web.settings.git.relay.connect', connected: 'web.settings.git.relay.connected', replaced: 'web.settings.git.relay.replaced', limitReached: 'web.settings.git.relay.limitReached', cannotPush: 'web.settings.git.relay.cannotPush' } },
} as const
type DialogHost = keyof typeof HOSTS
const DIALOG_HOSTS = Object.keys(HOSTS) as DialogHost[]
/** The hosts whose pull requests are reviewed by themselves (PRQ-1): the platform's `REVIEW_PROVIDERS`. */
const REVIEWED: ReadonlySet<GitInstallation['provider']> = new Set(['github', 'gitlab', 'azure_devops', 'bitbucket'])
/** Bitbucket Cloud keeps the commits of a fork in the fork, so nothing of them can be read. */
const hasForks = (inst: GitInstallation): boolean => inst.provider !== 'bitbucket' || inst.connection?.host !== 'bitbucket.org'
/** The host whose dialog a connection was made in; null for GitHub, whose App is installed there. */
const dialogHostOf = ({ provider, connection }: GitInstallation): DialogHost | null => (connection?.relay ? 'relay' : provider === 'github' ? null : provider)

interface Removed {
  account: string
  /** Its relay's file still names it (RPO-9). */
  relayed: boolean
  linkKey: string
  url: string | null
  repositories: number
}

export default function GitPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { canManage } = gitControls(org)
  const handed = org.handedStep !== undefined
  const usesAi = useFlag('cloud.ai', org.orgId)
  const hasPullRequests = useSetFlag('cloud.pull_request_page', org.orgId)
  const reviewOn = useSetFlag('cloud.auto_review', org.orgId) && !handed
  const reviews = useReviewRepositories(org.orgId, reviewOn)
  // a command starts a thread from outside: the platform reads none unless both switches are on (DOR-9)
  const startsOutside = useSetFlag('cloud.start_outside', org.orgId)
  const commandsOn = useSetFlag('cloud.comment_commands', org.orgId) && startsOutside && !handed && hasRoute('commentCommands.repositories.list')
  const commands = useCommandRepositories(org.orgId, commandsOn)
  const wayBack = useWayBack(org.slug)
  const [returned] = useState(() => installReturnOf(window.location.search))
  const [installations, setInstallations] = useState<GitInstallation[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const [removing, setRemoving] = useState<GitInstallation | null>(null)
  const [removed, setRemoved] = useState<Removed | null>(null)
  // behind rollout flags (RPO-9, PRQ-6): offered only once the platform answered that they are on
  useFlag('cloud.git_relay', org.orgId)
  useFlag('cloud.person_commits', org.orgId)
  const names = flagsStore.isSetOn(org.orgId, 'cloud.person_commits')
  const signs = useSetFlag('cloud.signed_commits', org.orgId)
  const hasCodeIndex = useSetFlag('cloud.platform_code_index', org.orgId)
  const [identity, setIdentity] = useState<CommitIdentity>('bot')
  const [hasKeys, setHasKeys] = useState(false)
  const byRights = useSetFlag('cloud.repository_rights', org.orgId)
  const [rule, setRule] = useState<RepositoriesBy>('list')
  const on: Record<DialogHost, boolean> = { gitlab: true, generic: true, azure_devops: useFlag('cloud.azure_devops', org.orgId), bitbucket: useFlag('cloud.bitbucket', org.orgId), relay: flagsStore.isSetOn(org.orgId, 'cloud.git_relay') }
  // a relay is chosen from the organisation's own, which stay with its people
  const offered = DIALOG_HOSTS.filter(host => on[host] && !(handed && host === 'relay'))
  const [connecting, setConnecting] = useState<{ host: DialogHost; replacing?: GitInstallation } | null>(null)
  const [saved, setSaved] = useState<(HostConnected & { host: DialogHost; replaced: boolean }) | null>(null)
  const [hooksOf, setHooksOf] = useState<{ host: HooksHost; installation: GitInstallation } | null>(null)
  // with the first connection the page of the start goes, and with it the button that opened the window: the same one in the heading gets the focus
  const goesOnAt = useRef<DialogHost | null>(null)
  useEffect(() => {
    if (connecting || goesOnAt.current === null) return
    document.querySelector<HTMLElement>(`[data-host-connect="${goesOnAt.current}"]`)?.focus()
    goesOnAt.current = null
  }, [connecting])

  // Said once: a reload of the page does not repeat the banner or the error
  useEffect(() => {
    const clean = withoutInstallReturn(window.location.href)
    if (clean) window.history.replaceState(window.history.state, '', clean)
  }, [])

  useEffect(() => {
    let live = true
    setLoadProblem(null)
    platform.call('git.installations.list', { params: { orgId: org.orgId } }).then(
      (answer) => { if (live) setInstallations(answer.items) },
      (error: unknown) => { if (live) setLoadProblem(gitProblem(error)) },
    )
    return () => {
      live = false
    }
  }, [org.orgId, round])

  // How a relay does changes while nobody does anything here, and so does an empty page: somebody else connects the code (QAL-1).
  // A read that a change on this page overtook is dropped
  const isWaiting = installations?.length === 0 || (installations?.some(i => i.connection?.relay) ?? false)
  const latest = useRef(installations)
  latest.current = installations
  usePeriodicRefresh(() => {
    const before = latest.current
    if (!isWaiting || connecting || removing || hooksOf) return
    platform.call('git.installations.list', { params: { orgId: org.orgId } }).then(
      answer => setInstallations(items => (items === before ? answer.items : items)),
      // the next one may come through; what is shown stays
      () => {},
    )
  }, REREAD_MS)

  /** The cards again, without a word when it fails: what is shown stays. */
  const refreshCards = useCallback(() => {
    platform.call('git.installations.list', { params: { orgId: org.orgId } }).then(answer => setInstallations(answer.items), () => {})
  }, [org.orgId])

  // The account the address names is said only when it is on this page: anybody can write an address
  const installedOn = returned.kind === 'installed' ? (installations?.find(i => i.provider === 'github' && i.accountLogin === returned.account)?.accountLogin ?? null) : null
  const Connect = HOSTS[connecting?.host ?? 'azure_devops'].Dialog
  const offerPersonal = org.personal && !installations?.some(i => i.provider === 'github' && i.accountType === 'user')
  const teamName = org.personal ? undefined : org.name
  // nothing is connected: first who looks after the code. Whoever does not would stand at the door of GitHub (QAL-1)
  const isStart = canManage && !handed && !org.personal && installations?.length === 0 && returned.kind !== 'error'
  const otherHosts = offered.map(host => <SecondaryButton key={host} className="min-h-9 max-sm:w-full" onClick={() => setConnecting({ host })} data-host-connect={host}>{t(HOSTS[host].words.connect)}</SecondaryButton>)
  const gitHub = returned.kind !== 'error' && <InstallButton orgId={org.orgId} personal={offerPersonal} teamName={teamName} client={platform} className="min-h-9 max-sm:w-full" label={installations?.some(i => i.provider === 'github') ? t('web.settings.git.installAnother') : t('cloud.github.connect')} />

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3 max-sm:[&>div]:w-full">
        <SettingsPageHeading title={t(handed ? 'web.home.setup.git.name' : 'web.settings.git.title')}>{t(handed ? 'web.setupStep.git.description' : 'web.settings.git.description')}</SettingsPageHeading>
        {canManage && installations !== null && !isStart && (offered.length > 0 || returned.kind !== 'error') && <div className="flex flex-wrap gap-2 max-sm:[&>div]:w-full">{otherHosts}{gitHub}</div>}
      </div>

      {returned.kind === 'installed' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent-tint p-5" role="status" data-git-installed="">
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1 text-label-sm">
            <p className="font-semibold" {...(installedOn ? { 'data-git-installed-on': installedOn } : {})}>{installedOn ? t('cloud.github.installed.titleOn', { account: installedOn }) : t('cloud.github.installed.title')}</p>
            <p className="text-foreground/70">{t(wayBack ? wayBackWords(wayBack).installed : 'cloud.github.installed.description')}</p>
          </div>
          {wayBack && <PrimaryButton className="ms-auto min-h-9 max-sm:w-full" onClick={() => navigateShell(wayBack)}>{t(wayBackWords(wayBack).back)}</PrimaryButton>}
          {!wayBack && !handed && canCreateWorkspace(org) && (
            <PrimaryButton className="ms-auto min-h-9 max-sm:w-full" onClick={() => navigateShell(newWorkspacePath(org.slug))}>{t('cloud.github.createWorkspace')}</PrimaryButton>
          )}
        </div>
      )}
      {returned.kind === 'waiting' && <Notice tone="info">{t(returned.key)}</Notice>}

      {returned.kind === 'error' && (
        <div className="flex flex-col items-start gap-3" data-git-install-error="">
          <Notice>
            {t(returned.key)}
            {returned.account && <> <span className="font-mono" {...nameProps(returned.account)} /></>}
          </Notice>
          {canManage && <InstallButton orgId={org.orgId} personal={offerPersonal} teamName={teamName} client={platform} label={t('cloud.common.tryAgain')} />}
        </div>
      )}

      {saved && (
        <Notice tone="info">
          <span data-host-saved={saved.installation.accountLogin}>
            {t(HOSTS[saved.host].words[saved.replaced ? 'replaced' : 'connected'], { account: saved.installation.accountLogin, count: saved.repositories, number: formatNumber(saved.repositories) })}
            {saved.lost !== undefined && <> {t('web.settings.git.lost', { count: saved.lost, number: formatNumber(saved.lost) })}</>}
            {saved.warnings.includes('project_limit_reached') && <> {t(HOSTS[saved.host].words.limitReached, { number: formatNumber(saved.repositories) })}</>}
            {saved.warnings.includes('cannot_push') && <> {t(HOSTS[saved.host].words.cannotPush)}</>}
          </span>
        </Notice>
      )}

      {removed && (
        <Notice tone="info">
          <span data-git-removed="">
            {t('web.settings.git.removed', { account: removed.account, count: removed.repositories })}
            {removed.relayed && <> {t('web.settings.git.relay.stillInFile')}</>}
          </span>
          {removed.url && (
            <>
              {' '}
              <a href={removed.url} target="_blank" rel="noopener noreferrer" className="font-medium underline" data-uninstall-url={removed.url}>
                {t(removed.linkKey)}
              </a>
            </>
          )}
        </Notice>
      )}

      {loadProblem && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={loadProblem} inline />
          <SecondaryButton onClick={() => setRound(r => r + 1)}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {!loadProblem && installations === null && <SettingsLoading />}
      {installations && installations.length === 0 && (
        <SettingsCard id="settings-git-connections" icon={GitBranch} title={t('web.settings.git.connections')}>
          <div data-git-empty="">
            {isStart ? (
              <div className="flex min-w-0 flex-col gap-4">
                <p className="text-label-sm text-secondary">{t('cloud.github.installations.none')}</p>
                <ul className="grid min-w-0 gap-4 @2xl:grid-cols-2">
                  <li className="flex min-w-0 flex-col items-start gap-3 rounded-lg border border-border p-4" data-git-ask-colleague="">
                    <h3 className="text-label font-semibold">{t('web.settings.git.start.colleague')}</h3>
                    <p className="text-label-sm text-secondary">{t('web.settings.git.start.colleagueText')}</p>
                    <ShellLink href={settingsPath(org.slug, 'setup', '#git')} className={`${PRIMARY_BUTTON_CLASS} min-h-9 max-sm:w-full`}>{t('web.settings.git.askColleagueLink')}</ShellLink>
                  </li>
                  <li className="flex min-w-0 flex-col items-start gap-3 rounded-lg border border-border p-4" data-git-connect-myself="">
                    <h3 className="text-label font-semibold">{t('web.settings.git.start.myself')}</h3>
                    <p className="text-label-sm text-secondary">{t('web.settings.git.start.myselfText')}</p>
                    <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>div]:w-full">{gitHub}{otherHosts}</div>
                  </li>
                </ul>
              </div>
            ) : (
              <ListEmpty icon={BookOpen} title={t('cloud.github.installations.none')}>{canManage ? t('web.settings.git.connectHelp') : t('web.settings.git.askAdmin')}</ListEmpty>
            )}
          </div>
        </SettingsCard>
      )}
      {handed && installations && installations.length > 0 && <ConnectedHosts installations={installations} />}
      {!handed && installations?.map((inst) => {
        const its = dialogHostOf(inst)
        const host = its && on[its] ? its : null
        const hooks = host && hooksHostOf(inst)
        return (
          <InstallationSection
            key={`${inst.id}:${inst.connection?.validatedAt ?? ''}`}
            inst={inst}
            name={connectionName(inst, installations, t)}
            canManage={canManage}
            relaysOn={on.relay}
            reviews={reviewOn && REVIEWED.has(inst.provider) ? reviews : null}
            commands={commandsOn && REVIEWED.has(inst.provider) ? commands : null}
            onRemove={() => setRemoving(inst)}
            onRefreshed={refreshCards}
            onReplace={host ? () => setConnecting({ host, replacing: inst }) : undefined}
            onHooks={hooks ? () => setHooksOf({ host: hooks, installation: inst }) : undefined}
          />
        )
      })}

      {/* WIS-1: of which commit the platform has an index of each repository; read again when a connection came or went */}
      {!handed && hasCodeIndex && installations && installations.length > 0 && hasRoute('codeIndex.list') && <CodeIndexPanel key={`index:${installations.length}`} />}

      {/* SCP-9: what new repositories start from; read again when a connection was removed */}
      {!handed && installations && installations.length > 0 && hasRoute('specs.repositoryTemplates.list') && <RepositoryTemplatesPanel key={installations.length} />}

      {/* PRQ-6: whose name stands on what agents commit */}
      {!handed && names && hasRoute('git.settings.get') && <CommitNamesPanel canEdit={canManage} connections={installations?.length ?? 0} accountsStay={byRights && rule === 'person'} onIdentity={setIdentity} />}

      {/* Two cards beside each other where there is room; one alone, such as in a personal space, has all of it */}
      {!handed && (signs || byRights) && (
        <div className="grid min-w-0 gap-6 empty:hidden xl:grid-cols-2 [&>:only-child]:col-span-full [&>div>section]:h-full" data-git-pair="">
          {/* PRQ-7: the key that signs what agents commit */}
          {signs && hasRoute('git.signing.get') && <SignedCommitsPanel canEdit={canManage} connections={installations?.length ?? 0} onKeys={setHasKeys} />}

          {/* CTL-5: the repositories of the list for everybody, or what each person may read at the Git host */}
          {byRights && hasRoute('git.settings.get') && <RepositoryRightsPanel canEdit={canManage} connections={installations?.length ?? 0} identity={names ? identity : 'bot'} onRule={setRule} />}
        </div>
      )}

      {/* ... and the commits, with their names and signatures */}
      {!handed && canManage && ((names && identity !== 'bot') || (signs && hasKeys)) && hasRoute('git.commits.list') && <LastCommitsPanel />}

      {/* PRQ-5: approvals of one's own work */}
      {!handed && hasPullRequests && hasRoute('git.settings.get') && <OwnApprovalsPanel canEdit={canManage} />}

      {/* BRN-4: whose access the agent reads with */}
      {!handed && usesAi && hasRoute('git.settings.get') && <PersonAccessPanel canEdit={canManage} isIncluded={byRights && rule === 'person'} />}

      {connecting && (
        <Connect
          replacing={connecting.replacing}
          connected={installations?.filter(i => dialogHostOf(i) === connecting.host)}
          onClose={() => setConnecting(null)}
          onSaved={(result) => {
            const { installation } = result
            setInstallations(items => (items?.some(i => i.id === installation.id) ? items.map(i => (i.id === installation.id ? installation : i)) : [...(items ?? []), installation]))
            setSaved({ ...result, host: connecting.host, replaced: connecting.replacing !== undefined })
            if (isStart) goesOnAt.current = connecting.host
            setRemoved(null)
            setConnecting(null)
          }}
        />
      )}

      {hooksOf && (
        <HostHooksDialog
          {...hooksOf}
          hasReview={reviewOn}
          hasCommands={commandsOn}
          onClose={() => setHooksOf(null)}
          onMade={() => setInstallations(items => items?.map(i => (i.id === hooksOf.installation.id && i.connection ? { ...i, connection: { ...i.connection, webhook: true } } : i)) ?? null)}
        />
      )}

      {removing && (
        <ConfirmByTyping
          name="remove-installation"
          title={t('web.settings.git.removeTitle', { account: connectionName(removing, installations ?? [], t) })}
          description={
            <>
              <p>{t('web.settings.git.removeDescription')}</p>
              {removing.provider === 'github' && <p className="text-foreground/70">{t('web.settings.git.removeKeepsApp')}</p>}
              {names && removing.connection && !removing.connection.relay && removing.provider !== 'generic' && <p>{t('web.settings.git.removeUnlinks', { host: removing.connection.baseUrl.replace(/^https?:\/\//, '') })}</p>}
            </>
          }
          expected={removing.accountLogin}
          typeLabel={t('web.settings.git.removeType')}
          confirmLabel={t('web.settings.git.remove')}
          busyLabel={t('web.settings.git.removing')}
          describe={gitProblem}
          onClose={() => setRemoving(null)}
          onConfirm={async (typed) => {
            const inst = removing
            const answer = await platform.call('git.installations.detach', { params: { orgId: org.orgId, id: inst.id }, body: { confirm: typed } })
            setInstallations(items => items?.filter(i => i.id !== inst.id) ?? null)
            setSaved(null)
            setRemoved({ account: connectionName(inst, installations ?? [], t), relayed: inst.connection?.relay !== undefined, linkKey: removedLinkKey(inst), url: inst.connection?.relay ? null : safeExternalUrl(answer.uninstallUrl), repositories: answer.repositoriesRemoved })
            setRemoving(null)
          }}
        />
      )}
    </SettingsColumn>
  )
}

/** What is connected, for the colleague who was handed the step: what it is and since when, and nothing to change. */
function ConnectedHosts({ installations }: { installations: readonly GitInstallation[] }) {
  const { t, i18n } = useTranslation()
  return (
    <SettingsCard id="settings-git-connected" icon={GitBranch} title={t('web.settings.git.connections')} footer={<p className="text-label-sm text-secondary">{t('web.setupStep.git.done')}</p>}>
      <ul className="flex flex-col divide-y divide-border">
        {installations.map((inst) => {
          const created = formatDate(inst.createdAt, i18n.language || 'en')
          return (
            <li key={inst.id} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0" data-connected-host={inst.accountLogin}>
              <span className="break-all text-label font-semibold" {...nameProps(inst.accountLogin)} />
              <span className="text-label-sm text-secondary">
                {t(installationTypeKey(inst))}
                {inst.connection && <> · <span className="[overflow-wrap:anywhere]">{inst.connection.host}</span></>}
                {created && <> · {t('web.settings.git.connectedOn', { date: created })}</>}
              </span>
            </li>
          )
        })}
      </ul>
    </SettingsCard>
  )
}

/** One installation: what it is, its repositories, and (owners and admins) Refresh list and Remove. */
function InstallationSection({ inst, name, canManage, relaysOn, reviews, commands, onRemove, onRefreshed, onReplace, onHooks }: {
  inst: GitInstallation
  /** What its buttons call it: with its host, where another connection has the same name. */
  name: string
  canManage: boolean
  relaysOn: boolean
  /** The automatic review of its repositories; null where there is none. */
  reviews: ReviewRepositories | null
  /** Commands in the comments of its pull requests; null where there are none. */
  commands: CommandRepositories | null
  onRemove(): void
  /** "Refresh list" may have changed what the card says: the right to push, or that the host refuses the sign-in. */
  onRefreshed(): void
  /** Replaces what the connection signs in with; none where this page cannot. */
  onReplace?(): void
  /** The address and the secret for the host's webhooks or service hooks (RPO-3.3, RPO-4); none where this page cannot make them. */
  onHooks?(): void
}) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const titleId = `installation-${inst.id}`
  const [repositories, list] = usePagedList<Repository>(`repositories:${org.orgId}:${inst.id}`, cursor =>
    platform.call('repositories.list', { params: { orgId: org.orgId }, query: { ...wholeList(org.orgId), installationId: inst.id, limit: 50, ...(cursor ? { cursor } : {}) } }),
  )
  // Not all of them are loaded: a search asks the server, which has up to 2,000 of one connection
  const [wanted, setWanted] = useState('')
  const [found, foundList] = usePagedList<Repository>(`repositories:${org.orgId}:${inst.id}:${wanted}`, async cursor =>
    wanted === '' ? { items: [], nextCursor: null } : platform.call('repositories.list', { params: { orgId: org.orgId }, query: { ...wholeList(org.orgId), installationId: inst.id, query: wanted, limit: 50, ...(cursor ? { cursor } : {}) } }),
  )
  const [shown, shownList] = wanted === '' ? [repositories, list] : [found, foundList]
  const typing = useRef<ReturnType<typeof setTimeout> | null>(null)
  const search = (text: string) => {
    if (typing.current) clearTimeout(typing.current)
    const next = text.trim().slice(0, 100)
    if (next === '' || !repositories.hasMore) setWanted('')
    else typing.current = setTimeout(() => setWanted(next), SEARCH_PAUSE_MS)
  }
  const [syncing, setSyncing] = useState(false)
  const [syncNotice, setSyncNotice] = useState(false)
  const [adding, setAdding] = useState(false)
  const [taking, setTaking] = useState<Repository | null>(null)
  const [limiting, setLimiting] = useState<Repository | null>(null)
  const [changed, setChanged] = useState<{ key: string; count: number; name?: string; readOnly?: boolean } | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const wait = useCountdown()
  const rereads = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => {
    rereads.current.forEach(clearTimeout)
    if (typing.current) clearTimeout(typing.current)
  }, [])
  const [now, setNow] = useState(serverNow)
  const reading = !inst.suspended && repositories.status === 'ready' && firstReading(inst, repositories.items.length, now)
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => {
      setNow(serverNow())
      void list.refresh()
    }, SYNC_REREAD_MS)
    return () => clearInterval(timer)
  }, [reading, list])

  async function sync() {
    if (syncing || wait.left > 0) return
    setSyncing(true)
    setProblem(null)
    setSyncNotice(false)
    try {
      await platform.call('repositories.sync', { params: { orgId: org.orgId }, body: { installationId: inst.id } })
      setSyncNotice(true)
      rereads.current.forEach(clearTimeout)
      rereads.current = SYNC_REREADS_MS.map((ms, i) => setTimeout(() => {
        // the notice goes with the last one: what the host answered is in the list by then, or its problem on the card
        void shownList.refresh().finally(() => {
          if (i === SYNC_REREADS_MS.length - 1) setSyncNotice(false)
        })
        onRefreshed()
      }, ms))
    } catch (error) {
      const found = gitProblem(error)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
      else setProblem(found)
    } finally {
      setSyncing(false)
    }
  }

  const hooksHost = hooksHostOf(inst)
  const hooks = hooksHost && hooksWords(hooksHost)
  const fixUrl = inst.suspended ? suspendedFixUrl(inst, repositories.items[0]?.htmlUrl) : null
  const selection = selectionKey(inst.repositorySelection)
  const created = formatDate(inst.createdAt, locale)
  // the cards of these hosts say it themselves, with what to do
  const host = dialogHostOf(inst)
  const relay = inst.connection?.relay
  // such a server cannot say which repositories it has: a person adds and takes away each one
  const isListed = host === 'generic' && canManage

  const columns: Column<Repository>[] = [
    {
      key: 'name',
      header: t('web.settings.git.columnRepository'),
      cell: r => (
        <div className="flex min-w-0 flex-col">
          <span className="break-all font-mono font-medium" data-repository={r.fullName} {...nameProps(r.fullName, 120)} />
          {r.archived && <span className="text-foreground/65">{t(host === 'azure_devops' ? 'web.settings.git.turnedOff' : 'web.settings.git.archived')}</span>}
          {/* RPO-9: the relay's file says it of each repository, and another Git server answers it for each */}
          {(relay || host === 'generic') && !r.canPush && !r.archived && <span className="text-foreground/65" data-repository-read-only="">{t('web.settings.git.relay.readOnly')}</span>}
        </div>
      ),
    },
    {
      key: 'branch',
      header: t('web.settings.git.columnDefaultBranch'),
      wideOnly: true,
      className: 'break-all',
      cell: r => r.defaultBranch && (
        <span className="inline-flex items-center gap-1 rounded-md bg-sunken px-2 py-1 font-mono text-caption text-secondary">
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
          {r.defaultBranch}
        </span>
      ),
    },
    {
      key: 'visibility',
      header: t('web.settings.git.columnVisibility'),
      cell: r => (
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-caption font-medium ${r.private ? 'bg-fill-selected text-secondary' : 'bg-accent-tint text-accent'}`}>
          {r.private ? <LockKeyhole aria-hidden="true" className="size-3.5" /> : <Globe aria-hidden="true" className="size-3.5" />}
          {r.private ? t('web.settings.git.private') : t('web.settings.git.public')}
        </span>
      ),
    },
    ...(reviews
      ? [{
          key: 'review',
          header: t('web.settings.git.review.column'),
          cell: (r: Repository) => <ReviewSwitch repository={r} hasForks={hasForks(inst)} choice={reviews.choices && choiceOf(reviews.choices, r.id)} canEdit={canManage} isBusy={reviews.busy.has(r.id)} onChange={next => void reviews.change(r.id, next)} />,
        }]
      : []),
    ...(commands
      ? [{
          key: 'commands',
          header: t('web.settings.git.commands.column'),
          cell: (r: Repository) => <CommandSwitch repository={r} setting={commands.settings && commandsOf(commands.settings, r.id)} canEdit={canManage} isBusy={commands.busy.has(r.id)} onTurn={isOn => void commands.turn(r.id, isOn)} onOpen={() => setLimiting(r)} />,
        }]
      : []),
    { key: 'pushed', header: t('web.settings.git.columnPushed'), wideOnly: true, cell: r => (r.pushedAt ? formatDate(r.pushedAt, locale) ?? '' : '') },
    ...(isListed
      ? [{
          key: 'remove',
          header: <span className="sr-only">{t('web.settings.git.server.removeRepository')}</span>,
          cell: (r: Repository) => (
            <SecondaryButton className="gap-2" onClick={() => setTaking(r)} aria-label={t('web.settings.git.server.removeRepositoryOf', { name: r.fullName })} data-remove-repository={r.fullName}>
              <X aria-hidden="true" className="size-4" />
              <span className="max-md:sr-only">{t('web.settings.git.server.removeRepository')}</span>
            </SecondaryButton>
          ),
        }]
      : []),
  ]

  return (
    <div data-installation={inst.accountLogin}>
      <SettingsCard
        id={titleId}
        title={<span className="break-all" {...nameProps(inst.accountLogin)} />}
        icon={GitBranch}
        subtitle={
          <p>
            {t(installationTypeKey(inst))}
            {inst.connection && <> · <span className="[overflow-wrap:anywhere]">{inst.connection.host}</span></>}
            {selection && <> · {t(selection)}</>}
            {created && <> · {t('web.settings.git.connectedOn', { date: created })}</>}
          </p>
        }
        toolbar={canManage && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton
              className="gap-2"
              disabled={syncing || wait.left > 0}
              aria-disabled={syncing || wait.left > 0}
              aria-label={syncing ? undefined : t('web.settings.git.syncOf', { account: name })}
              onClick={() => void sync()}
            >
              <RefreshCw aria-hidden="true" className={`size-4 ${syncing ? 'motion-safe:animate-spin' : ''}`} />
              {syncing ? t('web.settings.git.syncing') : t('web.settings.git.sync')}
            </SecondaryButton>
            {isListed && inst.connection?.credentialState === 'valid' && (
              <SecondaryButton className="gap-2" onClick={() => setAdding(true)} aria-label={t('web.settings.git.server.addTitle', { name })} data-add-repositories="">
                <Plus aria-hidden="true" className="size-4" />
                {t('web.settings.git.server.add')}
              </SecondaryButton>
            )}
            {onReplace && (
              <SecondaryButton className="gap-2" onClick={onReplace} aria-label={t(relay ? 'web.settings.git.relay.changeOf' : 'web.settings.connections.replaceCredentialOf', { name })} data-replace-sign-in="">
                {relay ? <Cable aria-hidden="true" className="size-4" /> : <KeyRound aria-hidden="true" className="size-4" />}
                {t(relay ? 'web.settings.git.relay.change' : 'web.settings.connections.replaceCredential')}
              </SecondaryButton>
            )}
            {onHooks && hooks && (
              <SecondaryButton className="gap-2" onClick={onHooks} aria-label={t(hooks.title, { name })} data-hooks="">
                <Webhook aria-hidden="true" className="size-4" />
                {t(hooks.open)}
              </SecondaryButton>
            )}
            <SecondaryButton className="gap-2 !text-destructive hover:!bg-destructive-tint" onClick={onRemove} aria-label={t('web.settings.git.removeOf', { account: name })}>
              <Unplug aria-hidden="true" className="size-4" />
              {t('web.settings.git.remove')}
            </SecondaryButton>
          </div>
        )}
      >
        <div className="flex min-w-0 flex-col gap-3">
          {inst.suspended && (
            <p className="text-label-sm text-destructive" data-installation-suspended="">
              {t('cloud.github.suspended')}
              {'. '}
              {fixUrl
                ? <a href={fixUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline">{t('web.settings.git.suspendedFix')}</a>
                : t('web.settings.git.suspendedFixText')}
            </p>
          )}
          {wait.left > 0 && <p role="status" className="text-label-sm text-foreground/70" data-sync-wait="">{t('web.settings.git.syncWait', { count: Math.ceil(wait.left / 60) })}</p>}
          {syncNotice && wait.left === 0 && <p role="status" className="text-label-sm text-foreground/70">{t('web.settings.git.syncQueued', { host: t(hostNameKey(inst.provider)) })}</p>}
          <ProblemNotice problem={problem} />
          {reviews && !inst.suspended && (
            <div className="flex flex-col items-start gap-2 text-label-sm text-secondary" data-review-help="">
              <p>{t(canManage ? 'web.settings.git.review.help' : 'web.settings.git.review.helpReader', { host: t(hostNameKey(inst.provider)) })} <ShellLink href={settingsPath(org.slug, 'automatic-review')} className="font-medium text-accent underline underline-offset-2" data-review-page="">{t(canManage ? 'web.settings.git.review.page' : 'web.settings.git.review.pageReader')}</ShellLink></p>
              {reviews.problem && <ProblemNotice problem={reviews.problem} inline />}
              {reviews.problem && !reviews.choices && <SecondaryButton onClick={reviews.retry}>{t('cloud.common.retry')}</SecondaryButton>}
            </div>
          )}
          {commands && !inst.suspended && (
            <div className="flex flex-col items-start gap-2 text-label-sm text-secondary" data-commands-help="">
              <p>
                {t(canManage ? 'web.settings.git.commands.help' : 'web.settings.git.commands.helpReader', { host: t(hostNameKey(inst.provider)) })}
                {canManage && commands.settings && <> {t('web.settings.git.commands.helpCost', { amount: formatDollars(commands.bounds.usualBudgetUsd, { locale, short: true }) })}</>}
                {' '}
                <a href={guidePath('comment-commands')} target="_blank" rel="noreferrer noopener" className="font-medium text-accent underline underline-offset-4" data-commands-guide="">{t('web.settings.git.commands.guide')}</a>
              </p>
              {commands.problem && <ProblemNotice problem={commands.problem} inline />}
              {commands.problem && !commands.settings && <SecondaryButton onClick={commands.retry}>{t('cloud.common.retry')}</SecondaryButton>}
            </div>
          )}
          {inst.connection && relay && <RelayedConnection connection={{ ...inst.connection, relay }} isOn={relaysOn} now={serverNow()} />}
          {inst.connection && host && host !== 'relay' && (
            <ConnectionCredential connection={inst.connection} kind={t(host === 'azure_devops' ? METHOD_KEYS[inst.connection.signIn].label : 'web.settings.git.bitbucket.token')} now={serverNow()} scoped={host === 'azure_devops' && pushesByScope(inst.connection)} />
          )}
          {inst.connection && inst.provider !== 'github' && <ConnectionFunctions provider={inst.provider} connection={inst.connection} hasReview={reviews !== null} hasCommands={commands !== null} />}
          {inst.connection?.limitReached && <p className="text-label-sm text-foreground/70" data-connection-full="">{t('web.settings.git.full', { number: formatNumber(GIT_CONNECTION_REPOSITORIES_MAX) })}</p>}
          {changed && <p role="status" className="text-label-sm text-foreground/70" data-repositories-changed="">{t(changed.key, { count: changed.count, number: formatNumber(changed.count), name: changed.name })}{changed.readOnly && <> {t('web.settings.git.server.cannotPush')}</>}</p>}
          <SettingsTable
            className="[&_thead]:bg-sunken [&_td]:py-3 [&_tbody_tr:hover]:bg-fill-hover"
            filter={{
              label: t('web.settings.git.search'),
              match: (repo, text) => repo.fullName.toLowerCase().includes(text.toLowerCase()),
              onSearch: search,
            }}
            name={`repositories-${inst.accountLogin}`}
            caption={t('web.settings.git.repositoriesCaption', { account: name })}
            columns={columns}
            snapshot={shown}
            rowKey={r => r.id}
            rowLabel={r => r.fullName}
            emptyText={reading ? (
              <ListEmpty icon={RefreshCw} title={t('web.settings.git.firstReading', { host: t(hostNameKey(inst.provider)) })}>
                {t('web.settings.git.firstReadingHint')}
              </ListEmpty>
            ) : (
              <ListEmpty icon={BookOpen} title={t('web.settings.git.noRepositories')}>
                {canManage && inst.provider === 'github' && !inst.suspended && t('web.settings.git.noRepositoriesHint')}
                {canManage && inst.provider === 'generic' && !relay && t('web.settings.git.server.noRepositoriesHint')}
              </ListEmpty>
            )}
            onLoadMore={() => void shownList.loadMore()}
            onRetry={() => void (shown.status === 'error' ? shownList.load() : shownList.loadMore())}
          />
        </div>
      </SettingsCard>

      {adding && (
        <AddRepositoriesDialog
          installation={inst}
          onClose={() => setAdding(false)}
          onSaved={({ repositories: count, warnings }) => {
            setAdding(false)
            setChanged({ key: count === 0 ? 'web.settings.git.server.addedNone' : 'web.settings.git.server.added', count, readOnly: warnings.includes('cannot_push') })
            void list.refresh()
          }}
        />
      )}
      {limiting && commands?.settings && (
        <CommandLimitsDialog
          orgId={org.orgId}
          repository={limiting}
          host={t(hostNameKey(inst.provider))}
          setting={commandsOf(commands.settings, limiting.id)}
          bounds={commands.bounds}
          readNow={() => commands.readNow(limiting.id)}
          onSaved={(saved) => {
            commands.put(limiting.id, saved)
            setLimiting(null)
          }}
          onClose={() => setLimiting(null)}
        />
      )}
      {taking && (
        <ConfirmDialog
          name="git-server-remove-repository"
          title={t('web.settings.git.server.removeRepositoryTitle', { name: taking.fullName })}
          description={<p>{t('web.settings.git.server.removeRepositoryHelp')}</p>}
          confirmLabel={t('web.settings.git.server.removeRepository')}
          busyLabel={t('web.settings.git.removing')}
          danger
          describe={gitProblem}
          onClose={() => setTaking(null)}
          onConfirm={async () => {
            await platform.call('git.connections.repositories.remove', { params: { orgId: org.orgId, installationId: inst.id, repositoryId: taking.id } })
            setTaking(null)
            setChanged({ key: 'web.settings.git.server.repositoryRemoved', count: 1, name: taking.fullName })
            void list.refresh()
          }}
        />
      )}
    </div>
  )
}
