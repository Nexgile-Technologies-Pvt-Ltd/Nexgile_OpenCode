/**
 * The Agents home, `/o/:orgSlug/agents` (WEB-04 step 2): the organisation's workspaces the person may see, grouped
 * "Yours", "Shared with you" and "Other workspaces in this organisation" (admins only), newest activity first, with
 * name, repositories, state, owner and last activity, and the actions of `agents-model.ts`. A table on wide screens,
 * cards under 768 px (the same rows). The list comes from `workspaces-store.ts` (its polling rules are there).
 *
 * Names other people chose (workspace, owner, repositories) are React text, cut by `nameProps`, never HTML.
 */
import { LoadingRows } from '../../shell/LoadingState'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BookOpen, ChartColumn, FolderGit2, GitPullRequest, Globe, Inbox, Laptop, MessagesSquare, Plus, ScanSearch, ShieldCheck, Siren } from 'lucide-react'
import { memberAllows, type MemberStanding, type Workspace } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag, useFlagOffByDefault, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { PAGE_DESCRIPTION, PAGE_TITLE } from '../../pages/page-headings'
import { ShellLink } from '../../shell/ShellLink'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { currentPath, navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { useTaken } from '../../shell/use-taken'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { keptPagesPath } from '../data/kept'
import { canCreateWorkspace, coworkPath, groupWorkspaces, newWorkspacePath, openWorkspacePath, takeGoneNotice, workspaceActions, type WorkspaceAction } from './agents-model'
import { allWorkPath, useWaiting } from '../all-work/waiting'
import { ownComputersPath } from '../computers/computers-model'
import { publishedPagesPath } from '../published/paths'
import { sharedChatsPath } from '../shared/paths'
import { placeWords, waitsAt } from '../line/line-words'
import { WhoIsBusyDialog } from '../line/WhoIsBusy'
import { DeleteWorkspaceDialog } from './DeleteWorkspaceDialog'
import { ProblemNotice } from './ProblemNotice'
import { ClosedWorkspaces } from '../repository-rights/ClosedWorkspaces'
import { useMyRights } from '../repository-rights/my-rights'
import { relativeTime } from './relative-time'
import { RunsOn } from './RunsOn'
import { isInLine, isPassing, shownState, stateKeyOf, workspaceErrorKey, workspaceReasonKey } from './state-labels'
import { WorkspaceSettingsDialog } from './WorkspaceSettingsDialog'
import { useWorkspaces, type AgentsClient } from './workspaces-store'
import { serverNow } from '../../server-clock'

const GROUP_KEYS = {
  yours: 'cloud.agents.group.yours',
  shared: 'cloud.agents.group.shared',
  other: 'cloud.agents.group.other',
} as const

const ACTION_KEYS: Record<WorkspaceAction, string> = {
  open: 'cloud.agents.action.open',
  start: 'cloud.agents.action.start',
  stop: 'cloud.agents.action.stop',
  settings: 'cloud.agents.action.settings',
  delete: 'cloud.agents.action.delete',
}

const ROLE_KEYS = {
  editor: 'cloud.agents.role.editor',
  viewer: 'cloud.agents.role.viewer',
} as const

const STATE_TONES: Partial<Record<Workspace['state'], string>> = {
  running: 'bg-success-tint text-[color:var(--success-text)]',
  failed: 'bg-destructive-tint text-destructive',
}

/** The New workspace button: hidden without `workspace.create`, disabled while OPS-16's flag is off. */
export function NewWorkspaceButton({ orgSlug, enabled }: { orgSlug: string; enabled: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center gap-2">
      <PrimaryButton
        className="min-h-11 gap-2 rounded-[0.625rem] font-semibold transition-[filter] enabled:hover:brightness-95"
        disabled={!enabled}
        aria-disabled={!enabled}
        aria-describedby={enabled ? undefined : 'new-workspace-disabled'}
        onClick={() => navigateShell(newWorkspacePath(orgSlug))}
      >
        <Plus aria-hidden="true" className="size-4 shrink-0" />
        {t('cloud.agents.newWorkspace')}
      </PrimaryButton>
      {!enabled && <p id="new-workspace-disabled" className="text-center text-label-sm text-muted-foreground">{t('web.flags.disabled')}</p>}
    </div>
  )
}

function StateBadge({ ws }: { ws: Workspace }) {
  const { t, i18n } = useTranslation()
  const state = shownState(ws)
  const waits = isInLine(ws)
  const reason = waits ? null : state === 'failed' ? workspaceErrorKey(ws.stateReason) : workspaceReasonKey(state, ws.stateReason, ws.owner)
  const tone = waits ? 'bg-info-tint text-foreground' : (STATE_TONES[state] ?? (isPassing(ws) ? 'bg-accent-tint text-accent' : 'bg-sunken text-muted-foreground'))
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-label-sm font-medium ${tone}`} data-state={waits ? 'in-line' : state}>
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
        {t(stateKeyOf(ws))}
      </span>
      {waits && <span className="text-label-sm text-muted-foreground" data-line-place={ws.line!.place}>{placeWords(waitsAt(ws.line!), t, i18n.language)}</span>}
      {reason && <span className="text-label-sm text-muted-foreground">{t(reason)}</span>}
    </div>
  )
}

interface RowProps {
  ws: Workspace
  orgSlug: string
  who: MemberStanding
  now: number
  busy: boolean
  onAction(ws: Workspace, action: WorkspaceAction): void
}

function WorkspaceRow({ ws, orgSlug, who, now, busy, onAction }: RowProps) {
  const { t, i18n } = useTranslation()
  const nameId = `ws-${ws.id}-name`
  const last = ws.lastActiveAt ? relativeTime(ws.lastActiveAt, now, i18n.language) : null
  const owner = ws.owner.displayName ?? t('cloud.agents.ownerUnknown')
  const cell = 'px-3 py-3 align-top md:border-t md:border-border lg:px-4 max-md:block max-md:px-0 max-md:py-1'
  return (
    <tr className="[overflow-wrap:anywhere] md:hover:bg-foreground/[0.025] max-md:mb-3 max-md:block max-md:rounded-xl max-md:border max-md:border-border max-md:bg-raised max-md:p-4 max-md:shadow-lift-1" data-workspace-id={ws.id}>
      <th scope="row" className={`${cell} text-start font-semibold`}>
        <div className="flex flex-wrap items-start gap-1.5">
          <span id={nameId} {...nameProps(ws.name)} />
          {(ws.myAccess === 'editor' || ws.myAccess === 'viewer') && (
            <span className="rounded-full bg-sunken px-2 py-0.5 text-label-sm font-normal text-muted-foreground">{t(ROLE_KEYS[ws.myAccess])}</span>
          )}
          <RunsOn ws={ws} className="basis-full" />
        </div>
      </th>
      <td className={cell}>
        <span className="sr-only md:hidden">{t('cloud.agents.column.repositories')}: </span>
        <ul className="flex flex-col items-start gap-1">
          {ws.repositories.map(repo => (
            <li key={repo.id} className="max-w-full rounded-md bg-sunken px-2 py-1 font-mono text-label-sm">
              <span {...nameProps(repo.fullName)} />
              {repo.removed && <span className="ml-1 font-sans text-muted-foreground">{t('cloud.agents.repositoryRemoved')}</span>}
            </li>
          ))}
        </ul>
      </td>
      <td className={cell}><StateBadge ws={ws} /></td>
      <td className={cell}>
        <span className="text-muted-foreground md:hidden">{t('cloud.agents.column.owner')}: </span>
        <span {...nameProps(owner)} />
        {ws.owner.left && <span className="ml-1 text-label-sm text-muted-foreground">{t('cloud.agents.ownerLeft')}</span>}
      </td>
      <td className={`${cell} text-label-sm text-muted-foreground`}>
        <span className="md:hidden">{t('cloud.agents.column.lastActive')}: </span>
        {last ?? t('cloud.agents.neverActive')}
      </td>
      <td className={`${cell} max-md:mt-2 max-md:border-t max-md:border-border max-md:pt-3`}>
        <div className="flex flex-wrap gap-1.5 md:justify-end">
          {workspaceActions(ws, who).map(action => {
            const Button = action === 'open' ? PrimaryButton : SecondaryButton
            return (
              <Button
                key={action}
                className="min-h-10 px-3 max-md:min-h-11"
                disabled={busy}
                aria-describedby={nameId}
                onClick={() => (action === 'open' ? navigateShell(openWorkspacePath(orgSlug, ws)) : onAction(ws, action))}
              >
                {t(action === 'stop' && isInLine(ws) ? 'cloud.line.outShort' : ACTION_KEYS[action])}
              </Button>
            )
          })}
        </div>
      </td>
    </tr>
  )
}

function WorkspaceTable({ group, title, items, ...rest }: { group: string; title: string; items: Workspace[] } & Omit<RowProps, 'ws' | 'busy'> & { busyId: string | null }) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  const head = 'px-3 py-3 text-label-sm font-medium text-muted-foreground lg:px-4'
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby={`group-${group}`} data-group={group}>
      <h2 id={`group-${group}`} className="text-label-lg font-semibold">{title}</h2>
      <table className="w-full border-separate border-spacing-0 md:table-fixed md:overflow-hidden md:rounded-xl md:border md:border-border md:bg-raised md:shadow-lift-1 max-md:block">
        <thead className="bg-sunken max-md:sr-only">
          <tr>
            <th scope="col" className={`${head} w-[16%] text-start`}>{t('cloud.agents.column.name')}</th>
            <th scope="col" className={`${head} w-[19%] text-start`}>{t('cloud.agents.column.repositories')}</th>
            <th scope="col" className={`${head} w-[14%] text-start`}>{t('cloud.agents.column.state')}</th>
            <th scope="col" className={`${head} w-[12%] text-start`}>{t('cloud.agents.column.owner')}</th>
            <th scope="col" className={`${head} w-[9%] text-start`}>{t('cloud.agents.column.lastActive')}</th>
            <th scope="col" className={`${head} w-[30%] text-end`}>{t('cloud.agents.column.actions')}</th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {items.map(ws => <WorkspaceRow key={ws.id} ws={ws} busy={rest.busyId === ws.id} orgSlug={rest.orgSlug} who={rest.who} now={rest.now} onAction={rest.onAction} />)}
        </tbody>
      </table>
    </section>
  )
}

export default function AgentsHomePage(_props: ShellPageProps & { client?: AgentsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const org = useCurrentOrg()
  const client = _props.client ?? platform
  const { status, items: workspaces, retrying, error, store } = useWorkspaces(org.orgId)
  // Keep the private Cowork default in the shared store for chats, but out of this list.
  const items = workspaces.filter(ws => !ws.cowork)
  const createOn = useFlag('cloud.workspace.create', org.orgId)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const hasLine = useSetFlag('specs.full_depth', org.orgId)
  const hasFindings = useFlagOffByDefault('cloud.findings', org.orgId) === 'on'
  const hasPublicCode = useFlagOffByDefault('cloud.public_code_check', org.orgId) === 'on'
  const hasSearches = (useFlagOffByDefault('cloud.weakness_search', org.orgId) === 'on' && hasFindings) || hasPublicCode
  const hasIncidents = useFlagOffByDefault('cloud.incident_agent', org.orgId) === 'on'
  const hasPullRequests = useFlagOffByDefault('cloud.pull_request_page', org.orgId) === 'on'
  const waitingWork = useWaiting(org.orgId)
  const hasWikis = useFlagOffByDefault('cloud.repository_wiki', org.orgId) === 'on'
  const hasPublished = useFlagOffByDefault('cloud.published_creations', org.orgId) === 'on'
  const hasComputers = useFlagOffByDefault('cloud.local_folder', org.orgId) === 'on'
  const hasShared = useFlagOffByDefault('cloud.shared_chats', org.orgId) === 'on' && !org.personal
  const hasAnswers = useFlagOffByDefault('cloud.data_agent', org.orgId) === 'on' && memberAllows(org, 'data.ask')
  // `?busy` opens the list: the link of the notification that somebody waits for a workspace
  const search = useShellSearch()
  const [isAsking, setAsking] = useState(false)
  const isLinked = new URLSearchParams(search).has('busy')
  const whoIsBusy = useRef<HTMLButtonElement>(null)
  const closeList = () => {
    setAsking(false)
    if (isLinked) navigateShell(currentPath(), { replace: true })
    requestAnimationFrame(() => whoIsBusy.current?.focus())
  }
  const [busyId, setBusyId] = useState<string | null>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [deleting, setDeleting] = useState<Workspace | null>(null)
  const [changing, setChanging] = useState<Workspace | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // WEB-05: the workspace page sends the person here when its workspace was deleted
  const goneNotice = useTaken('workspaceGone', () => takeGoneNotice())
  const mayCreate = canCreateWorkspace(org)
  const groups = groupWorkspaces(items)
  const now = serverNow()
  const listProblem = status === 'error' ? agentsProblem(error) : null

  async function act(ws: Workspace, action: WorkspaceAction) {
    setNotice(null)
    if (action === 'delete') {
      setDeleting(ws)
      return
    }
    if (action === 'settings') {
      setChanging(ws)
      return
    }
    setBusyId(ws.id)
    setProblem(null)
    try {
      const route = action === 'start' ? 'workspaces.start' : 'workspaces.stop'
      const answer = await client.call(route, { params: { orgId: org.orgId, workspaceId: ws.id } })
      store.upsert(answer.workspace)
    } catch (failure) {
      const found = agentsProblem(failure, { onWorkspace: true })
      if (found.gone) store.remove(ws.id)
      if (!found.silent) setProblem(found)
    } finally {
      setBusyId(null)
    }
  }

  // CTL-5: there are some, and each one is closed for this person
  const hasClosed = (useMyRights(org.orgId).rights?.workspaces.length ?? 0) > 0
  const tableProps = { orgSlug: org.slug, who: org, now, busyId, onAction: (ws: Workspace, action: WorkspaceAction) => void act(ws, action) }

  return (
    <div className="min-h-full bg-background font-sans text-foreground">
      <div className="flex w-full min-w-0 max-w-full flex-col gap-5 px-4 pt-3 pb-5 sm:gap-8 sm:px-8 sm:pt-6 sm:pb-12">
        <header className="flex flex-col gap-2">
          {usesAi && <ShellLink href={coworkPath(org.slug)} className="inline-flex min-h-10 items-center gap-2 self-start text-label-sm font-medium text-accent underline-offset-4 hover:underline" data-back-to-cowork="">
            <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
            {t('cloud.agents.backToCowork')}
          </ShellLink>}
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
            <div className="flex min-w-0 flex-col gap-2">
              <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>
                {t('cloud.agents.title')}
              </h1>
              <p className={PAGE_DESCRIPTION}>{t('cloud.agents.description')}</p>
            </div>
            <div className="flex flex-wrap items-start gap-3">
              {waitingWork !== null && (
                <ShellLink href={allWorkPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-all-work="">
                  <Inbox aria-hidden="true" className="size-4" />{t('web.titles.allWork')}
                  {waitingWork > 0 && <span className="rounded-full bg-info-tint px-1.5 text-label-sm font-medium tabular-nums text-info" data-waiting={waitingWork}><span aria-hidden="true">{waitingWork}</span><span className="sr-only">{t('allWork.waiting', { count: waitingWork })}</span></span>}
                </ShellLink>
              )}
              {hasPullRequests && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/agents/pull-requests`} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-pull-requests=""><GitPullRequest aria-hidden="true" className="size-4" />{t('cloud.agents.pullRequests')}</ShellLink>}
              {hasFindings && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/agents/security`} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-security=""><ShieldCheck aria-hidden="true" className="size-4" />{t('cloud.agents.security')}</ShellLink>}
              {hasSearches && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/agents/searches`} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-searches=""><ScanSearch aria-hidden="true" className="size-4" />{t('cloud.agents.searches')}</ShellLink>}
              {hasIncidents && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/agents/incidents`} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-incidents=""><Siren aria-hidden="true" className="size-4" />{t('cloud.agents.incidents')}</ShellLink>}
              {hasWikis && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/agents/wiki`} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-wikis=""><BookOpen aria-hidden="true" className="size-4" />{t('cloud.agents.wiki')}</ShellLink>}
              {hasAnswers && <ShellLink href={keptPagesPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-answers=""><ChartColumn aria-hidden="true" className="size-4" />{t('cloud.agents.dataPages')}</ShellLink>}
              {hasPublished && <ShellLink href={publishedPagesPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-published=""><Globe aria-hidden="true" className="size-4" />{t('web.titles.published')}</ShellLink>}
              {hasShared && <ShellLink href={sharedChatsPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-shared-chats=""><MessagesSquare aria-hidden="true" className="size-4" />{t('web.titles.sharedChats')}</ShellLink>}
              {hasComputers && <ShellLink href={ownComputersPath(org.slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11 gap-2`} data-open-computers=""><Laptop aria-hidden="true" className="size-4" />{t('web.titles.ownComputers')}</ShellLink>}
              {hasLine && <SecondaryButton ref={whoIsBusy} className="min-h-11" aria-haspopup="dialog" onClick={() => setAsking(true)} data-line-who="">{t('cloud.line.who')}</SecondaryButton>}
              {mayCreate && items.length > 0 && <NewWorkspaceButton orgSlug={org.slug} enabled={createOn} />}
            </div>
          </div>
        </header>
        {goneNotice && <div role="status"><Notice>{t('cloud.workspace.gone')}</Notice></div>}
        {notice && <div role="status"><Notice tone="info">{notice}</Notice></div>}
        {retrying && <p role="status" className="text-label-sm text-muted-foreground">{t('cloud.agents.retrying')}</p>}
        {problem && <ProblemNotice problem={problem} orgSlug={org.slug} />}
        {status === 'loading' && <LoadingRows label={t('cloud.agents.loading')} />}
        {listProblem && !listProblem.silent && (
          <div className="flex flex-col items-start gap-2">
            <ProblemNotice problem={listProblem} orgSlug={org.slug} inline />
            <SecondaryButton onClick={() => void store.refresh()}>{t('cloud.common.retry')}</SecondaryButton>
          </div>
        )}
        {status === 'ready' && items.length === 0 && (
          <section aria-labelledby="agents-empty-heading" className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-raised px-4 py-6 text-center shadow-lift-1 sm:gap-5 sm:px-8 sm:py-14">
            <div className="grid size-11 place-items-center rounded-xl border border-accent/15 bg-accent-tint text-accent sm:size-14 sm:rounded-2xl">
              <FolderGit2 aria-hidden="true" className="size-6" strokeWidth={1.75} />
            </div>
            <div className="flex max-w-md flex-col gap-2">
              <h2 id="agents-empty-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">{hasClosed ? t('cloud.rights.noneOpen') : mayCreate ? t('cloud.agents.empty.title') : t('cloud.agents.empty.titleNoCreate')}</h2>
              <p className="text-label text-muted-foreground sm:text-copy">{hasClosed ? t('cloud.rights.noneOpenAbout') : mayCreate ? t('cloud.agents.empty.description') : t('cloud.agents.empty.descriptionNoCreate')}</p>
            </div>
            {mayCreate && <NewWorkspaceButton orgSlug={org.slug} enabled={createOn} />}
          </section>
        )}
        <WorkspaceTable group="yours" title={t(GROUP_KEYS.yours)} items={groups.yours} {...tableProps} />
        <WorkspaceTable group="shared" title={t(GROUP_KEYS.shared)} items={groups.shared} {...tableProps} />
        <WorkspaceTable group="other" title={t(GROUP_KEYS.other)} items={groups.other} {...tableProps} />
        <ClosedWorkspaces orgId={org.orgId} onOpened={() => void store.refresh(true)} />
        {hasLine && (isAsking || isLinked) && <WhoIsBusyDialog place={{ client, orgId: org.orgId, projectId: null }} onClose={closeList} onStopped={() => void store.refresh()} />}
        {changing && (
          <WorkspaceSettingsDialog
            workspace={changing}
            orgId={org.orgId}
            orgSlug={org.slug}
            client={client}
            onClose={() => setChanging(null)}
            onSaved={(answer, restart) => {
              store.upsert(answer)
              setChanging(null)
              setNotice(restart ? t('cloud.workspace.settings.savedRestart', { name: answer.name }) : t('cloud.workspace.settings.saved', { name: answer.name }))
            }}
            onGone={() => {
              store.remove(changing.id)
              setChanging(null)
              setProblem({ key: 'cloud.workspace.gone' })
            }}
          />
        )}
        {deleting && (
          <DeleteWorkspaceDialog
            workspace={deleting}
            orgId={org.orgId}
            client={client}
            onClose={() => setDeleting(null)}
            onDeleted={(answer, gone) => {
              setDeleting(null)
              // The answer is the workspace on its way out (desiredState deleted): its row goes now
              if (answer) store.upsert(answer)
              store.remove(deleting.id)
              if (gone) setProblem({ key: 'cloud.workspace.gone' })
            }}
          />
        )}
      </div>
    </div>
  )
}
