/**
 * The other lists of the first page (docs/cloud/home.md): the agents at work in the cloud, what the person did last, and
 * what the others did in the last day. Only what the person may see is in them: projects by `viewableProjectCondition`, a
 * chat only of a workspace that they have access to, and what others say to an agent in Cowork is never told.
 */
import type { OrgTx } from '@nexgile/db'
import { ORG_HOME_LIMITS as L, SPEC_PHASES, workItemKey, type CloudRunStatus, type ModelWord, type OrgHomeRecentEntry, type OrgHomeRunEntry, type OrgHomeTodayEntry } from '@nexgile/platform-client'
import { viewableProjectCondition } from '../../specs/authz.ts'
import { unpricedWords } from './setup.ts'
import type { HomeDeps, HomePerson } from './waiting.ts'

const HOUR = 3_600_000
/** How long the events of a workspace are kept (`runner_events`), so how far back a chat can be found. */
const CHAT_DAYS = 30
/** Events read to find a few chats: a long chat has one for each answer. */
const CHAT_EVENTS = 300
/** The newest lines read of each project's activity, to tell what people did today. */
const PROJECT_ACTIVITY = 60

const iso = (at: Date | string): string => new Date(at).toISOString()

interface Running extends Omit<OrgHomeRunEntry, 'startedAt' | 'itemKey'> {
  startedAt: Date
  number: number | null
  word: ModelWord
}

/** Tasks that an agent does in the cloud now: the person's own first, then those of the projects they see. */
export async function runningFor(tx: OrgTx, deps: Pick<HomeDeps, 'flags'>, person: HomePerson): Promise<OrgHomeRunEntry[]> {
  const rows = await tx.named('home.running')<Running>`
    select r.id as "runId", left(coalesce(r.story_title, w.title, r.task_title, ''), 300) as title, w.number, p.key as "projectKey", left(p.name, 200) as "projectName",
      left(u.display_name, 200) as "startedBy", r.requested_by is not distinct from ${person.userId}::uuid as mine, r.status, r.model_word as word, coalesce(r.started_at, r.created_at) as "startedAt",
      coalesce(r.spent_usd, 0)::float8 as "spentUsd", r.budget_usd::float8 as "limitUsd",
      -- what a step costs is counted with it, so a run with a price has some as soon as something is built (the page of the run says it alike)
      coalesce(r.spent_usd, 0) = 0 and exists (select 1 from work_item_run_steps s where s.org_id = r.org_id and s.run_id = r.id and s.step = 'build' and s.state = 'done') as "withoutPrice", a.user_id is not null as "mayOpen",
      r.workspace_id as "workspaceId", r.runner_project_id as "runnerProjectId", r.thread_id as "threadId"
    from work_item_runs r
    join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
    left join work_items w on w.org_id = r.org_id and w.id = r.work_item_id
    left join workspace_access a on a.org_id = r.org_id and a.workspace_id = r.workspace_id and a.user_id = ${person.userId}
    left join users u on u.id = r.requested_by
    where r.org_id = ${tx.orgId} and r.status = any(${`{${['queued', 'starting', 'running'] satisfies CloudRunStatus[]}}`}::text[]) and ${viewableProjectCondition(tx, person.role)}
    order by mine desc, r.created_at desc, r.id
    limit ${L.running}`
  // from the first minute, as the window that started it said
  const unpriced = rows.some((run) => !run.withoutPrice && run.spentUsd === 0) ? await unpricedWords(tx, deps, person.userId) : []
  return rows.map(({ number, startedAt, word, ...run }) => ({ ...run, withoutPrice: run.withoutPrice || (run.spentUsd === 0 && unpriced.includes(word)), itemKey: number === null ? null : workItemKey(run.projectKey, number), startedAt: iso(startedAt) }))
}

interface SpecRow {
  projectKey: string
  projectName: string
  specSlug: string
  specName: string
}

/** What the person worked on last, in the products that are on: specs, agents of Studio and chats of Cowork, the newest first. */
export async function recentFor(tx: OrgTx, deps: HomeDeps, person: HomePerson): Promise<OrgHomeRecentEntry[]> {
  const on = (flag: 'specs.enabled' | 'studio.enabled') => deps.flags.isEnabled(flag, { orgId: tx.orgId, userId: person.userId })
  const specs = on('specs.enabled')
    ? await tx.named('home.recent_specs')<SpecRow & Pick<Extract<OrgHomeRecentEntry, { kind: 'spec' }>, 'document'> & { at: Date }>`
        select * from (
          select a.at, a.document, p.key as "projectKey", left(p.name, 200) as "projectName", s.slug as "specSlug", left(s.title, 200) as "specName"
          from (
            -- the spec opens by itself at its next step, which is empty on the day after an approval: they go on where they were
            select l.spec_id, max(l.at) as at, (array_agg(coalesce(d.kind, l.phase) order by l.id desc) filter (where coalesce(d.kind, l.phase) = any(${`{${SPEC_PHASES.join(',')}}`}::text[])))[1] as document
            from (
              select id, spec_id, document_id, at, data ->> 'phase' as phase from spec_activity
              where org_id = ${tx.orgId} and actor_user_id = ${person.userId} and source = 'person' and spec_id is not null
              order by id desc limit 500
            ) l
            left join spec_documents d on d.org_id = ${tx.orgId} and d.id = l.document_id and d.deleted_at is null
            group by l.spec_id
          ) a
          join specs s on s.org_id = ${tx.orgId} and s.id = a.spec_id and s.deleted_at is null
          join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
          left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
          where ${viewableProjectCondition(tx, person.role)}
        ) newest order by at desc limit ${L.recent}`
    : []
  const agents = on('studio.enabled')
    ? await tx.named('home.recent_agents')<{ at: Date; studioProjectId: string; name: string }>`
        select max(w.at) as at, (array_agg(p.id order by w.at desc))[1] as "studioProjectId", left(p.title, 200) as name
        from (
          select project_id, created_at as at from studio_versions where org_id = ${tx.orgId} and created_by = ${person.userId}
          union all select project_id, updated_at from studio_chats where org_id = ${tx.orgId} and user_id = ${person.userId} and deleted_at is null
        ) w join studio_projects p on p.org_id = ${tx.orgId} and p.id = w.project_id and p.deleted_at is null
        -- a project once, with the branch on which they were last
        group by coalesce(p.branch_of, p.id), p.title
        order by at desc limit ${L.recent}`
    : []
  const recent: OrgHomeRecentEntry[] = [
    ...specs.map((s) => ({ kind: 'spec' as const, ...s, at: iso(s.at) })),
    ...agents.map((a) => ({ kind: 'agent' as const, ...a, at: iso(a.at) })),
    ...(await recentChats(tx, deps, person)),
  ]
  return recent.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, L.recent)
}

interface ChatRow {
  at: Date
  workspaceId: string
  title: string | null
  sessionId: string | null
  threadId: string | null
  runnerProjectId: string | null
}

/** Chats with a title that the person talked in, from what their workspaces said about each answer. The runner has the chats; it need not run for this. */
async function recentChats(tx: OrgTx, deps: HomeDeps, person: HomePerson): Promise<OrgHomeRecentEntry[]> {
  const rows = await tx.named('home.recent_chats')<ChatRow>`
    select e.at, e.workspace_id as "workspaceId", left(e.payload ->> 'title', 200) as title, e.payload ->> 'sessionId' as "sessionId", e.payload ->> 'threadId' as "threadId",
      e.payload ->> 'projectSlug' as "runnerProjectId"
    from runner_events e
    join workspaces ws on ws.org_id = e.org_id and ws.id = e.workspace_id and ws.deleted_at is null and ws.state not in ('deleting', 'deleted')
    join workspace_access a on a.org_id = ws.org_id and a.workspace_id = ws.id and a.user_id = ${person.userId}
    where e.org_id = ${tx.orgId} and e.user_id = ${person.userId} and e.at > ${new Date(deps.now() - CHAT_DAYS * 24 * HOUR)}
      and e.type in ('session.turn_finished', 'thread.turn_finished', 'thread.finished', 'thread.needs_you')
    order by e.at desc
    limit ${CHAT_EVENTS}`
  const chats = new Map<string, OrgHomeRecentEntry>()
  for (const { at, workspaceId, title, sessionId, threadId, runnerProjectId } of rows) {
    const id = threadId ?? sessionId
    if (id && title?.trim() && !chats.has(id)) chats.set(id, { kind: 'chat', at: iso(at), title: title.trim(), workspaceId, sessionId: threadId ? null : sessionId, runnerProjectId })
  }
  return [...chats.values()].slice(0, L.recent)
}

interface TodayRow {
  kind: OrgHomeTodayEntry['kind']
  at: Date
  userId: string
  person: string
  projectKey: string | null
  projectName: string | null
  specSlug: string | null
  specName: string | null
  phase: string | null
  studioProjectId: string | null
  name: string | null
}

/** One line for each other member who did something in the last day: what matters most to somebody else, and of that the newest. */
export async function todayFor(tx: OrgTx, deps: HomeDeps, person: HomePerson): Promise<OrgHomeTodayEntry[]> {
  const since = new Date(deps.now() - L.todayHours * HOUR)
  const specsOn = deps.flags.isEnabled('specs.enabled', { orgId: tx.orgId, userId: person.userId })
  const studioOn = deps.flags.isEnabled('studio.enabled', { orgId: tx.orgId, userId: person.userId })
  const rows = await tx.named('home.today')<TodayRow>`
    with did as (
      select case a.verb when 'specs.phase.approval_added' then 'approved' when 'specs.spec.created' then 'started' when 'specs.document.changed' then 'wrote' else 'commented' end as kind,
        case a.verb when 'specs.phase.approval_added' then 1 when 'specs.spec.created' then 2 when 'specs.document.changed' then 4 else 5 end as weight,
        a.at, a.actor_user_id as user_id, p.key as "projectKey", left(p.name, 200) as "projectName", s.slug as "specSlug", left(s.title, 200) as "specName", a.data ->> 'phase' as phase,
        null::uuid as "studioProjectId", null::text as name
      from spec_projects p
      left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${person.userId}
      cross join lateral (
        select * from spec_activity l where l.org_id = p.org_id and l.project_id = p.id order by l.id desc limit ${PROJECT_ACTIVITY}
      ) a
      join specs s on s.org_id = a.org_id and s.id = a.spec_id and s.deleted_at is null
      where ${specsOn} and p.org_id = ${tx.orgId} and p.archived_at is null and a.at > ${since} and a.source = 'person'
        and a.verb in ('specs.phase.approval_added', 'specs.spec.created', 'specs.document.changed', 'specs.comment.thread_created', 'specs.comment.replied')
        and ${viewableProjectCondition(tx, person.role)}
      union all
      select 'released', 1, coalesce(r.signed_again_at, r.published_at), r.published_by, null, null, null, null, null, p.id, left(p.title, 200)
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where ${studioOn} and r.org_id = ${tx.orgId} and r.state = 'published' and coalesce(r.signed_again_at, r.published_at) > ${since}
      union all
      select 'changed_agent', 3, v.created_at, v.created_by, null, null, null, null, null, p.id, left(p.title, 200)
      from studio_projects p join studio_versions v on v.org_id = p.org_id and v.project_id = p.id and v.created_at > ${since}
      where ${studioOn} and p.org_id = ${tx.orgId} and p.deleted_at is null and p.updated_at > ${since}
      union all
      select 'joined', 6, m.created_at, m.user_id, null, null, null, null, null, null, null
      from memberships m where m.org_id = ${tx.orgId} and m.created_at > ${since}
    )
    select * from (
      select distinct on (d.user_id) d.kind, d.at, d.user_id as "userId", left(u.display_name, 200) as person, d."projectKey", d."projectName", d."specSlug", d."specName", d.phase, d."studioProjectId", d.name
      from did d
      join memberships m on m.org_id = ${tx.orgId} and m.user_id = d.user_id
      join users u on u.id = d.user_id and u.display_name <> ''
      where d.user_id <> ${person.userId}
      order by d.user_id, d.weight, d.at desc
    ) lines order by at desc limit ${L.today}`
  return rows.map(({ kind, at, userId, person: name, ...row }) => {
    const who = { at: iso(at), userId, person: name }
    const spec = { projectKey: row.projectKey!, projectName: row.projectName!, specSlug: row.specSlug!, specName: row.specName! }
    if (kind === 'joined') return { kind, ...who }
    if (kind === 'released' || kind === 'changed_agent') return { kind, ...who, studioProjectId: row.studioProjectId!, name: row.name! }
    if (kind === 'approved') return { kind, ...who, ...spec, phase: row.phase as Extract<OrgHomeTodayEntry, { kind: 'approved' }>['phase'] }
    return { kind, ...who, ...spec }
  })
}
