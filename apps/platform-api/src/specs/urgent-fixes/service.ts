/**
 * Urgent fixes (IMP-5): recording one, changing its debt, and closing it. The routes call these with a person
 * (`routes.ts`); the webhook's job records what a label asks for (`pull-request.ts`).
 *
 * - **Recorded.** One line of text, a pull request when there is one, and who owes the spec. In one transaction it makes
 *   a work item of the type Bug with the label `urgent`, assigned to that person and linked to the pull request (or it
 *   marks the work item the person named: label, priority, and the assignee when it has none), and the debt: due the
 *   project's number of working days after today (`addWorkingDays`, Monday to Friday, UTC days). Two recordings of a
 *   project wait for each other (`lockProjectFixes`), so a pull request or a work item is recorded once and the
 *   project's own limit of open debts holds.
 * - **Closed.** As done, when no draft is being written, every suggestion of the draft is decided, and a test case, a
 *   test file of the pull request or the reason why there is no test is named; without a draft a note says where the
 *   spec was written. Or as withdrawn, with a note: it was no urgent fix.
 * - Every change takes the version it was made on (409 `version_conflict`) and writes `specs.urgent_fix.*` with ids,
 *   fields and codes, never the text, the reason or the note.
 */
import type { OrgTx } from '@nexgile/db'
import {
  parsePullRequestUrl,
  WORK_ITEM_LIMITS,
  type CloseUrgentFixBody,
  type CreateUrgentFixBody,
  type UpdateUrgentFixBody,
  type UrgentFixSettings,
} from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import { ApiError } from '../../http/errors.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { AppDeps } from '../../http/deps.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import { readItem, type WorkItemRow } from '../work-items/records.ts'
import { addLink, createWorkItem, setByTicket, updateWorkItem, type WorkItemActor, type WorkItemsContext } from '../work-items/service.ts'
import { mayOwn, projectActionsOf } from './access.ts'
import { countFixes, dayOf, isBlocked, lockFix, lockProjectFixes, readSettings, reportOf, urgentFixSettingsOf, type PullRequestState, type UrgentFixRow } from './store.ts'

/** The label of the work item an urgent fix makes. */
export const URGENT_LABEL = 'urgent'

export interface UrgentFixWrites {
  events: SpecsEventContext
  items: WorkItemsContext
  notifier: SpecsNotifier
  now: () => number
}

/** What the functions here write with, for a request or a job. */
export function urgentFixWrites(deps: AppDeps, items?: WorkItemsContext): UrgentFixWrites {
  const events: SpecsEventContext = { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }
  return { events, items: items ?? { ...events, now: deps.now, logger: deps.logger }, notifier: createSpecsNotifier(deps.notifier), now: deps.now }
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

// ── the pull request's address ──────────────────────────────────────────────

export interface FixRepository {
  id: string
  fullName: string
  provider: 'github' | 'gitlab'
  htmlUrl: string
}

/** `https://host/group/name/-/merge_requests/12` (and GitLab's old form without `-/`), with anything after the number. */
const MERGE_REQUEST_ADDRESS = /^(https?:\/\/[^\s?#]+?)\/(?:-\/)?merge_requests\/([1-9]\d{0,8})(?:[/?#].*)?$/i
const PULL_REQUEST_ADDRESS = /^(https?:\/\/[^\s?#]+?)\/pull\/([1-9]\d{0,8})(?:[/?#].*)?$/i

/** The page of the repository and the number an address names, or null when it is no pull request or merge request. */
export function addressOf(url: string): { base: string; number: number } | null {
  const m = MERGE_REQUEST_ADDRESS.exec(url.trim()) ?? PULL_REQUEST_ADDRESS.exec(url.trim())
  return m ? { base: m[1]!.replace(/\/+$/, ''), number: Number(m[2]) } : null
}

/** The address as the host writes it. */
export const pullRequestUrl = (repo: Pick<FixRepository, 'htmlUrl' | 'provider'>, number: number): string =>
  `${repo.htmlUrl.replace(/\/+$/, '')}/${repo.provider === 'gitlab' ? '-/merge_requests' : 'pull'}/${number}`

/** The connected repository an address names. 400 for no such address, 422 `repository_not_connected`. */
async function pullRequestOf(tx: OrgTx, projectId: string, url: string): Promise<{ repo: FixRepository; number: number }> {
  const address = addressOf(url)
  if (!address) throw invalid('body.pullRequestUrl', 'is not the address of a pull request or a merge request')
  const onGitHub = parsePullRequestUrl(url.trim().replace(/[?#].*$/, ''))
  const repos = await tx.named('specs.urgent_fixes.repository')<FixRepository>`
    select r.id, r.full_name as "fullName", r.provider, r.html_url as "htmlUrl"
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null
      and ((r.provider = 'github' and lower(r.full_name) = lower(${onGitHub?.repo ?? ''})) or (r.provider in ('github', 'gitlab') and lower(rtrim(r.html_url, '/')) = lower(${address.base})))
    limit 1`
  if (!repos[0]) throw new ApiError('repository_not_connected', undefined, { details: { repo: (onGitHub?.repo ?? address.base).slice(0, 200) } })
  return { repo: repos[0], number: address.number }
}

/** The work item a person says is the fix: one of the project (400) that is not recorded yet (409). */
async function workItemOf(tx: OrgTx, projectId: string, workItemId: string): Promise<string> {
  const item = await readItem(tx, workItemId)
  if (!item || item.projectId !== projectId) throw invalid('body.workItemId', 'must be a work item of this project')
  const [known] = await tx.named('specs.urgent_fixes.recorded_item')<{ id: string }>`select id from urgent_fixes where org_id = ${tx.orgId} and work_item_id = ${item.id} order by recorded_at desc limit 1`
  if (known) throw new ApiError('conflict', 'This work item is recorded as an urgent fix already.', { details: { reason: 'already_recorded', fixId: known.id } })
  return item.id
}

/** 409 when the project recorded this pull request before, also as a fix that was withdrawn. */
async function refuseRecorded(tx: OrgTx, projectId: string, repositoryId: string, number: number): Promise<void> {
  const [known] = await tx.named('specs.urgent_fixes.recorded')<{ id: string }>`
    select id from urgent_fixes where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id = ${repositoryId} and pr_number = ${number}`
  if (known) throw new ApiError('conflict', 'This pull request is recorded as an urgent fix already.', { details: { reason: 'already_recorded', fixId: known.id } })
}

// ── recording ───────────────────────────────────────────────────────────────

export interface NewUrgentFix {
  projectId: string
  text: string
  ownerId: string
  /** The person who recorded it; null for a pull request's label. */
  by: SpecsChangeActor | null
  settings: UrgentFixSettings
  /** The work item that is this fix already; without one, a Bug is made. */
  workItemId?: string
  pullRequest: { repo: FixRepository; number: number; state?: PullRequestState; mergedAt?: Date | null; author?: string | null } | null
}

/** Writes the fix, its work item and the link (the caller holds `lockProjectFixes` and checked the rest). */
export async function insertUrgentFix(tx: OrgTx, w: UrgentFixWrites, f: NewUrgentFix): Promise<string> {
  const at = new Date(w.now())
  const id = Bun.randomUUIDv7()
  const actor: WorkItemActor = f.by ?? { userId: f.ownerId, source: 'automation', sourceRef: `urgent-fix:${id}` }
  // the notice below says more than "assigned to you", so the item's own is left out
  const items: WorkItemsContext = { ...w.items, notifier: undefined }
  const item = f.workItemId
    ? await markWorkItem(tx, items, actor, f.workItemId, f.ownerId)
    : await createWorkItem(tx, items, actor, f.projectId, { title: f.text, type: 'bug', priority: 'urgent', assigneeId: f.ownerId, labels: [URGENT_LABEL] }, f.by ? {} : { source: 'system', sourceRef: `urgent-fix:${id}` })
  if (f.pullRequest) await linkPullRequest(tx, items, actor, item.id, f.pullRequest)
  const dueOn = addWorkingDays(dayOf(w.now()), f.settings.workingDays)
  await tx.named('specs.urgent_fixes.insert')`
    insert into urgent_fixes (id, org_id, project_id, body, origin, recorded_by, recorded_at, work_item_id, repository_id, pr_number, pr_url, pr_author, pr_state, merged_at, owner_user_id, due_on, updated_at)
    values (${id}, ${tx.orgId}, ${f.projectId}, ${f.text}, ${f.by ? 'person' : 'label'}, ${f.by?.userId ?? null}::uuid, ${at}, ${item.id},
            ${f.pullRequest?.repo.id ?? null}::uuid, ${f.pullRequest?.number ?? null}::int, ${f.pullRequest ? pullRequestUrl(f.pullRequest.repo, f.pullRequest.number).slice(0, 1000) : null},
            ${f.pullRequest?.author?.slice(0, 200) ?? null}, ${f.pullRequest?.state ?? null}, ${f.pullRequest?.mergedAt ?? null}::timestamptz, ${f.ownerId}, ${dueOn}::date, ${at})`
  await recordSpecsEvent(tx, w.events, {
    projectId: f.projectId,
    verb: 'specs.urgent_fix.recorded',
    objectType: 'urgent_fix',
    objectId: id,
    ...(f.by ? eventActor(f.by) : { source: 'system' as const, actorUserId: null }),
    data: { project_id: f.projectId, work_item_id: item.id, origin: f.by ? 'person' : 'label', owner_id: f.ownerId, due_on: dueOn, has_pull_request: f.pullRequest !== null },
    meta: f.by?.meta,
  })
  await tellOwner(tx, w, { projectId: f.projectId, projectKey: item.projectKey, itemKey: `${item.projectKey}-${item.number}`, fixId: id, dueOn }, f.ownerId, f.by?.userId ?? null)
  return id
}

/** The label and the priority on a work item that exists; the owner of the debt is its assignee only when it had none. */
async function markWorkItem(tx: OrgTx, items: WorkItemsContext, actor: WorkItemActor, itemId: string, ownerId: string): Promise<WorkItemRow> {
  const item = await readItem(tx, itemId, { forUpdate: true })
  if (!item) throw new ApiError('not_found')
  const names = item.labels.map((l) => l.name)
  const labelled = names.some((n) => n.toLowerCase() === URGENT_LABEL) || names.length >= WORK_ITEM_LIMITS.labelsPerItem
  // what its ticket in Jira sets stays as it is there
  const inTicket = setByTicket(item)
  const patch = {
    ...(inTicket.has('priority') ? {} : { priority: 'urgent' as const }),
    ...(labelled || inTicket.has('labels') ? {} : { labels: [...names, URGENT_LABEL] }),
    ...(item.assigneeId || inTicket.has('assignee') ? {} : { assigneeId: ownerId }),
  }
  return updateWorkItem(tx, items, actor, itemId, patch, { ignoreVersion: true })
}

async function linkPullRequest(tx: OrgTx, items: WorkItemsContext, actor: WorkItemActor, itemId: string, pr: { repo: FixRepository; number: number }): Promise<void> {
  // the item's own pull request links are GitHub's, which SPC-12 keeps up to date; a merge request is a link like any other
  if (pr.repo.provider === 'github') await addLink(tx, items, actor, itemId, { kind: 'pull_request', url: `https://github.com/${pr.repo.fullName}/pull/${pr.number}` })
  else if (/^https:/i.test(pr.repo.htmlUrl)) await addLink(tx, items, actor, itemId, { kind: 'external', url: pullRequestUrl(pr.repo, pr.number), title: `!${pr.number}` })
}

interface FixNames {
  projectId: string
  projectKey: string
  /** The work item's key; null once it is deleted. */
  itemKey: string | null
  fixId: string
  dueOn: string
}

/** Tells somebody that they owe a spec, unless they said so themselves. */
async function tellOwner(tx: OrgTx, w: UrgentFixWrites, payload: FixNames, ownerId: string, by: string | null): Promise<void> {
  if (ownerId === by) return
  await w.notifier.notify(tx, { type: 'specs.urgent_fix.assigned', orgId: tx.orgId, recipients: [ownerId], payload, actorId: by, dedupeKey: `urgent_fix:${payload.fixId}:assigned:${ownerId}:${w.now()}` })
}

/** The person's **Urgent fix**: one line, its pull request or work item when there is one, and who owes the spec (they do, unless they say who). */
export async function recordUrgentFix(tx: OrgTx, w: UrgentFixWrites, actor: SpecsChangeActor, projectId: string, body: CreateUrgentFixBody): Promise<string> {
  await lockProjectFixes(tx, projectId)
  const settings = await readSettings(tx, projectId)
  if (!settings) throw new ApiError('not_found')
  const pr = body.pullRequestUrl ? await pullRequestOf(tx, projectId, body.pullRequestUrl) : null
  if (pr) await refuseRecorded(tx, projectId, pr.repo.id, pr.number)
  const workItemId = body.workItemId ? await workItemOf(tx, projectId, body.workItemId) : undefined
  const { open } = await countFixes(tx, projectId, dayOf(w.now()))
  if (isBlocked(settings, open)) {
    throw new ApiError('limit_reached', `${open} urgent fixes of this project still owe their spec.`, { details: { limit: 'open_urgent_fixes', max: settings.blockAt! } })
  }
  const ownerId = body.ownerId?.toLowerCase() ?? actor.userId
  if (!(await mayOwn(tx, projectId, ownerId))) throw invalid('body.ownerId', 'must be a member of the project who may edit work items')
  return insertUrgentFix(tx, w, { projectId, text: body.text, ownerId, by: actor, settings, workItemId, pullRequest: pr })
}

// ── changing the debt ───────────────────────────────────────────────────────

export const namesOf = (r: UrgentFixRow): FixNames => ({ projectId: r.projectId, projectKey: r.projectKey, itemKey: r.workItemNumber !== null ? `${r.projectKey}-${r.workItemNumber}` : null, fixId: r.id, dueOn: r.dueOn })

/** The fix, locked, at the version the change was made on. */
async function changed(tx: OrgTx, fixId: string, version: number): Promise<UrgentFixRow> {
  const row = await lockFix(tx, fixId)
  if (row.version !== version) throw new ApiError('version_conflict', undefined, { details: { version: row.version } })
  return row
}

const closedAlready = () => new ApiError('conflict', 'This urgent fix is closed: open it again to change it.', { details: { reason: 'closed' } })

type Field = 'text' | 'owner' | 'due_on' | 'pull_request'

export async function updateUrgentFix(tx: OrgTx, w: UrgentFixWrites, actor: SpecsChangeActor, fixId: string, body: UpdateUrgentFixBody): Promise<{ fields: Field[]; row: UrgentFixRow }> {
  const row = await changed(tx, fixId, body.version)
  if (row.state !== 'open') throw closedAlready()
  const fields: Field[] = []
  const text = body.text ?? row.text
  if (text !== row.text) fields.push('text')

  const ownerId = body.ownerId?.toLowerCase() ?? row.ownerId
  if (ownerId !== row.ownerId) {
    if (!(await mayOwn(tx, row.projectId, ownerId))) throw invalid('body.ownerId', 'must be a member of the project who may edit work items')
    fields.push('owner')
  }

  const dueOn = body.dueOn ?? row.dueOn
  if (dueOn !== row.dueOn) {
    if (!(await projectActionsOf(tx, row.projectId, actor.userId)).has('project.manage')) throw new ApiError('forbidden')
    if (dueOn < dayOf(w.now())) throw invalid('body.dueOn', 'must not be before today')
    fields.push('due_on')
  }

  let pr: { repo: FixRepository; number: number } | null | undefined
  if (body.pullRequestUrl !== undefined) {
    // what the agent wrote is about the pull request it read
    pr = body.pullRequestUrl === null ? null : await pullRequestOf(tx, row.projectId, body.pullRequestUrl)
    if ((pr?.repo.id ?? null) === row.repositoryId && (pr?.number ?? null) === row.prNumber) pr = undefined
    else {
      if (row.draftState !== null) throw new ApiError('conflict', 'The agent already read the pull request of this urgent fix.', { details: { reason: 'draft_made' } })
      if (pr) await refuseRecorded(tx, row.projectId, pr.repo.id, pr.number)
      fields.push('pull_request')
    }
  }
  if (fields.length === 0) return { fields, row }

  const movePr = pr !== undefined
  await tx.named('specs.urgent_fixes.update')`
    update urgent_fixes set body = ${text}, owner_user_id = ${ownerId}::uuid, due_on = ${dueOn}::date,
      owner_reminded_on = case when ${fields.includes('due_on')} then null else owner_reminded_on end,
      admins_reminded_on = case when ${fields.includes('due_on')} then null else admins_reminded_on end,
      repository_id = case when ${movePr} then ${pr?.repo.id ?? null}::uuid else repository_id end,
      pr_number = case when ${movePr} then ${pr?.number ?? null}::int else pr_number end,
      pr_url = case when ${movePr} then ${pr ? pullRequestUrl(pr.repo, pr.number).slice(0, 1000) : null}::text else pr_url end,
      pr_state = case when ${movePr} then null else pr_state end, pr_author = case when ${movePr} then null else pr_author end,
      merged_at = case when ${movePr} then null else merged_at end,
      version = version + 1, updated_at = ${new Date(w.now())}
    where org_id = ${tx.orgId} and id = ${fixId}`
  if (pr && row.workItemId) await linkPullRequest(tx, { ...w.items, notifier: undefined }, actor, row.workItemId, pr)
  await recordSpecsEvent(tx, w.events, { projectId: row.projectId, verb: 'specs.urgent_fix.updated', objectType: 'urgent_fix', objectId: fixId, ...eventActor(actor), data: { project_id: row.projectId, fields }, meta: actor.meta })
  const after = await lockFix(tx, fixId)
  if (fields.includes('owner') && ownerId) await tellOwner(tx, w, namesOf(after), ownerId, actor.userId)
  return { fields, row: after }
}

// ── closing ─────────────────────────────────────────────────────────────────

/** Why the debt cannot be paid yet, or null. */
export function openPart(r: Pick<UrgentFixRow, 'draftState' | 'suggestionsPending'>): 'draft_running' | 'suggestions_open' | null {
  if (r.draftState === 'waiting' || r.draftState === 'started') return 'draft_running'
  return r.suggestionsPending > 0 ? 'suggestions_open' : null
}

export async function closeUrgentFix(tx: OrgTx, w: UrgentFixWrites, actor: SpecsChangeActor, fixId: string, body: CloseUrgentFixBody): Promise<void> {
  const row = await changed(tx, fixId, body.version)
  if (row.state !== 'open') throw closedAlready()
  let testCaseId: string | null = null
  let testPath: string | null = null
  let noTestReason: string | null = null
  if (body.as === 'done') {
    const open = openPart(row)
    if (open) {
      const message = open === 'draft_running' ? 'The agent still writes the draft of this urgent fix.' : 'Accept or reject the suggestions of the draft first.'
      throw new ApiError('conflict', message, { details: { reason: open, ...(open === 'suggestions_open' ? { pending: row.suggestionsPending } : {}) } })
    }
    if (row.draftState !== 'ready' && !body.note) throw invalid('body.note', 'must say where the spec was written: the agent wrote no draft')
    if (body.testCaseId) {
      const [found] = await tx.named('specs.urgent_fixes.test_case')<{ id: string }>`
        select id from test_cases where org_id = ${tx.orgId} and project_id = ${row.projectId} and id = ${body.testCaseId} and deleted_at is null`
      if (!found) throw invalid('body.testCaseId', 'must be a test case of this project')
      testCaseId = found.id
    } else if (body.testPath) {
      if (!reportOf(row)?.tests.includes(body.testPath)) throw invalid('body.testPath', 'must be a test file the draft names')
      testPath = body.testPath
    } else noTestReason = body.noTestReason ?? null
  }
  const at = new Date(w.now())
  await tx.named('specs.urgent_fixes.close')`
    update urgent_fixes set state = ${body.as}, closed_at = ${at}, closed_by = ${actor.userId}, test_case_id = ${testCaseId}::uuid, test_path = ${testPath},
      no_test_reason = ${noTestReason}, close_note = ${body.note ?? null}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${fixId}`
  await recordSpecsEvent(tx, w.events, {
    projectId: row.projectId,
    verb: 'specs.urgent_fix.closed',
    objectType: 'urgent_fix',
    objectId: fixId,
    ...eventActor(actor),
    data: { project_id: row.projectId, as: body.as, ...(body.as === 'done' ? { test: testCaseId ? ('case' as const) : testPath ? ('file' as const) : ('none' as const) } : {}), overdue: row.dueOn < dayOf(w.now()) },
    meta: actor.meta,
  })
}

export async function reopenUrgentFix(tx: OrgTx, w: UrgentFixWrites, actor: SpecsChangeActor, fixId: string, version: number): Promise<UrgentFixRow> {
  const row = await changed(tx, fixId, version)
  if (row.state === 'open') throw new ApiError('conflict', 'This urgent fix is open already.', { details: { reason: 'open' } })
  await tx.named('specs.urgent_fixes.reopen')`
    update urgent_fixes set state = 'open', closed_at = null, closed_by = null, test_case_id = null, test_path = null, no_test_reason = null, close_note = null,
      version = version + 1, updated_at = ${new Date(w.now())}
    where org_id = ${tx.orgId} and id = ${fixId}`
  await recordSpecsEvent(tx, w.events, { projectId: row.projectId, verb: 'specs.urgent_fix.reopened', objectType: 'urgent_fix', objectId: fixId, ...eventActor(actor), data: { project_id: row.projectId, from: row.state === 'done' ? 'done' : 'withdrawn' }, meta: actor.meta })
  return lockFix(tx, fixId)
}

// ── settings ────────────────────────────────────────────────────────────────

export async function updateSettings(tx: OrgTx, w: UrgentFixWrites, actor: SpecsChangeActor, projectId: string, next: UrgentFixSettings): Promise<UrgentFixSettings> {
  const current = await readSettings(tx, projectId, true)
  if (!current) throw new ApiError('not_found')
  const fields = (['label', 'workingDays', 'blockAt'] as const).filter((k) => next[k] !== current[k])
  if (fields.length === 0) return current
  const [row] = await tx.named('specs.urgent_fixes.settings_update')<{ settings: unknown }>`
    update spec_projects set settings = jsonb_set(settings, '{urgentFixes}', ${JSON.stringify(next)}::text::jsonb), updated_at = greatest(updated_at, ${new Date(w.now())})
    where org_id = ${tx.orgId} and id = ${projectId} returning settings`
  await recordSpecsEvent(tx, w.events, {
    projectId,
    verb: 'specs.urgent_fix.settings_changed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, fields: fields.map((f) => (f === 'workingDays' ? 'working_days' : f === 'blockAt' ? 'block_at' : 'label')), working_days: next.workingDays, block_at: next.blockAt },
    meta: actor.meta,
  })
  return urgentFixSettingsOf(row?.settings)
}
