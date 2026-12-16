/**
 * The Agents home, `/o/:orgSlug/agents` (WEB-04 step 2): the organisation's workspaces the person may see, grouped
 * "Yours", "Shared with you" and "Other workspaces in this organisation" (admins only), newest activity first, with
 * name, repositories, state, owner and last activity, and the actions of `agents-model.ts`. A table on wide screens,
 * cards under 768 px (the same rows). The list comes from `workspaces-store.ts` (its polling rules are there).
 *
 * Names other people chose (workspace, owner, repositories) are React text, cut by `nameProps`, never HTML.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { canCreateWorkspace, groupWorkspaces, newWorkspacePath, takeGoneNotice, usagePath, workspaceActions, workspacePath, type WorkspaceAction } from './agents-model'
import { DeleteWorkspaceDialog } from './DeleteWorkspaceDialog'
import { relativeTime } from './relative-time'
import { WORKSPACE_STATE_KEYS, workspaceErrorKey, workspaceReasonKey } from './state-labels'
import { useWorkspaces, type AgentsClient } from './workspaces-store'

const GROUP_KEYS = {
  yours: 'cloud.agents.group.yours',
  shared: 'cloud.agents.group.shared',
  other: 'cloud.agents.group.other',
} as const

const ACTION_KEYS: Record<WorkspaceAction, string> = {
  open: 'cloud.agents.action.open',
  start: 'cloud.agents.action.start',
  stop: 'cloud.agents.action.stop',
  delete: 'cloud.agents.action.delete',
}

const ROLE_KEYS = {
  editor: 'cloud.agents.role.editor',
  viewer: 'cloud.agents.role.viewer',
} as const

/** The New workspace button: hidden without `workspace.create`, disabled while OPS-16's flag is off. */
export function NewWorkspaceButton({ orgSlug, enabled }: { orgSlug: string; enabled: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-start gap-1">
      <PrimaryButton
        disabled={!enabled}
        aria-disabled={!enabled}
        aria-describedby={enabled ? undefined : 'new-workspace-disabled'}
        onClick={() => navigateShell(newWorkspacePath(orgSlug))}
      >
        {t('cloud.agents.newWorkspace')}
      </PrimaryButton>
      {!enabled && <p id="new-workspace-disabled" className="text-label-sm text-foreground/60">{t('web.flags.disabled')}</p>}
    </div>
  )
}

export function ProblemNotice({ problem, orgSlug }: { problem: AgentsProblem; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <Notice>
      {t(problem.key, problem.values)}
      {problem.usageLink && (
        <>
          {' '}
          <a href={usagePath(orgSlug)} onClick={(event) => { event.preventDefault(); navigateShell(usagePath(orgSlug)) }} className="underline">
            {t('cloud.agents.quota.usageLink')}
          </a>
        </>
      )}
    </Notice>
  )
}

function StateBadge({ ws }: { ws: Workspace }) {
  const { t } = useTranslation()
  const reason = ws.state === 'failed' ? workspaceErrorKey(ws.stateReason) : workspaceReasonKey(ws.state, ws.stateReason)
  return (
    <div className="flex flex-col gap-0.5">
      <span className="inline-flex w-fit items-center rounded-full border border-border px-2 py-0.5 text-label-sm" data-state={ws.state}>
        {t(WORKSPACE_STATE_KEYS[ws.state])}
      </span>
      {reason && <span className="text-label-sm text-foreground/60">{t(reason)}</span>}
    </div>
  )
}

interface RowProps {
  ws: Workspace
  orgSlug: string
  orgId: string
  now: number
  busy: boolean
  onAction(ws: Workspace, action: WorkspaceAction): void
}

function WorkspaceRow({ ws, orgSlug, now, busy, onAction }: RowProps) {
  const { t, i18n } = useTranslation()
  const nameId = `ws-${ws.id}-name`
  const last = ws.lastActiveAt ? relativeTime(ws.lastActiveAt, now, i18n.language) : null
  const owner = ws.owner.displayName ?? t('cloud.agents.ownerUnknown')
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-1'
  return (
    <tr className="border-t border-border max-md:block max-md:rounded-md max-md:border max-md:p-3 max-md:mb-3" data-workspace-id={ws.id}>
      <th scope="row" className={`${cell} text-left font-medium`}>
        <span id={nameId} className="break-words" {...nameProps(ws.name)} />
        {(ws.myAccess === 'editor' || ws.myAccess === 'viewer') && (
          <span className="ml-2 rounded-full bg-foreground/5 px-2 py-0.5 text-label-sm font-normal">{t(ROLE_KEYS[ws.myAccess])}</span>
        )}
      </th>
      <td className={cell}>
        <span className="sr-only md:hidden">{t('cloud.agents.column.repositories')}: </span>
        <ul className="flex flex-col gap-0.5">
          {ws.repositories.map(repo => (
            <li key={repo.id} className="break-all font-mono text-label-sm">
              <span {...nameProps(repo.fullName)} />
              {repo.removed && <span className="ml-1 font-sans text-foreground/60">{t('cloud.agents.repositoryRemoved')}</span>}
            </li>
          ))}
        </ul>
      </td>
      <td className={cell}><StateBadge ws={ws} /></td>
      <td className={cell}>
        <span className="md:hidden text-foreground/60">{t('cloud.agents.column.owner')}: </span>
        <span {...nameProps(owner)} />
        {ws.owner.left && <span className="ml-1 text-label-sm text-foreground/60">{t('cloud.agents.ownerLeft')}</span>}
      </td>
      <td className={`${cell} text-label-sm text-foreground/70`}>
        <span className="md:hidden">{t('cloud.agents.column.lastActive')}: </span>
        {last ?? t('cloud.agents.neverActive')}
      </td>
      <td className={cell}>
        <div className="flex flex-wrap gap-2">
          {workspaceActions(ws).map(action => {
            const Button = action === 'open' ? PrimaryButton : SecondaryButton
            return (
              <Button
                key={action}
                disabled={busy}
                aria-describedby={nameId}
                onClick={() => (action === 'open' ? navigateShell(workspacePath(orgSlug, ws.id)) : onAction(ws, action))}
              >
                {t(ACTION_KEYS[action])}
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
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  return (
    <section className="flex flex-col gap-2" aria-labelledby={`group-${group}`} data-group={group}>
      <h2 id={`group-${group}`} className="text-label-lg font-semibold">{title}</h2>
      <table className="w-full border-collapse max-md:block">
        <thead className="max-md:sr-only">
          <tr>
            <th scope="col" className={head}>{t('cloud.agents.column.name')}</th>
            <th scope="col" className={head}>{t('cloud.agents.column.repositories')}</th>
            <th scope="col" className={head}>{t('cloud.agents.column.state')}</th>
            <th scope="col" className={head}>{t('cloud.agents.column.owner')}</th>
            <th scope="col" className={head}>{t('cloud.agents.column.lastActive')}</th>
            <th scope="col" className={head}><span className="sr-only">{t('cloud.agents.column.actions')}</span></th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {items.map(ws => <WorkspaceRow key={ws.id} ws={ws} busy={rest.busyId === ws.id} orgSlug={rest.orgSlug} orgId={rest.orgId} now={rest.now} onAction={rest.onAction} />)}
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
  const { status, items, retrying, error, store } = useWorkspaces(org.orgId)
  const createOn = useFlag('cloud.workspace.create', org.orgId)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [deleting, setDeleting] = useState<Workspace | null>(null)
  // WEB-05: the workspace page sends the person here when its workspace was deleted
  const [goneNotice] = useState(() => takeGoneNotice())
  const mayCreate = canCreateWorkspace(org.role)
  const groups = groupWorkspaces(items)
  const now = Date.now()
  const listProblem = status === 'error' ? agentsProblem(error) : null

  async function act(ws: Workspace, action: WorkspaceAction) {
    if (action === 'delete') {
      setDeleting(ws)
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

  const tableProps = { orgSlug: org.slug, orgId: org.orgId, now, busyId, onAction: (ws: Workspace, action: WorkspaceAction) => void act(ws, action) }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-10 font-sans text-foreground">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('cloud.agents.title')}</h1>
          <p className="text-label-sm text-foreground/70">{t(org.personal ? 'cloud.agents.descriptionPersonal' : 'cloud.agents.description')}</p>
        </div>
        {mayCreate && items.length > 0 && <NewWorkspaceButton orgSlug={org.slug} enabled={createOn} />}
      </div>
      {goneNotice && <div role="status"><Notice>{t('cloud.workspace.gone')}</Notice></div>}
      {retrying && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.agents.retrying')}</p>}
      {problem && <ProblemNotice problem={problem} orgSlug={org.slug} />}
      {status === 'loading' && <p role="status" className="text-label-sm text-foreground/70">{t('cloud.agents.loading')}</p>}
      {listProblem && !listProblem.silent && (
        <div className="flex flex-col items-start gap-2">
          <ProblemNotice problem={listProblem} orgSlug={org.slug} />
          <SecondaryButton onClick={() => void store.refresh()}>{t('cloud.common.retry')}</SecondaryButton>
        </div>
      )}
      {status === 'ready' && items.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6">
          <h2 className="text-label-lg font-semibold">{t('cloud.agents.empty.title')}</h2>
          <p className="text-label-sm text-foreground/70">{mayCreate ? t('cloud.agents.empty.description') : t('cloud.agents.empty.descriptionNoCreate')}</p>
          {mayCreate && <NewWorkspaceButton orgSlug={org.slug} enabled={createOn} />}
        </div>
      )}
      <WorkspaceTable group="yours" title={t(GROUP_KEYS.yours)} items={groups.yours} {...tableProps} />
      <WorkspaceTable group="shared" title={t(GROUP_KEYS.shared)} items={groups.shared} {...tableProps} />
      <WorkspaceTable group="other" title={t(GROUP_KEYS.other)} items={groups.other} {...tableProps} />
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
  )
}
