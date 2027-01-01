/**
 * What waits for one person in an organisation, over all products (docs/cloud/home.md). Each list is read with the rights
 * that its own page asks for: the approvals, comments, questions and calls of a project through the functions of the
 * project's home, for the projects that can have one of them only; releases as Studio decides who may approve them.
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_HOME_LIMITS, workItemKey, type OrgHomeWaitingEntry, type WORK_ITEM_PR_CHECKS, type WORK_ITEM_PR_REVIEWS } from '@nexgile/platform-client'
import { memberAllows,  type Standing } from '../../authz/policy.ts'
import { allowsInProject, studioProjectGrant } from '../../authz/studio-project.ts'
import type { AppDeps } from '../../http/deps.ts'
import { effectiveRole, findLiveProject, readOnlyRow, viewableProjectCondition } from '../../specs/authz.ts'
import { deputiesNow } from '../../specs/deputies/store.ts'
import { approvalsFor, automationCallsFor, commentsFor, questionSetsFor } from '../../specs/home-lists.ts'
import { questionSetsOn } from '../../specs/question-sets/flag.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import { orgRulesHold } from '../../studio/env.ts'
import { mayApproveVersion } from '../../studio/releases/service.ts'
import { openRequests } from '../join-requests/store.ts'
import { openRoleRequests } from '../role-requests/store.ts'
import { waitingFor as asksWaitingFor } from '../usage/asks.ts'
import { BUDGETS_FLAG } from '../usage/budgets.ts'

export interface HomePerson extends Standing {
  userId: string
}
export type HomeDeps = Pick<AppDeps, 'now' | 'flags'>
type Entry = OrgHomeWaitingEntry

/** Projects whose lists are read, the ones that changed last first; more of them cannot fill the page. */
const PROJECTS = 20
/** Releases looked at; who wrote a version is worked out for each. */
const RELEASES = 10
const DAY = 86_400_000
/** After this time an answer that nobody gave, or a pull request that nobody closed, is no longer news. */
const CHAT_DAYS = 7
const PULL_REQUEST_DAYS = 30
/** Nothing tells whether the pull request of a task without a work item was merged, so it is shown for a few days. */
const LOOSE_PULL_REQUEST_DAYS = 3

/** What holds up somebody else, or an agent that waits, comes before what can be read later. */
const ORDER: Readonly<Record<Entry['kind'], number>> = { run: 0, chat: 0, automation: 0, approval: 1, release: 1, join_requests: 1, role_requests: 1, budget_requests: 1, questions: 2, pull_request: 3, comments: 4 }

const iso = (at: Date | string): string => new Date(at).toISOString()

export async function waitingFor(tx: OrgTx, deps: HomeDeps, person: HomePerson): Promise<{ total: number; items: Entry[] }> {
  const now = new Date(deps.now())
  const lists = [await inProjects(tx, deps, person, now), await runsAndPullRequests(tx, person, now), await chats(tx, person, now)]
  if (deps.flags.isEnabled('studio.enabled', { orgId: tx.orgId, userId: person.userId })) lists.push(await releases(tx, deps, person))
  if (memberAllows(person, 'member.invite')) lists.push(await joinRequests(tx, now))
  if (memberAllows(person, 'member.role.update')) lists.push(await roleRequests(tx, now))
  if (deps.flags.isEnabled(BUDGETS_FLAG, { orgId: tx.orgId, userId: person.userId })) lists.push(await budgetRequests(tx, person, now))
  const entries = lists.flatMap(({ items }) => items).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.at < b.at ? 1 : -1))
  return { total: lists.reduce((sum, { total }) => sum + total, 0), items: entries.slice(0, ORG_HOME_LIMITS.waiting) }
}

/** One entry for everybody who asks to be let in: on the day a company starts there may be hundreds. */
async function joinRequests(tx: OrgTx, now: Date): Promise<{ total: number; items: Entry[] }> {
  const { people, first } = await openRequests(tx, now)
  return first ? { total: 1, items: [{ kind: 'join_requests', at: iso(first.at), people, name: first.name, email: first.email }] } : { total: 0, items: [] }
}

/** One entry for every viewer who asks for the role Editor, too. */
async function roleRequests(tx: OrgTx, now: Date): Promise<{ total: number; items: Entry[] }> {
  const { people, first } = await openRoleRequests(tx, now)
  return first ? { total: 1, items: [{ kind: 'role_requests', at: iso(first.at), people, name: first.name, email: first.email ?? '' }] } : { total: 0, items: [] }
}

/** Of whoever asks for more of a budget that the person decides about: not those that somebody else was asked about first and has time for. */
async function budgetRequests(tx: OrgTx, person: HomePerson, now: Date): Promise<{ total: number; items: Entry[] }> {
  const { waiting, first } = await asksWaitingFor(tx, { userId: person.userId, manages: memberAllows(person, 'budget.manage') }, now, true)
  return first ? { total: 1, items: [{ kind: 'budget_requests', at: iso(first.at), requests: waiting, name: first.name || null, amountUsd: first.amountUsd }] } : { total: 0, items: [] }
}

interface Candidate {
  id: string
  key: string
  name: string
  approvals: boolean
  comments: boolean
  questions: boolean
  calls: boolean
}

async function inProjects(tx: OrgTx, deps: HomeDeps, person: HomePerson, now: Date) {
  if (!deps.flags.isEnabled('specs.enabled', { orgId: tx.orgId, userId: person.userId })) return { total: 0, items: [] as Entry[] }
  const deputies = deputiesNow(deps, tx.orgId)
  const candidates = await tx.named('home.projects')<Candidate>`
    select * from (
      select p.id, p.key, left(p.name, 200) as name, p.updated_at,
        exists (
          select 1 from spec_review_requests r
          where r.org_id = p.org_id and r.project_id = p.id and r.closed_at is null
            and (${person.userId}::uuid = any(r.requested_of) or exists (
              select 1 from person_deputies d
              where d.org_id = r.org_id and d.deputy_user_id = ${person.userId} and d.user_id = any(r.requested_of) and d.starts_at <= ${now} and d.ends_at > ${now}))) as approvals,
        exists (
          select 1 from spec_comment_threads t
          where t.org_id = p.org_id and t.project_id = p.id and t.status = 'open'
            and (t.created_by = ${person.userId}::uuid or exists (
              select 1 from spec_comments c
              where c.org_id = t.org_id and c.thread_id = t.id and (c.author_user_id = ${person.userId}::uuid or ${person.userId}::uuid = any(c.mentions))))) as comments,
        exists (
          select 1 from question_sets s join question_set_people q on q.org_id = s.org_id and q.set_id = s.id
          where s.org_id = p.org_id and s.project_id = p.id and s.state = 'open' and q.user_id = ${person.userId}::uuid and q.ended_at is null) as questions,
        exists (
          select 1 from automation_pending_calls c join automation_runs r on r.org_id = c.org_id and r.id = c.run_id join automations a on a.org_id = r.org_id and a.id = r.automation_id
          where c.org_id = p.org_id and a.project_id = p.id and c.status = 'pending' and c.expires_at > ${now}) as calls
      from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
      where p.org_id = ${tx.orgId} and p.archived_at is null and not ${readOnlyRow(tx)} and ${viewableProjectCondition(tx, person)}
    ) found
    where approvals or comments or questions or calls
    order by updated_at desc, id
    limit ${PROJECTS}`
  const items: Entry[] = []
  let total = 0
  for (const { id, key, name, ...has } of candidates) {
    const project = await findLiveProject(tx, id)
    const role = project && (await effectiveRole(tx, person, project))
    if (!project || !role) continue
    const at = { projectKey: key, projectName: name }
    if (has.approvals) {
      const list = await approvalsFor(tx, project, person.userId, role, deputies)
      total += list.count
      items.push(...list.items.map((r) => ({
        kind: 'approval' as const, at: r.requestedAt, ...at, specSlug: r.specSlug, specName: r.specName, phase: r.phase,
        askedBy: r.requestedByName, standsInFor: r.standsInFor?.displayName ?? null,
      })))
    }
    if (has.questions && questionSetsOn(deps.flags, tx.orgId, person.userId)) {
      const list = await questionSetsFor(tx, id, person.userId)
      total += list.count
      const sent = await sentAt(tx, list.items.map(({ setId }) => setId))
      items.push(...list.items.map((r) => ({ kind: 'questions' as const, at: iso(sent.get(r.setId) ?? now), ...at, setId: r.setId, title: r.title, waiting: r.waiting, dueOn: r.dueOn })))
    }
    if (has.calls) {
      const list = await automationCallsFor(tx, id, person.userId, role, now)
      total += list.count
      items.push(...list.items.map((r) => ({
        kind: 'automation' as const, at: r.createdAt, ...at, automationId: r.automationId, runId: r.runId, name: r.automationName, tool: r.tool, expiresAt: r.expiresAt,
      })))
    }
    if (has.comments) {
      const list = await commentsFor(tx, id, person.userId)
      total += list.count
      items.push(...list.items.map((r) => ({
        kind: 'comments' as const, at: r.latestAt, ...at, specSlug: r.specSlug, documentKind: r.kind, documentName: r.name, title: r.specName ?? r.title, threads: r.threads, threadId: r.threadId,
      })))
    }
  }
  return { total, items }
}

async function sentAt(tx: OrgTx, setIds: string[]): Promise<Map<string, Date>> {
  if (setIds.length === 0) return new Map()
  const rows = await tx.named('home.question_sets_sent')<{ id: string; at: Date }>`
    select id, coalesce(sent_at, created_at) as at from question_sets where org_id = ${tx.orgId} and id = any(${uuidArray(setIds)}::uuid[])`
  return new Map(rows.map(({ id, at }) => [id, at]))
}

interface RunRow {
  id: string
  status: string
  title: string
  projectKey: string
  projectName: string
  number: number | null
  workspaceId: string
  runnerProjectId: string | null
  threadId: string | null
  url: string | null
  checks: (typeof WORK_ITEM_PR_CHECKS)[number] | null
  review: (typeof WORK_ITEM_PR_REVIEWS)[number] | null
  at: Date
}

/**
 * Tasks that the person gave to an agent in the cloud: one that asks them something, and one whose pull request is still open. The
 * link of the item knows the address of today, the run the one of the day it ended: a repository that was renamed or moved since
 * has another one, and the number is the same.
 */
async function runsAndPullRequests(tx: OrgTx, person: HomePerson, now: Date) {
  const rows = await tx.named('home.runs_waiting')<RunRow>`
    select r.id, r.status, left(coalesce(r.story_title, w.title, r.task_title, ''), 300) as title, p.key as "projectKey", left(p.name, 200) as "projectName", w.number,
      r.workspace_id as "workspaceId", r.runner_project_id as "runnerProjectId", r.thread_id as "threadId",
      r.pr_url as url, l.ref ->> 'checks' as checks, l.ref ->> 'review' as review, coalesce(r.finished_at, r.last_event_at, r.updated_at) as at
    from work_item_runs r
    join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
    left join work_items w on w.org_id = r.org_id and w.id = r.work_item_id
    left join lateral (
      select k.ref from work_item_links k
      where k.org_id = r.org_id and k.item_id = r.work_item_id and k.kind = 'pull_request' and k.unlinked_at is null
        and (k.ref ->> 'url' = r.pr_url or k.ref ->> 'number' = substring(r.pr_url from '/([1-9][0-9]*)/?$'))
      order by (k.ref ->> 'url' = r.pr_url) desc
      limit 1
    ) l on true
    where r.org_id = ${tx.orgId} and r.requested_by = ${person.userId} and ${viewableProjectCondition(tx, person)}
      and (r.status = 'needs_you' or (
        r.status = 'finished' and r.pr_url is not null and coalesce(l.ref ->> 'state', 'open') in ('open', 'draft')
        and r.finished_at > (case when l.ref is null then ${new Date(+now - LOOSE_PULL_REQUEST_DAYS * DAY)}::timestamptz else ${new Date(+now - PULL_REQUEST_DAYS * DAY)}::timestamptz end)))
    order by at desc, r.id`
  const seen = new Set<string>()
  const items: Entry[] = rows
    // two runs on one item push to one pull request
    .filter(({ url, status }) => status === 'needs_you' || (!seen.has(url!) && seen.add(url!)))
    .map((r) => {
      const common = { at: iso(r.at), runId: r.id, title: r.title, itemKey: r.number === null ? null : workItemKey(r.projectKey, r.number), projectKey: r.projectKey, projectName: r.projectName }
      return r.status === 'needs_you'
        ? { kind: 'run', ...common, workspaceId: r.workspaceId, runnerProjectId: r.runnerProjectId, threadId: r.threadId }
        : { kind: 'pull_request', ...common, url: r.url!, checks: r.checks, review: r.review }
    })
  return { total: items.length, items: items.slice(0, ORG_HOME_LIMITS.waiting) }
}

/** The threads of the person's workspaces that wait for an answer: those they were told of and have not read about, once for each thread. */
async function chats(tx: OrgTx, person: HomePerson, now: Date) {
  const rows = await tx.named('home.chats_waiting')<{ at: Date; title: string | null; workspaceId: string; runnerProjectId: string | null; threadId: string | null }>`
    select distinct on (n.payload ->> 'workspaceId', n.payload ->> 'threadId')
      n.created_at as at, left(n.payload ->> 'title', 200) as title, n.payload ->> 'workspaceId' as "workspaceId", n.payload ->> 'projectSlug' as "runnerProjectId", n.payload ->> 'threadId' as "threadId"
    from notifications n
    join workspaces ws on ws.org_id = n.org_id and ws.id::text = n.payload ->> 'workspaceId' and ws.deleted_at is null and ws.state not in ('deleting', 'deleted')
    join workspace_access a on a.org_id = ws.org_id and a.workspace_id = ws.id and a.user_id = n.user_id
    where n.org_id = ${tx.orgId} and n.user_id = ${person.userId} and n.type = 'thread.needs_you' and n.read_at is null and n.archived_at is null
      and n.created_at > ${new Date(+now - CHAT_DAYS * DAY)}
      and not exists (
        select 1 from work_item_runs r
        where r.org_id = n.org_id and r.requested_by = n.user_id and r.status = 'needs_you' and r.thread_id = n.payload ->> 'threadId')
    order by n.payload ->> 'workspaceId', n.payload ->> 'threadId', n.created_at desc`
  const items = rows.map(({ at, ...chat }) => ({ kind: 'chat' as const, at: iso(at), ...chat }))
  return { total: items.length, items: items.slice(0, ORG_HOME_LIMITS.waiting) }
}

interface ReleaseWaits {
  id: string
  projectId: string
  projectVersion: number
  askedBy: string | null
  againOf: string | null
  state: 'asked' | 'approved'
  name: string
  version: string
  askedByName: string | null
  at: Date
}

/** Studio releases: those the person may approve as the second person, and approved ones that they may sign. */
async function releases(tx: OrgTx, { flags }: Pick<HomeDeps, 'flags'>, person: HomePerson) {
  const maySign = memberAllows(person, 'studio.runtime.manage')
  if (!memberAllows(person, 'studio.release.approve') && !maySign) return { total: 0, items: [] as Entry[] }
  const rows = await tx.named('home.releases')<ReleaseWaits>`
    select r.id, r.project_id as "projectId", r.project_version as "projectVersion", r.asked_by as "askedBy", r.again_of as "againOf", r.state, left(p.title, 200) as name, r.version,
      left(u.display_name, 200) as "askedByName", coalesce(r.reviewed_at, r.asked_at) as at
    from studio_releases r
    join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null and (p.version = r.project_version or r.again_of is not null)
    join organizations o on o.id = r.org_id and not o.personal
    left join users u on u.id = r.asked_by
    where r.org_id = ${tx.orgId} and (r.state = 'asked' or (r.state = 'approved' and ${maySign}))
    order by at desc, r.id
    limit ${RELEASES}`
  const items: Entry[] = []
  for (const { id, projectId, askedByName, state, name, version, at, ...row } of rows) {
    // the role allows it, and in a project of some people their right on it has to as well
    const here = { ...person, studioProject: await studioProjectGrant(tx, projectId, person.userId, person) }
    if (!(state === 'asked' ? await mayApproveVersion({ orgRulesHold: orgRulesHold(flags) }, tx, here, projectId, row) : allowsInProject(here, 'studio.runtime.manage'))) continue
    items.push({ kind: 'release', at: iso(at), step: state === 'asked' ? 'approve' : 'sign', studioProjectId: projectId, releaseId: id, name, version, askedBy: askedByName })
  }
  return { total: items.length, items }
}
