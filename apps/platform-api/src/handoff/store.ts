/**
 * The `work_item_runs` rows of HND-02 (migrations 0059, 0062, 0395, 0406, 0455, 0467 and 0469): reading one run (with its items' keys, its
 * workspace's and repository's names, the requester's name, its steps, how it was tried out and the changes that were asked for), an item's active run and its history, and the answer of
 * every cloud run route. A cloud task's run (`startCloudTask`) has no item: its key is null and its title is the task's. The
 * run of a story does several items: `workItemId` is the first of them, `moreItems` (`work_item_run_items`) the others.
 * Every query runs in a transaction of the run's organisation (`withOrg`; the table has row-level security) and names
 * that organisation as well.
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_LEFT_LIMITS, workItemKey, type CloudRun, type CloudRunHeldBy, type CloudRunLeft, type CloudRunMode, type CloudRunStatus, type CloudRunStepModel, type CloudRunStepName, type CloudRunStepNumbers, type CloudRunStepReason, type CloudRunStepState, type CloudRunTry, type ModelWord, type RunVideoSettings, type WorkItemStatus } from '@nexgile/platform-client'
import { filmNote, filmOfTry, type TryFilmRow } from './films/store.ts'
import { runVideoSettingsOf } from './films/settings.ts'
import type { RunModels } from '../modules/ai-settings/model-words.ts'
import { replacedIn } from './models.ts'
import { shownSteps } from './steps-shown.ts'
import { isArchived, isReadOnly } from '../specs/authz.ts'

/** A step of a round (CWK-2), as `work_item_run_steps` has it. Times are Postgres's JSON of a timestamp. */
export interface StepRow {
  round: number
  step: CloudRunStepName
  state: CloudRunStepState
  reason: CloudRunStepReason | null
  startedAt: string | null
  endedAt: string | null
  activeSince: string | null
  seconds: number
  summary: string | null
  numbers: CloudRunStepNumbers
  costUsd: number
  /** CWK-7: which model did it, with what each cost. */
  models: StepModel[]
  /** The plan is on the item as a comment. */
  posted: boolean
  /** CWK-3, of the step of the second agent: what its checks left for the person, once the thread has reported. */
  left: CloudRunLeft | null
  /** Which of it, for which pull request, that pull request says. */
  toldKey: string | null
}

/** A model that did a part of a step, as `work_item_run_steps.models` has it. */
export type StepModel = Omit<CloudRunStepModel, 'costUsd'> & { costUsd: number }

/** The last try of a round in the running application (CWK-4), as `work_item_run_tries` has it. */
export interface TryRow extends Omit<CloudRunTry, 'film'> {
  /** CWK-5: its film. */
  film: TryFilmRow | null
  /** The test cases of its lines have their results, or it was found that there is nothing to keep. */
  recorded: boolean
  /** Which try, of which pull request, the pull request's first lines tell. */
  toldKey: string | null
}

/** What a person asked to be changed, which began `round`. */
export interface ChangeRow {
  round: number
  text: string
  askedBy: string | null
  askedByName: string | null
  at: string
}

export interface RunRow {
  id: string
  orgId: string
  projectId: string
  /** Null for a cloud task's run (`startCloudTask` without a work item). */
  workItemId: string | null
  projectKey: string
  itemNumber: number | null
  /** The status of its (first) item now; null for a cloud task's run. */
  itemStatus: WorkItemStatus | null
  /** The further items it does (a story's run), in their order. */
  moreItems: Array<{ id: string; key: string }>
  storyId: string | null
  storyTitle: string | null
  /** The keys of items outside the run that it is `queued` for; none: it has a dispatch job. */
  waitsFor: string[]
  /** When the last of them was done; null: it never waited, or still does. */
  releasedAt: Date | null
  /** The limit of the organisation that it waits for, while it is `queued`. */
  heldBy: CloudRunHeldBy | null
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
  /** Who may read its code may be anybody. */
  isRepositoryPublic: boolean
  repositoryDefaultBranch: string | null
  baseBranch: string | null
  requestedBy: string | null
  requestedByName: string | null
  source: 'person' | 'automation'
  automationRunId: string | null
  budgetUsd: number
  mode: CloudRunMode
  /** CWK-7: the word it works by, and what that stood for when its round began (null: it names no model). */
  model: ModelWord
  models: RunModels | null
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
  /** CWK-6: the label on the item that started it, and who put it on. */
  startedByLabel: { label: string; byName: string | null } | null
  /** The pass it is in: 1, and one more for each change that a person asked for. */
  round: number
  /** Round by round, each in the order of the steps; none: a run without steps. */
  steps: StepRow[]
  changes: ChangeRow[]
  /** Round by round; none for a round that was not tried out. */
  tries: TryRow[]
  /** When its last report of steps was made. */
  stepsAt: Date | null
  /** What its project says of the videos of its runs. */
  videos: RunVideoSettings
}

/** When the round it is in was asked for. */
export const roundAskedAt = (r: Pick<RunRow, 'createdAt' | 'round' | 'changes'>): Date => {
  const change = r.round > 1 ? r.changes.find((c) => c.round === r.round) : undefined
  return change ? new Date(change.at) : r.createdAt
}
/** When that round began: its thread's start, or the change. */
export const roundStartedAt = (r: Pick<RunRow, 'createdAt' | 'startedAt' | 'round' | 'changes'>): Date => (r.round > 1 ? roundAskedAt(r) : (r.startedAt ?? r.createdAt))
/** How the round it is in was tried out last. */
export const tryOfRound = (r: Pick<RunRow, 'round' | 'tries'>): TryRow | undefined => r.tries.find((t) => t.round === r.round)
/** Said to the person when the round changed code and no test ran: a run that is "done" says nothing of what worked before. */
export const NO_TEST_RAN = 'No test ran for this change, so nothing shows whether it broke something that worked before. Look at what it touches before you merge.'
/** What the checks of the round it is in left for the person, and that no test ran; null while that round is worked on, and when nothing is left. */
export function leftOfRound(r: Pick<RunRow, 'round' | 'steps'>): CloudRunLeft | null {
  const steps = new Map(stepsOfRound(r).map((s) => [s.step, s]))
  const [check, build, tests] = [steps.get('check'), steps.get('build'), steps.get('tests')]
  if (check?.state === 'waits' || check?.state === 'running') return null
  const left = check?.left ? { ...check.left, at: new Date(check.left.at).toISOString() } : null
  if (build?.state !== 'done' || tests?.state !== 'not_possible' || tests.reason !== 'no_tests' || !tests.endedAt) return left
  const { lines, more = 0, ...of } = left ?? { at: new Date(tests.endedAt).toISOString(), lines: [] }
  const hasRoom = lines.length < CLOUD_RUN_LEFT_LIMITS.lines
  const all = { ...of, lines: hasRoom ? [...lines, { weight: 'note' as const, text: NO_TEST_RAN }] : lines }
  return more > 0 || !hasRoom ? { ...all, more: more + (hasRoom ? 0 : 1) } : all
}
/** The steps of the round it is in. */
export const stepsOfRound = (r: Pick<RunRow, 'round' | 'steps'>): StepRow[] => r.steps.filter((s) => s.round === r.round)

export const ACTIVE_RUN_STATUSES = ['queued', 'starting', 'running', 'needs_you'] as const satisfies readonly CloudRunStatus[]
export type ActiveRunStatus = (typeof ACTIVE_RUN_STATUSES)[number]
export const isFinal = (status: CloudRunStatus): boolean => !(ACTIVE_RUN_STATUSES as readonly string[]).includes(status)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: string): boolean => UUID.test(s)

type StoredRun = Omit<RunRow, 'videos'> & { projectSettings: unknown }

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.id, r.org_id as "orgId", r.project_id as "projectId", r.work_item_id as "workItemId", p.key as "projectKey", w.number as "itemNumber",
  r.workspace_id as "workspaceId", case when ws.state = 'deleted' or ws.deleted_at is not null then null else ws.name end as "workspaceName",
  r.repository_id as "repositoryId", case when g.removed_at is null then g.full_name else null end as repository,
  coalesce(not g.private, true) as "isRepositoryPublic", p.settings as "projectSettings", g.default_branch as "repositoryDefaultBranch", r.base_branch as "baseBranch",
  r.requested_by as "requestedBy", u.display_name as "requestedByName", r.source, r.automation_run_id as "automationRunId",
  r.budget_usd::float8 as "budgetUsd", r.mode, r.model_word as model, r.models, r.open_pull_request as "openPullRequest", r.forced_waits as "forcedWaits", r.status,
  r.status_sync as "statusSync", r.thread_state as "threadState", r.thread_id as "threadId", r.runner_project_id as "runnerProjectId",
  r.branch, r.pr_url as "prUrl", r.spent_usd::float8 as "spentUsd", r.last_event_at as "lastEventAt", r.sync_key as "syncKey",
  r.error_code as "errorCode", r.error_message as "errorMessage", r.created_at as "createdAt", r.started_at as "startedAt",
  r.finished_at as "finishedAt", r.updated_at as "updatedAt", r.task_title as "taskTitle", r.enabled_source_slugs as "enabledSourceSlugs",
  r.story_id as "storyId", r.story_title as "storyTitle", r.waits_for as "waitsFor", r.released_at as "releasedAt", r.held_by as "heldBy",
  (select coalesce(json_agg(json_build_object('id', x.id, 'key', p.key || '-' || x.number) order by m.position), '[]'::json)
   from work_item_run_items m join work_items x on x.id = m.item_id and x.org_id = m.org_id where m.org_id = r.org_id and m.run_id = r.id) as "moreItems",
  (select json_build_object('label', l.label, 'byName', left(lu.display_name, 200)) from work_item_label_starts l left join users lu on lu.id = l.asked_by and lu.deleted_at is null
   where l.org_id = r.org_id and l.run_id = r.automation_run_id limit 1) as "startedByLabel",
  w.status as "itemStatus", r.round, r.steps_at as "stepsAt",
  (select coalesce(json_agg(json_build_object('round', s.round, 'step', s.step, 'state', s.state, 'reason', s.reason, 'startedAt', s.started_at, 'endedAt', s.ended_at,
      'activeSince', s.active_since, 'seconds', s.seconds, 'summary', s.summary, 'numbers', s.numbers, 'costUsd', s.cost_usd::float8, 'models', s.models, 'posted', s.posted_at is not null, 'left', s.left_over, 'toldKey', s.told_key)
      order by s.round, array_position(array['plan', 'build', 'check', 'tests', 'try', 'pull_request'], s.step)), '[]'::json)
   from work_item_run_steps s where s.org_id = r.org_id and s.run_id = r.id) as steps,
  (select coalesce(json_agg(json_build_object('round', t.round, 'time', t.time, 'state', t.state, 'kind', t.kind, 'why', t.why, 'lines', t.lines, 'extras', t.extras, 'phone', t.phone,
      'refused', t.refused, 'recordingSeconds', t.recording_seconds, 'at', t.tried_at, 'recorded', t.recorded_at is not null, 'toldKey', t.told_key, 'film', ${filmOfTry(tx)}) order by t.round), '[]'::json)
   from work_item_run_tries t where t.org_id = r.org_id and t.run_id = r.id) as tries,
  (select coalesce(json_agg(json_build_object('round', c.round, 'text', c.text, 'askedBy', c.asked_by, 'askedByName', cu.display_name, 'at', c.created_at) order by c.round), '[]'::json)
   from work_item_run_changes c left join users cu on cu.id = c.asked_by where c.org_id = r.org_id and c.run_id = r.id) as changes`

const FROM = (tx: OrgTx) => tx.fragment`
  work_item_runs r
  left join work_items w on w.id = r.work_item_id and w.org_id = r.org_id
  join spec_projects p on p.id = r.project_id and p.org_id = r.org_id
  left join workspaces ws on ws.id = r.workspace_id and ws.org_id = r.org_id
  left join repositories g on g.id = r.repository_id and g.org_id = r.org_id
  left join users u on u.id = r.requested_by`

function normalise({ projectSettings, ...r }: StoredRun): RunRow {
  return { ...r, forcedWaits: r.forcedWaits ?? [], waitsFor: r.waitsFor ?? [], videos: runVideoSettingsOf(projectSettings) }
}

/** The run, or null; `lock` takes its row (`for update`) until the transaction ends. */
export async function readRun(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<RunRow | null> {
  if (!isUuid(id)) return null
  if (opts.lock) {
    const locked = await tx.named('handoff.runs.lock')<{ id: string }>`select id from work_item_runs where id = ${id} and org_id = ${tx.orgId} for update`
    if (!locked[0]) return null
  }
  const rows = await tx.named('handoff.runs.get')<StoredRun>`select ${COLUMNS(tx)} from ${FROM(tx)} where r.id = ${id} and r.org_id = ${tx.orgId}`
  return rows[0] ? normalise(rows[0]) : null
}

/** That a run does the item, as its first or as one of the others of its story. */
const doesItem = (tx: OrgTx, itemId: string) => tx.fragment`(r.work_item_id = ${itemId} or r.id in (select m.run_id from work_item_run_items m where m.org_id = ${tx.orgId} and m.item_id = ${itemId}))`

/** The item's run that is not final, or null (the hand-off lock and the partial unique index allow one). */
export async function activeRunOfItem(tx: OrgTx, itemId: string): Promise<RunRow | null> {
  const rows = await tx.named('handoff.runs.active_of_item')<StoredRun>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and ${doesItem(tx, itemId)} and r.status in ('queued', 'starting', 'running', 'needs_you')
    order by r.created_at, r.id limit 1`
  return rows[0] ? normalise(rows[0]) : null
}

/** The runs of a project that are not final, oldest first. */
export async function activeRunsOfProject(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('handoff.runs.active_of_project')<{ id: string }>`
    select id from work_item_runs where org_id = ${tx.orgId} and project_id = ${projectId} and status in ('queued', 'starting', 'running', 'needs_you')
    order by created_at, id`
  return rows.map((r) => r.id)
}

/** Why no run may work in the project, and none writes anything into it: it is archived, or its system was switched off (RPL-9). */
export async function closedToRuns(tx: OrgTx, projectId: string): Promise<'project_archived' | 'project_read_only' | null> {
  if (await isArchived(tx, projectId)) return 'project_archived'
  return (await isReadOnly(tx, projectId)) ? 'project_read_only' : null
}

/** The item's runs, newest first. */
export async function listRunsOfItem(tx: OrgTx, itemId: string, limit: number): Promise<RunRow[]> {
  const rows = await tx.named('handoff.runs.list_of_item')<StoredRun>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and ${doesItem(tx, itemId)}
    order by r.created_at desc, r.id desc limit ${Math.max(1, Math.min(100, Math.trunc(limit)))}`
  return rows.map(normalise)
}

/** The run's item key (`NEX-12`); null for a cloud task's run. */
export const itemKeyOf = (r: Pick<RunRow, 'projectKey' | 'itemNumber'>): string | null => (r.itemNumber === null ? null : workItemKey(r.projectKey, r.itemNumber))

/** The keys of every item the run does, the first one first; none for a cloud task. */
export const itemKeysOf = (r: Pick<RunRow, 'projectKey' | 'itemNumber' | 'moreItems'>): string[] => {
  const first = itemKeyOf(r)
  return first === null ? [] : [first, ...r.moreItems.map((item) => item.key)]
}
/** Their ids. */
export const itemIdsOf = (r: Pick<RunRow, 'workItemId' | 'moreItems'>): string[] => (r.workItemId === null ? [] : [r.workItemId, ...r.moreItems.map((item) => item.id)])

/** The SPC-10 actor of a run's changes to its item: the run acting for the person who asked. */
export function runActor(run: Pick<RunRow, 'id' | 'requestedBy'>): { userId: string; source: 'agent'; sourceRef: string } | null {
  return run.requestedBy ? { userId: run.requestedBy, source: 'agent', sourceRef: `cloud-run:${run.id}` } : null
}

/** The runs of a spec's items that have not ended, oldest first. */
export async function activeRunsOfSpec(tx: OrgTx, specId: string): Promise<RunRow[]> {
  const rows = await tx.named('handoff.runs.active_of_spec')<StoredRun>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and w.spec_id = ${specId} and r.status in ('queued', 'starting', 'running', 'needs_you')
    order by r.created_at, r.id limit 1000`
  return rows.map(normalise)
}

/** The project's runs that are `queued` until other work is done, oldest first. */
export async function waitingRuns(tx: OrgTx, projectId: string): Promise<RunRow[]> {
  const rows = await tx.named('handoff.runs.waiting')<StoredRun>`
    select ${COLUMNS(tx)} from ${FROM(tx)}
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.status = 'queued' and r.waits_for <> '{}'
    order by r.created_at, r.id`
  return rows.map(normalise)
}

/** The organisation's runs that start when there is room, oldest first. */
export async function heldRuns(tx: OrgTx, limit: number): Promise<string[]> {
  const rows = await tx.named('handoff.runs.held')<{ id: string }>`
    select id from work_item_runs where org_id = ${tx.orgId} and status = 'queued' and held_by is not null order by created_at, id limit ${limit}`
  return rows.map((r) => r.id)
}

/** How many of them there are. */
export async function heldCount(tx: OrgTx): Promise<number> {
  const rows = await tx.named('handoff.runs.held_count')<{ n: number }>`
    select count(*)::int as n from work_item_runs where org_id = ${tx.orgId} and status = 'queued' and held_by is not null`
  return rows[0]!.n
}

/** A cloud task's prompt while its thread does not have it yet (null once the run is running or final). */
export async function readTaskPrompt(tx: OrgTx, id: string): Promise<string | null> {
  const rows = await tx.named('handoff.runs.task_prompt')<{ prompt: string | null }>`select task_prompt as prompt from work_item_runs where id = ${id} and org_id = ${tx.orgId}`
  return rows[0]?.prompt ?? null
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

/** What somebody may see of a run, and do with it. */
export interface RunView {
  /** They can open its workspace, and so its thread. */
  mayOpen: boolean
  /** They may change the project's work items, so they see what the run costs. */
  seesCosts: boolean
  /** Nobody entered a price for the model that does this run. */
  hasNoPrice: boolean
  /** CWK-2: the steps are on here. */
  steps: boolean
  /** `mayAskForChange` of changes.ts. */
  mayAsk: boolean
  /** `mayTryNow` of try-now.ts. */
  mayTryNow: boolean
  now: number
}

/** A run as the API answers it to somebody. */
export function runJson(r: RunRow, view: RunView): CloudRun {
  return {
    id: r.id,
    workItemId: r.workItemId,
    itemKey: itemKeyOf(r),
    taskTitle: r.taskTitle,
    story: r.storyId === null ? null : { id: r.storyId, title: r.storyTitle ?? r.storyId },
    itemKeys: itemKeysOf(r),
    waitsFor: r.waitsFor,
    heldBy: r.status === 'queued' ? r.heldBy : null,
    projectId: r.projectId,
    workspaceId: r.workspaceId,
    workspaceName: r.workspaceName,
    mayOpen: view.mayOpen,
    repositoryId: r.repositoryId,
    repository: r.repository,
    baseBranch: r.baseBranch,
    requestedBy: r.requestedBy,
    requestedByName: r.requestedBy ? (r.requestedByName ? r.requestedByName.slice(0, 200) : null) : null,
    source: r.source,
    automationRunId: r.automationRunId,
    startedByLabel: r.startedByLabel,
    budgetUsd: r.budgetUsd,
    mode: r.mode,
    model: r.model,
    replacedModels: replacedIn(r.models),
    status: r.status,
    statusSync: r.statusSync,
    threadState: r.threadState,
    threadId: r.threadId,
    runnerProjectId: r.runnerProjectId,
    branch: r.branch,
    prUrl: r.prUrl,
    spentUsd: view.seesCosts ? r.spentUsd : null,
    seesCosts: view.seesCosts,
    ...(view.seesCosts && view.hasNoPrice ? { hasNoPrice: true as const } : {}),
    round: r.round,
    steps: view.steps ? shownSteps(r, view) : [],
    tries: view.steps
      ? r.tries.map(({ recorded: _recorded, toldKey: _toldKey, film, at, ...told }) => ({ ...told, film: filmNote(film, { at, isFilmed: told.recordingSeconds !== null }, r.videos, view.now), at: new Date(at).toISOString() }))
      : [],
    left: view.steps ? leftOfRound(r) : null,
    changes: view.steps ? r.changes.map((c) => ({ round: c.round, text: c.text, askedBy: c.askedBy, askedByName: c.askedBy ? (c.askedByName?.slice(0, 200) ?? null) : null, at: new Date(c.at).toISOString() })) : [],
    mayAskForChange: view.steps && view.mayAsk,
    mayTryNow: view.mayTryNow,
    errorCode: r.errorCode,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt.toISOString(),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.finishedAt),
    updatedAt: r.updatedAt.toISOString(),
  }
}
