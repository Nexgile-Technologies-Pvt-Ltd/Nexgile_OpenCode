/**
 * `/o/<slug>/settings/workspaces` (WEB-07 step 4): the organisation's workspaces the person may see (`workspaces.list`,
 * read through WEB-04's `workspaces-store.ts`, so this page and the Agents home share one list per tab), with name,
 * repositories, owner, state and last activity. The rules of each row's controls are in `workspaces-model.ts`:
 *
 * - "Who can open it" for a workspace's owner: the access list (PLT-07), adding a member as Editor (works in the
 *   workspace) or Viewer (reads only), changing a role, removing someone. An organisation viewer is offered Viewer
 *   only. The dialog says that everyone who can open a workspace acts with the same AI connections and sees the same
 *   chats, and that a role change reconnects that person.
 * - "Secrets", the tab next to it, for the owner only (PLT-07 grants `workspace.secret.manage` to nobody else): the
 *   workspace's own secrets (`SecretsPage` with the workspace's scope). A 404 there (the workspace was deleted) closes
 *   the dialog with `cloud.workspace.gone`.
 * - Transfer for an organisation owner or admin, when the workspace's owner left the organisation.
 * - Settings (name, size, idle time, time zone), Stop and Delete for the owner and for organisation owners and admins
 *   (`manage`), with the Agents home's dialogs.
 * - Owners and admins also see "Specs agent workspaces" (`kind=specs_agent`, SAG-01's), and where Studio is on the one of its assistant (`kind=studio_agent`, STU-3), with Code index, Settings, Stop
 *   and Delete.
 * - "Code index" for anyone who sees a workspace that checks out a repository (SAG-07): `CodeIndexDialog`.
 *
 * Names other people chose are React text, never HTML.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { Bot, FolderGit2, Layers, Monitor, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../server-clock'
import { SettingsLoading } from '../components/SettingsLoading'
import { canWorkIn, memberAllows, type Member, type Workspace, type WorkspaceAccessEntry, type WorkspaceKind, type WorkspaceMemberRole } from '@nexgile/platform-client'
import { activityTime, canCreateWorkspace, newWorkspacePath } from '../../cloud/agents/agents-model'
import { agentsProblem } from '../../cloud/agents/agents-errors'
import { DeleteWorkspaceDialog } from '../../cloud/agents/DeleteWorkspaceDialog'
import { isRefusedForWork, StopAtWorkDialog } from '../../cloud/agents/StopAtWorkDialog'
import { relativeTime } from '../../cloud/agents/relative-time'
import { placeWords, waitsAt } from '../../cloud/line/line-words'
import { RunsOn } from '../../cloud/agents/RunsOn'
import { isInLine, isPassing, shownState, stateKeyOf, workspaceErrorKey, workspaceReasonKey } from '../../cloud/agents/state-labels'
import { WorkspaceSettingsDialog } from '../../cloud/agents/WorkspaceSettingsDialog'
import { POLL_FAST_MS, useWorkspaces } from '../../cloud/agents/workspaces-store'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useRoleLabel } from '../../shell/OrgSwitcher'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { allMembers } from '../all-members'
import { useToldApartInOrg } from '../told-apart-in-org'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty } from '../components/SettingsList'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { OrgContainersPanel } from '../OrgContainersPanel'
import { OrgPhonesPanel } from '../OrgPhonesPanel'
import { OrgFileLimitPanel } from '../OrgFileLimitPanel'
import { AllowDialog } from '../repository-rights/AllowDialog'
import { PlaceOnList, withRights } from '../repository-rights/PlaceOnList'
import { CodeIndexDialog } from './CodeIndexDialog'
import type { PagedListSnapshot } from '../components/paged-list'
import { usePagedList } from '../components/use-paged-list'
import type { SettingsProblem } from '../settings-errors'
import SecretsPage from './SecretsPage'
import {
  accessRoleOptions,
  addableMembers,
  addedByName,
  canSeeSpecsAgentWorkspaces,
  memberLabel,
  sortAccess,
  transferCandidates,
  workspaceControls,
  workspacesProblem,
  workspaceTitle,
  type WorkspaceControl,
} from './workspaces-model'
import { holdsWords } from '../../shell/find-words'

/** Agents that work in workspaces of their own: the Specs agent, Studio's assistant where Studio is on, the automatic review of pull requests and the searches of repositories where they are on. */
type AgentKind = Exclude<WorkspaceKind, 'interactive'>

const AGENT_WORKSPACES: Record<AgentKind, { view: string; help: string; caption: string; empty: string }> = {
  specs_agent: {
    view: 'web.settings.workspaces.viewSpecsAgent',
    help: 'web.settings.workspaces.specsAgentHelp',
    caption: 'web.settings.workspaces.specsAgentCaption',
    empty: 'web.settings.workspaces.specsAgentEmpty',
  },
  studio_agent: {
    view: 'web.settings.workspaces.viewStudioAgent',
    help: 'web.settings.workspaces.studioAgentHelp',
    caption: 'web.settings.workspaces.studioAgentCaption',
    empty: 'web.settings.workspaces.studioAgentEmpty',
  },
  review_agent: {
    view: 'web.settings.workspaces.viewReviewAgent',
    help: 'web.settings.workspaces.reviewAgentHelp',
    caption: 'web.settings.workspaces.reviewAgentCaption',
    empty: 'web.settings.workspaces.reviewAgentEmpty',
  },
  search_agent: {
    view: 'web.settings.workspaces.viewSearchAgent',
    help: 'web.settings.workspaces.searchAgentHelp',
    caption: 'web.settings.workspaces.searchAgentCaption',
    empty: 'web.settings.workspaces.searchAgentEmpty',
  },
}

/** The tabs of the owner's dialog. */
type OwnerTab = 'access' | 'secrets'

type Dialog =
  | { kind: 'access'; ws: Workspace; tab: OwnerTab }
  | { kind: 'transfer'; ws: Workspace }
  | { kind: 'codeIndex'; ws: Workspace }
  | { kind: 'settings'; ws: Workspace }
  | { kind: 'delete'; ws: Workspace }

const MEMBER_ROLE_KEYS: Record<WorkspaceMemberRole, string> = {
  editor: 'cloud.agents.role.editor',
  viewer: 'cloud.agents.role.viewer',
}

/** What a row's change did, for the list it is in. */
interface RowChanges {
  put(ws: Workspace): void
  drop(id: string): void
}

export default function WorkspacesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const specsAllowed = canSeeSpecsAgentWorkspaces(org)
  const studioOn = useSetFlag('studio.enabled', org.orgId)
  const reviewOn = useSetFlag('cloud.auto_review', org.orgId)
  const searchOn = useSetFlag('cloud.weakness_search', org.orgId)
  const views: readonly WorkspaceKind[] = ['interactive', 'specs_agent', ...(studioOn ? ['studio_agent' as const] : []), ...(reviewOn ? ['review_agent' as const] : []), ...(searchOn ? ['search_agent' as const] : [])]
  const [view, setView] = useState<WorkspaceKind>('interactive')
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [dialog, setDialog] = useState<{ open: Dialog; changes: RowChanges } | null>(null)
  const id = useId()
  const list: ListProps = {
    onProblem: setProblem,
    onOpen: (open, changes) => {
      setProblem(null)
      setNotice(null)
      setDialog({ open, changes })
    },
  }

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.workspaces.title')}>{t('web.settings.workspaces.description')}</SettingsPageHeading>
        {canCreateWorkspace(org) && (
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => navigateShell(newWorkspacePath(org.slug))}>
            <Plus aria-hidden="true" className="size-4" />
            {t('cloud.agents.newWorkspace')}
          </PrimaryButton>
        )}
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      <ProblemNotice problem={problem} />
      <SettingsCard
        id="settings-workspaces"
        title={t('web.settings.workspaces.directory')}
        icon={Layers}
        toolbar={specsAllowed && (
          <fieldset className="grid w-full min-w-0 grid-cols-2 gap-1 rounded-lg bg-sunken p-1 text-label-sm sm:flex sm:w-fit sm:max-w-full sm:flex-wrap" data-workspaces-view={view}>
            <legend className="sr-only">{t('web.settings.workspaces.show')}</legend>
            {views.map(option => (
              <label key={option} className="relative flex flex-1 cursor-pointer sm:flex-none">
                <input
                  type="radio"
                  className="peer absolute inset-0 size-full cursor-pointer opacity-0"
                  name={`${id}-view`}
                  value={option}
                  checked={view === option}
                  onChange={() => {
                    setView(option)
                    setProblem(null)
                    setNotice(null)
                  }}
                />
                <span className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-1.5 text-center font-medium text-secondary peer-checked:bg-raised peer-checked:text-accent peer-checked:shadow-lift-1 peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {option === 'interactive' ? <Monitor aria-hidden="true" className="size-4 shrink-0" /> : <Bot aria-hidden="true" className="size-4 shrink-0" />}
                  {t(option === 'interactive' ? 'web.settings.workspaces.viewInteractive' : AGENT_WORKSPACES[option].view)}
                </span>
              </label>
            ))}
          </fieldset>
        )}
      >
        {view === 'interactive' ? <InteractiveWorkspaces {...list} /> : <AgentWorkspaces key={view} kind={view} {...list} />}
      </SettingsCard>
      <OrgContainersPanel canEdit={memberAllows(org, 'org.update')} />
      <OrgPhonesPanel canEdit={memberAllows(org, 'org.update')} />
      <OrgFileLimitPanel canEdit={memberAllows(org, 'org.update')} />

      {dialog?.open.kind === 'access' && (
        <AccessDialog
          ws={dialog.open.ws}
          initialTab={dialog.open.tab}
          onClose={() => setDialog(null)}
          onGone={() => {
            dialog.changes.drop(dialog.open.ws.id)
            setDialog(null)
            setProblem({ key: 'cloud.workspace.gone' })
          }}
        />
      )}
      {dialog?.open.kind === 'transfer' && (
        <TransferDialog
          ws={dialog.open.ws}
          onClose={() => setDialog(null)}
          onTransferred={(ws, to) => {
            dialog.changes.put(ws)
            setNotice(t('web.settings.workspaces.transferred', { name: workspaceTitle(ws), to }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.open.kind === 'codeIndex' && (
        <CodeIndexDialog
          ws={dialog.open.ws}
          onClose={() => setDialog(null)}
          onGone={() => {
            dialog.changes.drop(dialog.open.ws.id)
            setDialog(null)
            setProblem({ key: 'cloud.workspace.gone' })
          }}
        />
      )}
      {dialog?.open.kind === 'settings' && (
        <WorkspaceSettingsDialog
          workspace={dialog.open.ws}
          orgId={org.orgId}
          orgSlug={org.slug}
          onClose={() => setDialog(null)}
          onSaved={(ws, restart) => {
            dialog.changes.put(ws)
            setDialog(null)
            setNotice(restart ? t('cloud.workspace.settings.savedRestart', { name: workspaceTitle(ws) }) : t('cloud.workspace.settings.saved', { name: workspaceTitle(ws) }))
          }}
          onGone={() => {
            dialog.changes.drop(dialog.open.ws.id)
            setDialog(null)
            setProblem({ key: 'cloud.workspace.gone' })
          }}
        />
      )}
      {dialog?.open.kind === 'delete' && (
        <DeleteWorkspaceDialog
          workspace={dialog.open.ws}
          orgId={org.orgId}
          onClose={() => setDialog(null)}
          onDeleted={(_answer, gone) => {
            const ws = dialog.open.ws
            dialog.changes.drop(ws.id)
            setDialog(null)
            if (gone) setProblem({ key: 'cloud.workspace.gone' })
            else setNotice(t('web.settings.workspaces.deleted', { name: workspaceTitle(ws) }))
          }}
        />
      )}
    </SettingsColumn>
  )
}

interface ListProps {
  onProblem(problem: SettingsProblem | null): void
  onOpen(dialog: Dialog, changes: RowChanges): void
}

/** The workspaces people open, from the tab's shared list. */
function InteractiveWorkspaces({ onProblem, onOpen }: ListProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { status, items, error, retrying, store } = useWorkspaces(org.orgId)
  const sorted = [...items].sort((a, b) => activityTime(b) - activityTime(a) || a.name.localeCompare(b.name, shownLocale()) || a.id.localeCompare(b.id, shownLocale()))
  const snapshot: PagedListSnapshot<Workspace> = { items: sorted, status, error: status === 'error' ? error : null, hasMore: false, loadingMore: false }
  const changes: RowChanges = { put: ws => store.upsert(ws), drop: id => store.remove(id) }
  return (
    <>
      {retrying && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.agents.retrying')}</p>}
      <WorkspacesTable
        name="workspaces"
        caption={t('web.settings.workspaces.caption', { org: org.name })}
        snapshot={snapshot}
        emptyText={t('web.settings.workspaces.empty')}
        changes={changes}
        onRetry={() => void store.refresh()}
        onLoadMore={() => {}}
        onProblem={onProblem}
        onOpen={onOpen}
      />
    </>
  )
}

/** Reads the workspaces on their way to another state again until they are there: this list, unlike the tab's shared one, is read once. */
function useFollowPassing(orgId: string, items: readonly Workspace[], changes: RowChanges) {
  const latest = useRef(changes)
  latest.current = changes
  const passing = items.filter(isPassing).map(ws => ws.id).join(',')
  useEffect(() => {
    if (passing === '') return
    const read = (workspaceId: string) => platform.call('workspaces.get', { params: { orgId, workspaceId } }).then(
      answer => latest.current.put(answer.workspace),
      (error: unknown) => {
        if (agentsProblem(error, { onWorkspace: true }).gone) latest.current.drop(workspaceId)
      },
    )
    const timer = setInterval(() => passing.split(',').forEach(id => void read(id)), POLL_FAST_MS)
    return () => clearInterval(timer)
  }, [orgId, passing])
}

/** The workspaces that agents work in (owners and admins): Stop and Delete only. */
function AgentWorkspaces({ kind, onProblem, onOpen }: ListProps & { kind: AgentKind }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [snapshot, list] = usePagedList<Workspace>(`${kind}:${org.orgId}`, cursor =>
    platform.call('workspaces.list', { params: { orgId: org.orgId }, query: { kind, limit: 50, ...(cursor ? { cursor } : {}) } }),
  )
  const changes: RowChanges = {
    put: ws => list.update(items => items.map(w => (w.id === ws.id ? ws : w))),
    drop: id => list.update(items => items.filter(w => w.id !== id)),
  }
  useFollowPassing(org.orgId, snapshot.items, changes)
  return (
    <>
      <p className="mb-4 text-label-sm text-secondary">{t(AGENT_WORKSPACES[kind].help)}</p>
      <WorkspacesTable
        name={`${kind.replace('_', '-')}-workspaces`}
        caption={t(AGENT_WORKSPACES[kind].caption, { org: org.name })}
        snapshot={snapshot}
        emptyText={t(AGENT_WORKSPACES[kind].empty)}
        changes={changes}
        onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
        onLoadMore={() => void list.loadMore()}
        onProblem={onProblem}
        onOpen={onOpen}
      />
    </>
  )
}

function StateCell({ ws }: { ws: Workspace }) {
  const { t, i18n } = useTranslation()
  const state = shownState(ws)
  const waits = isInLine(ws)
  const tone = waits ? 'bg-info-tint text-foreground' : state === 'running' ? 'bg-success-tint text-success' : state === 'failed' ? 'bg-destructive-tint text-destructive' : state === 'stopped' || state === 'deleted' ? 'bg-fill-selected text-secondary' : 'bg-accent-tint text-accent'
  const reason = waits ? null : state === 'failed' ? workspaceErrorKey(ws.stateReason) : workspaceReasonKey(state, ws.stateReason, ws.owner)
  return (
    <div className="flex flex-col gap-0.5">
      <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-caption font-medium ${tone}`} data-state={waits ? 'in-line' : state}>
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {t(stateKeyOf(ws))}
      </span>
      {waits && <span className="text-caption text-secondary" data-line-place={ws.line!.place}>{placeWords(waitsAt(ws.line!), t, i18n.language)}</span>}
      {reason && <span className="max-w-40 text-caption text-secondary">{t(reason)}</span>}
      {ws.isOlder && <span className="max-w-40 text-caption text-secondary" data-workspace-older="">{t('web.settings.workspaces.older')}</span>}
    </div>
  )
}

const CONTROL_KEYS: Record<WorkspaceControl, { label: string; of: string }> = {
  access: { label: 'web.settings.workspaces.access', of: 'web.settings.workspaces.accessOf' },
  secrets: { label: 'web.settings.workspaces.secrets', of: 'web.settings.workspaces.secretsOf' },
  transfer: { label: 'web.settings.workspaces.transfer', of: 'web.settings.workspaces.transferOf' },
  codeIndex: { label: 'specs.codeIndex.control', of: 'specs.codeIndex.controlOf' },
  settings: { label: 'cloud.agents.action.settings', of: 'web.settings.workspaces.settingsOf' },
  stop: { label: 'cloud.agents.action.stop', of: 'web.settings.workspaces.stopOf' },
  delete: { label: 'cloud.agents.action.delete', of: 'web.settings.workspaces.deleteOf' },
}

// Stack the metadata and keep every available action visible when six columns would crowd the row.
const WORKSPACE_LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover xl:[&_td]:py-3 xl:[&_th]:whitespace-nowrap xl:[&_td:last-child]:max-w-80 min-[90rem]:[&_td:last-child]:w-px min-[90rem]:[&_td:last-child]:max-w-none',
  'max-xl:[&_thead]:sr-only max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-xl:[&_tbody_tr]:p-3',
  'max-xl:[&_td]:col-span-full max-xl:[&_td]:px-0 max-xl:[&_td]:py-0.5',
  'max-xl:[&_td:first-child]:col-span-1 max-xl:[&_td:first-child]:pr-2 max-xl:[&_td:nth-child(4)]:col-start-2 max-xl:[&_td:nth-child(4)]:row-start-1 max-xl:[&_td:nth-child(4)]:max-w-32 max-xl:[&_td:nth-child(4)>div]:items-end max-xl:[&_td:nth-child(4)]:text-right',
  'max-xl:[&_td:last-child:has(button)]:pt-3',
  // a phone with letters of twice the size: the state stands below the name
  'max-[16rem]:[&_tbody_tr]:grid-cols-1 max-[16rem]:[&_td]:col-start-1! max-[16rem]:[&_td]:row-auto! max-[16rem]:[&_td]:justify-self-start',
].join(' ')

function WorkspacesTable({ name, caption, snapshot: read, emptyText, changes, onRetry, onLoadMore, onProblem, onOpen }: ListProps & {
  name: string
  caption: string
  snapshot: PagedListSnapshot<Workspace>
  emptyText: string
  changes: RowChanges
  onRetry(): void
  onLoadMore(): void
}) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const items = useToldApartInOrg(org.orgId, read.items)
  const snapshot = { ...read, items }
  const [stopping, setStopping] = useState<string | null>(null)
  const [asking, setAsking] = useState<Workspace | null>(null)
  const now = serverNow()

  async function stop(ws: Workspace) {
    if (stopping) return
    setStopping(ws.id)
    onProblem(null)
    try {
      const answer = await platform.call('workspaces.stop', { params: { orgId: org.orgId, workspaceId: ws.id }, body: { unlessAtWork: true } })
      changes.put(answer.workspace)
    } catch (error) {
      if (isRefusedForWork(error)) {
        setAsking(ws)
        return
      }
      const found = agentsProblem(error, { onWorkspace: true })
      if (found.gone) changes.drop(ws.id)
      onProblem(found)
    } finally {
      setStopping(null)
    }
  }

  function owner(ws: Workspace): string {
    return ws.owner.displayName ?? t('cloud.agents.ownerUnknown')
  }

  const columns: Column<Workspace>[] = [
    {
      key: 'name',
      header: t('cloud.agents.column.name'),
      cell: ws => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="[overflow-wrap:anywhere] font-semibold" data-workspace-name="">
            <span {...nameProps(ws.name)} />
            {(ws.myAccess === 'editor' || ws.myAccess === 'viewer') && (
              <span className="ml-2 rounded-full bg-foreground/5 px-2 py-0.5 font-normal">{t(MEMBER_ROLE_KEYS[ws.myAccess])}</span>
            )}
          </span>
          {ws.project && (
            <span className="[overflow-wrap:anywhere] text-caption text-secondary" data-workspace-project={ws.project.key}>
              <span className="mr-1.5 font-mono">{ws.project.key}</span>
              <span {...nameProps(ws.project.name)} />
            </span>
          )}
          <RunsOn ws={ws} />
        </div>
      ),
    },
    {
      key: 'repositories',
      header: t('cloud.agents.column.repositories'),
      cell: ws => (
        <ul className="flex flex-col gap-0.5">
          {ws.repositories.map(repo => (
            <li key={repo.id} className="[overflow-wrap:anywhere] font-mono text-caption text-secondary">
              <span {...nameProps(repo.fullName)} />
              {repo.removed && <span className="ml-1 font-sans text-foreground/65">{t('cloud.agents.repositoryRemoved')}</span>}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'owner',
      header: t('cloud.agents.column.owner'),
      cell: ws => (
        <span data-workspace-owner="">
          <span className="mr-1 text-tertiary xl:hidden">{t('cloud.agents.column.owner')}</span>
          <span className="[overflow-wrap:anywhere]" {...nameProps(owner(ws))} />
          {ws.owner.left && <span className="ml-1 text-foreground/65">{t('cloud.agents.ownerLeft')}</span>}
        </span>
      ),
    },
    { key: 'state', header: t('cloud.agents.column.state'), cell: ws => <StateCell ws={ws} /> },
    {
      key: 'lastActive',
      header: t('cloud.agents.column.lastActive'),
      className: 'text-secondary',
      cell: ws => (
        <>
          <span className="mr-1 text-tertiary xl:hidden">{t('cloud.agents.column.lastActive')}</span>
          {ws.lastActiveAt ? relativeTime(ws.lastActiveAt, now, i18n.language || 'en') : t('cloud.agents.neverActive')}
        </>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('cloud.agents.column.actions')}</span>,
      className: 'text-right',
      cell: ws => (
        <div className="flex flex-wrap gap-1.5 empty:hidden xl:justify-end min-[90rem]:flex-nowrap min-[90rem]:whitespace-nowrap">
          {workspaceControls(ws, org).map(control => (
            <SecondaryButton
              key={control}
              className={`min-h-8 !px-2.5 !py-1 !text-label-sm ${control === 'delete' ? '!text-destructive hover:!bg-destructive-tint' : ''}`}
              disabled={stopping === ws.id}
              aria-label={t(control === 'stop' && isInLine(ws) ? 'cloud.line.outOf' : CONTROL_KEYS[control].of, { name: workspaceTitle(ws) })}
              data-workspace-control={control}
              onClick={() => {
                if (control === 'stop') void stop(ws)
                else if (control === 'access' || control === 'secrets') onOpen({ kind: 'access', ws, tab: control }, changes)
                else onOpen({ kind: control, ws }, changes)
              }}
            >
              {t(control === 'stop' && isInLine(ws) ? 'cloud.line.outShort' : CONTROL_KEYS[control].label)}
            </SecondaryButton>
          ))}
        </div>
      ),
    },
  ]

  return (
    <>
      <SettingsTable
        className={WORKSPACE_LAYOUT}
        name={name}
        filter={{
          label: t(snapshot.hasMore ? 'web.settings.workspaces.searchLoaded' : 'web.settings.workspaces.search'),
          match: (ws, text) => holdsWords(text, workspaceTitle(ws), owner(ws), ...ws.repositories.map(repo => repo.fullName)),
        }}
        caption={caption}
        columns={columns}
        snapshot={snapshot}
        rowKey={ws => ws.id}
        rowLabel={ws => `${workspaceTitle(ws)}, ${t(stateKeyOf(ws))}, ${owner(ws)}`}
        emptyText={<ListEmpty icon={FolderGit2} title={emptyText} />}
        onLoadMore={onLoadMore}
        onRetry={onRetry}
      />
      {asking && (
        <StopAtWorkDialog
          name={workspaceTitle(asking)}
          onStop={async () => (await platform.call('workspaces.stop', { params: { orgId: org.orgId, workspaceId: asking.id } })).workspace}
          onClose={stopped => {
            setAsking(null)
            if (stopped) changes.put(stopped)
          }}
        />
      )}
    </>
  )
}

/** The access list and the organisation's members, read when the dialog opens. */
function useAccessData(ws: Workspace, round: number) {
  const org = useCurrentOrg()
  const [state, setState] = useState<{ access: WorkspaceAccessEntry[]; members: Member[] } | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  useEffect(() => {
    let live = true
    setProblem(null)
    Promise.all([
      platform.call('workspaces.access.list', { params: { orgId: org.orgId, workspaceId: ws.id } }),
      allMembers(org.orgId),
    ]).then(
      ([access, members]) => { if (live) setState({ access: access.items, members }) },
      (error: unknown) => { if (live) setProblem(workspacesProblem(error)) },
    )
    return () => {
      live = false
    }
  }, [org.orgId, ws.id, round])
  return { state, setState, problem }
}

/**
 * The owner's dialog: "Who can open it" (the workspace's owner adds, changes and removes the people who can open it)
 * and, in the tab next to it, the workspace's Secrets.
 */
function AccessDialog({ ws, initialTab, onClose, onGone }: { ws: Workspace; initialTab: OwnerTab; onClose(): void; onGone(): void }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<OwnerTab>(initialTab)
  const org = useCurrentOrg()
  const roleLabel = useRoleLabel()
  const { session } = useSession()
  const id = useId()
  const [round, setRound] = useState(0)
  const { state, setState, problem: loadProblem } = useAccessData(ws, round)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [person, setPerson] = useState('')
  const [role, setRole] = useState<WorkspaceMemberRole>('editor')
  const [removing, setRemoving] = useState<string | null>(null)
  const [allowing, setAllowing] = useState<WorkspaceAccessEntry | null>(null)

  const members = state?.members ?? []
  const memberOf = (userId: string) => members.find(m => m.userId.toLowerCase() === userId.toLowerCase())
  const addable = state ? addableMembers(members, state.access) : []
  const chosen = addable.find(m => m.userId === person)
  const onlyLooks = !!chosen && !canWorkIn(chosen, 'cowork')
  const addRoles = accessRoleOptions(chosen ?? undefined)
  const addRole = addRoles.includes(role) ? role : addRoles[0]!

  function entryName(entry: WorkspaceAccessEntry): string {
    const member = members.find(m => m.userId.toLowerCase() === entry.userId.toLowerCase())
    // the list of members tells two of one name apart
    return member ? memberLabel(member, t('web.settings.members.unnamed')) : entry.displayName || t('cloud.agents.ownerUnknown')
  }

  /** One change at a time; a refusal stays in the dialog, and a 404 reads the list again. */
  async function run(change: () => Promise<string>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setNotice(null)
    try {
      setNotice(await change())
    } catch (error) {
      const found = workspacesProblem(error)
      setProblem(found)
      if (found.gone) setRound(r => r + 1)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function put(entry: WorkspaceAccessEntry) {
    setState(s => (s ? { ...s, access: [...s.access.filter(a => a.userId !== entry.userId), entry] } : s))
  }

  function add() {
    if (!chosen) return
    const name = memberLabel(chosen, t('web.settings.members.unnamed'))
    void run(async () => {
      const answer = await platform.call('workspaces.access.set', { params: { orgId: org.orgId, workspaceId: ws.id, userId: chosen.userId }, body: { role: addRole } })
      put(answer.access)
      setPerson('')
      // CTL-5: added, and closed for them until they may read what is in it
      return t(answer.access.closed ? 'web.settings.git.rights.addedClosed' : 'web.settings.workspaces.added', { name, role: t(MEMBER_ROLE_KEYS[addRole]) })
    })
  }

  function change(entry: WorkspaceAccessEntry, next: WorkspaceMemberRole) {
    if (entry.role === next) return
    void run(async () => {
      const answer = await platform.call('workspaces.access.set', { params: { orgId: org.orgId, workspaceId: ws.id, userId: entry.userId }, body: { role: next } })
      put(answer.access)
      return t('web.settings.workspaces.roleChanged', { name: entryName(entry), role: t(MEMBER_ROLE_KEYS[next]) })
    })
  }

  /** CTL-5: what an owner allowed by name ends. */
  function takeBack(entry: WorkspaceAccessEntry) {
    void run(async () => {
      put(withRights(entry, await platform.call('workspaces.access.allow', { params: { orgId: org.orgId, workspaceId: ws.id, userId: entry.userId }, body: { repositoryIds: [] } })))
      return t('web.settings.git.rights.takenBack', { person: entryName(entry) })
    })
  }

  function remove(entry: WorkspaceAccessEntry) {
    void run(async () => {
      await platform.call('workspaces.access.remove', { params: { orgId: org.orgId, workspaceId: ws.id, userId: entry.userId } })
      setState(s => (s ? { ...s, access: s.access.filter(a => a.userId !== entry.userId) } : s))
      setRemoving(null)
      return t('web.settings.workspaces.removed', { name: entryName(entry) })
    })
  }

  return (
    <SettingsDialog
      name="workspace-access"
      wide={tab === 'secrets' ? 'xl' : true}
      title={tab === 'access' ? t('web.settings.workspaces.accessTitle', { name: ws.name }) : t('web.settings.workspaces.secretsTitle', { name: ws.name })}
      description={
        tab === 'access' ? (
          <>
            <p>{t('web.settings.workspaces.accessHelp')}</p>
            <p className="text-foreground/70">{t('web.settings.workspaces.accessRoles')}</p>
          </>
        ) : undefined
      }
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (tab === 'access') add()
      }}
      actions={<SecondaryButton onClick={onClose} disabled={busy}>{t('web.settings.workspaces.done')}</SecondaryButton>}
    >
      <OwnerTabs tab={tab} onTab={setTab} name={ws.name} idPrefix={id} disabled={busy} />
      {tab === 'access' ? (
        <div role="tabpanel" id={`${id}-panel-access`} aria-labelledby={`${id}-tab-access`} className="flex flex-col gap-4" data-owner-tab="access">
          {loadProblem && (
            <div className="flex flex-col items-start gap-2">
              <ProblemNotice problem={loadProblem} inline />
              <SecondaryButton onClick={() => setRound(r => r + 1)}>{t('cloud.common.retry')}</SecondaryButton>
            </div>
          )}
          {!loadProblem && !state && <SettingsLoading />}
          {state && (
            <ul className="flex max-h-72 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label={t('web.settings.workspaces.accessListLabel', { name: ws.name })}>
              {sortAccess(state.access).map((entry) => {
                const name = entryName(entry)
                const self = entry.userId.toLowerCase() === session?.user.id.toLowerCase()
                const by = entry.role === 'owner' ? null : addedByName(entry.addedBy, members, t('web.settings.members.unnamed'))
                const options = accessRoleOptions(memberOf(entry.userId))
                return (
                  <li key={entry.userId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-access-user={entry.userId} data-access-role={entry.role}>
                    <div className="flex min-w-0 flex-col">
                      <span className="break-words font-medium">
                        {name}
                        {self && <span className="ml-2 rounded-full bg-accent-tint px-2 py-0.5 text-caption font-medium text-accent">{t('web.settings.members.you')}</span>}
                      </span>
                      {by && <span className="text-foreground/65">{t('web.settings.workspaces.addedBy', { name: by })}</span>}
                    </div>
                    {entry.role === 'owner' ? (
                      <span>{roleLabel('owner')}</span>
                    ) : removing === entry.userId ? (
                      <div role="group" aria-labelledby={`remove-${entry.userId}`} className="flex flex-wrap items-center gap-2">
                        <span id={`remove-${entry.userId}`}>{t('web.settings.workspaces.removeAsk', { name })}</span>
                        <SecondaryButton disabled={busy} onClick={() => remove(entry)}>{t('web.settings.workspaces.remove')}</SecondaryButton>
                        <SecondaryButton disabled={busy} onClick={() => setRemoving(null)}>{t('cloud.common.cancel')}</SecondaryButton>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {options.length > 1 ? (
                          <select
                            value={entry.role}
                            disabled={busy}
                            aria-label={t('web.settings.workspaces.roleOf', { name })}
                            onChange={event => change(entry, event.target.value as WorkspaceMemberRole)}
                            className="h-8 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
                          >
                            {options.map(option => <option key={option} value={option}>{t(MEMBER_ROLE_KEYS[option])}</option>)}
                          </select>
                        ) : (
                          <span>{t(MEMBER_ROLE_KEYS[entry.role])}</span>
                        )}
                        <SecondaryButton disabled={busy} aria-label={t('web.settings.workspaces.removeOf', { name })} onClick={() => setRemoving(entry.userId)}>
                          {t('web.settings.workspaces.remove')}
                        </SecondaryButton>
                      </div>
                    )}
                    <PlaceOnList entry={entry} name={name} mayAllow={memberAllows(org, 'workspace.repository.allow')} busy={busy} onAllow={() => setAllowing(entry)} onTakeBack={() => takeBack(entry)} />
                  </li>
                )
              })}
            </ul>
          )}
          {state && (
            <div className="flex flex-col gap-2 rounded-md border border-border p-3" data-access-add="">
              <p className="text-label-sm font-medium">{t('web.settings.workspaces.addTitle')}</p>
              {addable.length === 0 ? (
                <p className="text-label-sm text-foreground/70">{t('web.settings.workspaces.noOneToAdd')}</p>
              ) : (
                <div className="flex flex-wrap items-end gap-2 max-sm:flex-col max-sm:items-stretch">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <label htmlFor={`${id}-person`} className="text-label-sm">{t('web.settings.workspaces.person')}</label>
                    <select
                      id={`${id}-person`}
                      value={person}
                      disabled={busy}
                      onChange={event => setPerson(event.target.value)}
                      className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
                    >
                      <option value="">{t('web.settings.workspaces.choosePerson')}</option>
                      {addable.map(m => <option key={m.userId} value={m.userId}>{memberLabel(m, t('web.settings.members.unnamed'))}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${id}-role`} className="text-label-sm">{t('web.settings.workspaces.role')}</label>
                    <select
                      id={`${id}-role`}
                      value={addRole}
                      disabled={busy}
                      aria-describedby={onlyLooks ? `${id}-viewer-only` : undefined}
                      onChange={event => setRole(event.target.value as WorkspaceMemberRole)}
                      className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
                    >
                      {addRoles.map(option => <option key={option} value={option}>{t(MEMBER_ROLE_KEYS[option])}</option>)}
                    </select>
                  </div>
                  <PrimaryButton type="submit" disabled={!chosen || busy} aria-disabled={!chosen || busy}>
                    {busy ? t('web.settings.workspaces.adding') : t('web.settings.workspaces.add')}
                  </PrimaryButton>
                </div>
              )}
              {onlyLooks && <p id={`${id}-viewer-only`} className="text-label-sm text-foreground/70">{t('web.settings.workspaces.viewerOnlyHint')}</p>}
            </div>
          )}
          {notice && <Notice tone="info">{notice}</Notice>}
          <ProblemNotice problem={problem} />
        </div>
      ) : (
        <div role="tabpanel" id={`${id}-panel-secrets`} aria-labelledby={`${id}-tab-secrets`} className="flex flex-col gap-4" data-owner-tab="secrets">
          <SecretsPage scope={{ kind: 'workspace', workspaceId: ws.id }} onWorkspaceGone={onGone} />
        </div>
      )}
      {allowing?.closed && (
        <AllowDialog
          orgId={org.orgId}
          place={{ workspace: ws, person: { userId: allowing.userId, name: entryName(allowing) }, closed: allowing.closed, repositories: allowing.repositories ?? [], allowed: allowing.allowed ?? [] }}
          onClose={() => setAllowing(null)}
          onAllowed={(answer) => {
            put(withRights(allowing, answer))
            setProblem(null)
            setNotice(t(answer.closed ? 'web.settings.git.rights.allowedNotYet' : 'web.settings.git.rights.allowed', { person: entryName(allowing), workspace: ws.name }))
            setAllowing(null)
          }}
        />
      )}
    </SettingsDialog>
  )
}

const OWNER_TAB_KEYS: Record<OwnerTab, string> = {
  access: 'web.settings.workspaces.access',
  secrets: 'web.settings.workspaces.secrets',
}

/** The owner dialog's tabs (the ARIA tabs pattern: arrow keys, Home and End move between them). */
function OwnerTabs({ tab, onTab, name, idPrefix, disabled }: { tab: OwnerTab; onTab(tab: OwnerTab): void; name: string; idPrefix: string; disabled: boolean }) {
  const { t } = useTranslation()
  const tabs: OwnerTab[] = ['access', 'secrets']
  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null
    if (next === null) return
    event.preventDefault()
    onTab(tabs[next]!)
    document.getElementById(`${idPrefix}-tab-${tabs[next]}`)?.focus()
  }
  return (
    <div role="tablist" aria-label={t('web.settings.workspaces.tabsLabel', { name })} className="flex gap-1 border-b border-border">
      {tabs.map((option, index) => (
        <button
          key={option}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${option}`}
          aria-selected={tab === option}
          aria-controls={`${idPrefix}-panel-${option}`}
          tabIndex={tab === option ? 0 : -1}
          disabled={disabled}
          data-owner-tab-button={option}
          onClick={() => onTab(option)}
          onKeyDown={event => onKey(event, index)}
          className={`-mb-px border-b-2 px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${tab === option ? 'border-accent font-medium text-foreground' : 'border-transparent text-foreground/70 hover:text-foreground'}`}
        >
          {t(OWNER_TAB_KEYS[option])}
        </button>
      ))}
    </div>
  )
}

/** Transfer a workspace whose owner left to a member who may own one (organisation owner, admin or editor). */
function TransferDialog({ ws, onClose, onTransferred }: { ws: Workspace; onClose(): void; onTransferred(ws: Workspace, to: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [members, setMembers] = useState<Member[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  useEffect(() => {
    let live = true
    setLoadProblem(null)
    allMembers(org.orgId).then(
      (found) => { if (live) setMembers(transferCandidates(found, ws.owner.userId)) },
      (error: unknown) => { if (live) setLoadProblem(workspacesProblem(error)) },
    )
    return () => {
      live = false
    }
  }, [org.orgId, ws.owner.userId, round])

  const target = members?.find(m => m.userId === to)

  async function transfer() {
    if (!target || running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await platform.call('workspaces.transfer', { params: { orgId: org.orgId, workspaceId: ws.id }, body: { toUserId: target.userId } })
      onTransferred(answer.workspace, memberLabel(target, t('web.settings.members.unnamed')))
    } catch (error) {
      setProblem(workspacesProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="transfer-workspace"
      title={t('web.settings.workspaces.transferTitle', { name: ws.name })}
      description={<p>{t('web.settings.workspaces.transferDescription')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void transfer()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={!target || busy} aria-disabled={!target || busy}>
            {busy ? t('web.settings.workspaces.transferring') : t('web.settings.workspaces.transfer')}
          </PrimaryButton>
        </>
      }
    >
      {loadProblem && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={loadProblem} inline />
          <SecondaryButton onClick={() => setRound(r => r + 1)}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {!loadProblem && !members && <SettingsLoading />}
      {members && members.length === 0 && <p className="text-label-sm text-foreground/70">{t('web.settings.workspaces.transferNoOne')}</p>}
      {members && members.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-to`} className="text-label-sm font-medium">{t('web.settings.workspaces.transferTo')}</label>
          <select id={`${id}-to`} value={to} disabled={busy} onChange={event => setTo(event.target.value)} className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm">
            <option value="">{t('web.settings.workspaces.choosePerson')}</option>
            {members.map(m => <option key={m.userId} value={m.userId}>{memberLabel(m, t('web.settings.members.unnamed'))}</option>)}
          </select>
        </div>
      )}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
