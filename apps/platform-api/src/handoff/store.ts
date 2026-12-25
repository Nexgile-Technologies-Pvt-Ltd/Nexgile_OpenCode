/**
 * The `work_item_runs` rows of HND-02 (migrations 0059 and 0062): reading one run (with its item's key, its workspace's
 * and repository's names and the requester's name), an item's active run and its history, and the answer of every
 * cloud run route. A cloud task's run (`startCloudTask`) has no item: its key is null and its title is the task's.
 * Every query runs in a transaction of the run's organisation (`withOrg`; the table has row-level security) and names
 * that organisation as well.
 */
import type { OrgTx } from '@nexgile/db'
import { workItemKey, type CloudRun, type CloudRunMode, type CloudRunStatus } from '@nexgile/platform-client'

export interface RunRow {
  id: string
  orgId: string
  projectId: string
  /** Null for a cloud task's run (`startCloudTask` without a work item). */
  workItemId: string | null
  projectKey: string
  itemNumber: number | null
  /** A cloud task's title (its prompt's first line); null for a work item's run. */
  taskTitle: string | null
  /** The only sources its thread's session may use; null: the session's default. */
  enabledSourceSlugs: string[] | null
  workspaceId: string
  /** Null once the workspace is deleted. */
  workspaceName: string | null
  repositoryId: string
  /** `owner/name`; null once the repository was removed. */
  repository: string | null
  repositoryDefaultBranch: string | null
  baseBranch: string | null
  requestedBy: string | null
  requestedByName: string | null
  source: 'person' | 'automation'
  automationRunId: string | null
  budgetUsd: number
  mode: CloudRunMode
  openPullRequest: boolean
  forcedWaits: string[]
  status: CloudRunStatus
  statusSync: 'on' | 'off'
  threadState: string | null
  threadId: string | null
  runnerProjectId: string | null
  branch: string | null
  prUrl: string | null
  spentUsd: number | null
  lastEventAt: Date | null
  syncKey: string | null
  errorCode: string | null
  errorMessage: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  updatedAt: Date
}

export const ACTIVE_RUN_STATUSES = ['queued', 'starting', 'running', 'needs_you'] as const satisfies readonly CloudRunStatus[]
export const isFinal = (status: CloudRunStatus): boolean => !(ACTIVE_RUN_STATUSES as readonly string[]).includes(status)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: string): boolean => UUID.test(s)

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, r.org_id as "orgId", r.project_id as "projectId", r.work_item_id as "workItemId", p.key as "projectKey", w.number as "itemNumber",
  r.workspace_id as "workspaceId", case when ws.state = 'deleted' or ws.deleted_at is not null then null else ws.name end as "workspaceName",
  r.repository_id as "repositoryId", case when g.removed_at is null then g.full_name else null end as repository,
  g.default_branch as "repositoryDefaultBranch", r.base_branch as "baseBranch",
  r.requested_by as "requestedBy", u.display_name as "requestedByName", r.source, r.automation_run_id as "automationRunId",
  r.budget_usd::float8 as "budgetUsd", r.mode, r.open_pull_request as "openPullRequest", r.forced_waits as "forcedWaits", r.status,
  r.status_sync as "statusSync", r.thread_state as "threadState", r.thread_id as "threadId", r.runner_project_id as "runnerProjectId",
  r.branch, r.pr_url as "prUrl", r.spent_usd::float8 as "spentUsd", r.last_event_at as "lastEventAt", r.sync_key as "syncKey",
  r.error_code as "errorCode", r.error_message as "errorMessage", r.created_at as "createdAt", r.started_at as "startedAt",
  r.finished_at as "finishedAt", r.updated_at as "updatedAt", r.task_title as "taskTitle", r.enabled_source_slugs as "enabledSourceSlugs"`

const FROM = (tx: OrgTx) => tx.fragment`
  work_item_runs r
  left join work_items w on w.id = r.work_item_id and w.org_id = r.org_id
  join spec_projects p on p.id = r.project_id and p.org_id = r.org_id
  left join workspaces ws on ws.id = r.workspace_id and ws.org_id = r.org_id
  left join repositories g on g.id = r.repository_id and g.org_id = r.org_id
  left join users u on u.id = r.requested_by`

function normalise(r: RunRow): RunRow {
  return { ...r, forcedWaits: r.forcedWaits ?? [] }
}

/** The run, or null; `lock` takes its row (`for update`) until the transaction ends. */
export async function readRun(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<RunRow | null> {
  if (!isUuid(id)) return null
  if (opts.lock) {
    const locked = await tx.named('handoff.runs.lock')<{ id: string }>`select id from work_item_runs where id = ${id} and org_id = ${tx.orgId} for update`
    if (!locked[0]) return null
  }
  const rows = await tx.named('handoff.runs.get')<RunRow>`select ${COLUMNS(tx)} from ${FROM(tx)} where r.id = ${id} and r.org_id = ${tx.orgId}`
  return rows[0] ? normalise(rows[0]) : null
}

/** The item's run that is not final, or null (the partial unique index allows one). */
export async function activeRunOfItem(tx: OrgTx, itemId: string): Promise<RunRow | null> {
  const rows = await tx.named('handoff.runs.active_of_item')<RunRow>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and r.work_item_id = ${itemId} and r.status in ('queued', 'starting', 'running', 'needs_you')`
  return rows[0] ? normalise(rows[0]) : null
}

/** The item's runs, newest first. */
export async function listRunsOfItem(tx: OrgTx, itemId: string, limit: number): Promise<RunRow[]> {
  const rows = await tx.named('handoff.runs.list_of_item')<RunRow>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and r.work_item_id = ${itemId}
    order by r.created_at desc, r.id desc limit ${Math.max(1, Math.min(100, Math.trunc(limit)))}`
  return rows.map(normalise)
}

/** The run's item key (`NEX-12`); null for a cloud task's run. */
export const itemKeyOf = (r: Pick<RunRow, 'projectKey' | 'itemNumber'>): string | null => (r.itemNumber === null ? null : workItemKey(r.projectKey, r.itemNumber))

/** A cloud task's prompt while its thread does not have it yet (null once the run is running or final). */
export async function readTaskPrompt(tx: OrgTx, id: string): Promise<string | null> {
  const rows = await tx.named('handoff.runs.task_prompt')<{ prompt: string | null }>`select task_prompt as prompt from work_item_runs where id = ${id} and org_id = ${tx.orgId}`
  return rows[0]?.prompt ?? null
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

/** A run as the API answers it. `mayOpen`: whether the person who asks can open its workspace, and so its thread. */
export function runJson(r: RunRow, mayOpen: boolean): CloudRun {
  return {
    id: r.id,
    workItemId: r.workItemId,
    itemKey: itemKeyOf(r),
    taskTitle: r.taskTitle,
    projectId: r.projectId,
    workspaceId: r.workspaceId,
    workspaceName: r.workspaceName,
    mayOpen,
    repositoryId: r.repositoryId,
    repository: r.repository,
    baseBranch: r.baseBranch,
    requestedBy: r.requestedBy,
    requestedByName: r.requestedBy ? (r.requestedByName ? r.requestedByName.slice(0, 200) : null) : null,
    source: r.source,
    automationRunId: r.automationRunId,
    budgetUsd: r.budgetUsd,
    mode: r.mode,
    status: r.status,
    statusSync: r.statusSync,
    threadState: r.threadState,
    threadId: r.threadId,
    runnerProjectId: r.runnerProjectId,
    branch: r.branch,
    prUrl: r.prUrl,
    spentUsd: r.spentUsd,
    errorCode: r.errorCode,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt.toISOString(),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
    updatedAt: r.updatedAt.toISOString(),
  }
}
