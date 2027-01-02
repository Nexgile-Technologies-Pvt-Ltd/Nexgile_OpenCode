/**
 * Who is busy, and what of a person waits (TIM-4; the shape and the rules are said in `workspace-line.ts` of platform-client).
 *
 * The line is read by the platform, because a guest of a project sees no workspace of the organisation. Which projects have a name in the answer is then
 * asked as the person, with the condition of every list of projects. What somebody else asks in a chat, there or in Studio, stays without their name.
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { isAgentWorkspace, WORKSPACE_LINE_LIMITS as L, type BusyWorkspace, type OrgRole, type WorkspaceLine, type WorkspaceWork, type WorkspaceWorkRef } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Who } from '../../../authz/own-roles.ts'
import { memberAllows } from '../../../authz/policy.ts'
import { ApiError } from '../../../http/errors.ts'
import type { Notifier } from '../../../notifications/notify.ts'
import { viewableProjectCondition } from '../../../specs/authz.ts'
import type { Line, LineLook } from './line.ts'
import type { LineKind } from './order.ts'
import { atWork, machines, waitingRows, type AtWorkRow, type LineRow, type MachineRow } from './store.ts'

export interface LineViewer {
  userId: string
  who: Who
  /** A guest with a role on a project: they learn how many run, and what of their own waits. */
  isGuest: boolean
}

type Ref = z.infer<typeof WorkspaceWorkRef>
/** What a request is about, for the person whose it is. */
interface What {
  title: string | null
  /** Null: this page has nothing to stop it with. */
  work: Ref | null
}

const TITLE = 300
/** Whoever may read a project learns who has these done in it. A chat is its person's own. */
const TOLD_WITH_A_NAME: ReadonlySet<LineKind> = new Set(['draft', 'review', 'run', 'test', 'automation', 'session', 'cloud'])

const idOf = (subject: string): [string, string] => {
  const at = subject.indexOf(':')
  return [subject.slice(0, at), subject.slice(at + 1)]
}

/** What these requests are, by subject; one whose work is gone is not in it. */
async function whatOf(tx: OrgTx, subjects: readonly string[]): Promise<Map<string, What>> {
  const of = new Map<string, string[]>()
  for (const subject of subjects) {
    const [type, id] = idOf(subject)
    of.set(type, [...(of.get(type) ?? []), id])
  }
  const out = new Map<string, What>()
  const read = async <R extends { id: string; title: string | null }>(type: string, query: (ids: string) => Promise<R[]>, work: (row: R) => Ref | null) => {
    const ids = of.get(type)
    if (!ids) return
    for (const row of await query(`{${ids.join(',')}}`)) out.set(`${type}:${row.id}`, { title: row.title?.trim() || null, work: work(row) })
  }
  await read(
    'chat',
    (ids) => tx.named('runners.line_what_chats')<{ id: string; title: string | null; projectId: string; chatId: string; runId: string | null }>`
      select m.id, case when j.run_id is null then left(c.title, ${TITLE}) end as title, c.project_id as "projectId", c.id as "chatId", j.run_id as "runId"
      from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id left join recovery_jobs j on j.org_id = m.org_id and j.message_id = m.id
      where m.org_id = ${tx.orgId} and m.id = any(${ids}::uuid[])`,
    (r) => (r.runId ? { type: 'recovery', projectId: r.projectId, runId: r.runId, messageId: r.id } : { type: 'chat', projectId: r.projectId, chatId: r.chatId, messageId: r.id }),
  )
  await read(
    'job',
    (ids) => tx.named('runners.line_what_jobs')<{ id: string; title: string | null; projectId: string }>`
      select j.id, left(coalesce(nullif(d.title, ''), s.title), ${TITLE}) as title, j.project_id as "projectId"
      from agent_jobs j left join spec_documents d on d.org_id = j.org_id and d.id = j.document_id left join specs s on s.org_id = j.org_id and s.id = case when j.spec_id is null then d.spec_id else j.spec_id end
      where j.org_id = ${tx.orgId} and j.id = any(${ids}::uuid[])`,
    (r) => ({ type: 'job', projectId: r.projectId, jobId: r.id }),
  )
  await read(
    'test',
    (ids) => tx.named('runners.line_what_tests')<{ id: string; title: string | null; projectId: string; testRunId: string }>`
      select a.id, left(r.name, ${TITLE}) as title, a.project_id as "projectId", a.run_id as "testRunId"
      from test_agent_runs a left join test_runs r on r.org_id = a.org_id and r.id = a.run_id where a.org_id = ${tx.orgId} and a.id = any(${ids}::uuid[])`,
    (r) => ({ type: 'test_run', projectId: r.projectId, testRunId: r.testRunId, agentRunId: r.id }),
  )
  await read(
    'session',
    (ids) => tx.named('runners.line_what_walks')<{ id: string; title: string | null; projectId: string; programId: string }>`
      select s.id, left(p.name, ${TITLE}) as title, s.project_id as "projectId", s.program_id as "programId"
      from lost_program_sessions s join lost_programs p on p.org_id = s.org_id and p.id = s.program_id where s.org_id = ${tx.orgId} and s.id = any(${ids}::uuid[])`,
    (r) => ({ type: 'program', projectId: r.projectId, programId: r.programId, sessionId: r.id }),
  )
  await read(
    'studio',
    (ids) => tx.named('runners.line_what_studio')<{ id: string; title: string | null; studioProjectId: string; chatId: string; isWork: boolean }>`
      select m.id, left(c.title, ${TITLE}) as title, c.project_id as "studioProjectId", c.id as "chatId", c.purpose is not null as "isWork"
      from studio_chat_messages m join studio_chats c on c.org_id = m.org_id and c.id = m.chat_id where m.org_id = ${tx.orgId} and m.id = any(${ids}::uuid[])`,
    // work that is no conversation has no page of a chat
    (r) => (r.isWork ? null : { type: 'studio', studioProjectId: r.studioProjectId, chatId: r.chatId, messageId: r.id }),
  )
  await read(
    'cloud',
    (ids) => tx.named('runners.line_what_cloud_runs')<{ id: string; title: string | null; projectId: string }>`
      select r.id, left(coalesce(r.story_title, w.title, r.task_title), ${TITLE}) as title, r.project_id as "projectId"
      from work_item_runs r left join work_items w on w.org_id = r.org_id and w.id = r.work_item_id where r.org_id = ${tx.orgId} and r.id = any(${ids}::uuid[])`,
    (r) => ({ type: 'cloud_run', projectId: r.projectId, runId: r.id }),
  )
  await read(
    'outside',
    (ids) => tx.named('runners.line_what_outside')<{ id: string; title: string | null }>`select id, title from cowork_threads where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`,
    () => null,
  )
  await read(
    'workspace',
    (ids) => tx.named('runners.line_what_workspaces')<{ id: string; title: string | null; homeId: string }>`
      select w.id, left(home.name, ${TITLE}) as title, home.id as "homeId"
      from workspaces w join workspaces home on home.org_id = w.org_id and home.id = case when w.thread_of is null then w.id else w.thread_of end
      where w.org_id = ${tx.orgId} and w.id = any(${ids}::uuid[])`,
    (r) => (r.homeId === r.id ? { type: 'workspace', workspaceId: r.id } : { type: 'thread_machine', workspaceId: r.homeId, machineId: r.id }),
  )
  return out
}

/** Of these workspaces in Cowork those that the person may open or manage. */
async function openTo(tx: OrgTx, ids: readonly string[], viewer: LineViewer): Promise<Set<string>> {
  if (ids.length === 0 || viewer.isGuest) return new Set()
  if (memberAllows(viewer.who, 'workspace.manage')) return new Set(ids)
  const rows = await tx.named('runners.line_open_to')<{ id: string }>`select workspace_id as id from workspace_access where org_id = ${tx.orgId} and user_id = ${viewer.userId} and workspace_id = any(${`{${ids.join(',')}}`}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/** The names of these people. */
async function namesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('runners.line_names')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${`{${[...new Set(ids)].join(',')}}`}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** The people whose work goes on in a workspace, without the one who asks. Who looks after a workspace in Cowork is one of them, whatever goes on in it; nobody works in the machine of a build. */
function peopleIn(w: Pick<MachineRow, 'kind' | 'ownerUserId'>, work: readonly Pick<AtWorkRow, 'userId'>[], asker: string): string[] {
  const all = [...(w.kind === 'interactive' ? [w.ownerUserId] : []), ...work.flatMap((x) => (x.userId ? [x.userId] : []))]
  return [...new Set(all)].filter((id) => id !== asker)
}

/** The work of the workspace itself: that somebody has it open in Cowork is told by the workspace. */
const isWork = (w: Pick<AtWorkRow, 'kind'>) => w.kind !== 'cowork' && w.kind !== 'reading'

interface Read {
  look: LineLook
  mine: LineRow[]
  what: Map<string, What>
  open: Set<string>
  names: Map<string, string | null>
}

export async function whoIsBusy(env: { db: Db; line: Pick<Line, 'look'> }, orgId: string, viewer: LineViewer): Promise<WorkspaceLine> {
  const read = await asPlatform(() =>
    env.db.withOrg(
      orgId,
      async (tx): Promise<Read> => {
        const look = await env.line.look(tx)
        const mine = look.waiting.filter((p) => p.row.userId === viewer.userId).map((p) => p.row)
        const own = look.work.filter((w) => w.userId === viewer.userId)
        const shown = mine.slice(0, L.mine)
        return {
          look,
          mine,
          what: await whatOf(tx, [...shown, ...own].map((r) => r.subject)),
          open: await openTo(tx, look.machines.filter((w) => w.kind === 'interactive' || w.kind === 'thread').map((w) => w.homeId), viewer),
          names: viewer.isGuest ? new Map() : await namesOf(tx, [...look.work.flatMap((w) => (w.userId ? [w.userId] : [])), ...look.machines.map((w) => w.ownerUserId)]),
        }
      },
      { name: 'runners.line_read' },
    ),
  )
  const { look, mine, what, open, names } = read
  const ids = new Set([...mine, ...(viewer.isGuest ? [] : [...look.machines, ...look.work])].flatMap((r) => (r.projectId ? [r.projectId] : [])))
  const projects = await env.db.withOrg(orgId, (tx) => projectsFor(tx, viewer, [...ids]), { userId: viewer.userId, name: 'runners.line_projects' })
  const project = (id: string | null) => (id === null ? null : (projects.get(id) ?? null))
  const person = (id: string | null) => (id === null ? null : { userId: id, displayName: names.get(id) ?? null })
  /** The title of a page of a project that somebody may not open any more is not theirs to read, whoever asked for the work. */
  const titleOf = (row: Pick<LineRow, 'subject' | 'projectId'>) => (row.projectId !== null && !project(row.projectId) ? null : (what.get(row.subject)?.title ?? null))

  const places = new Map(look.waiting.map((p) => [p.id, p]))
  const work = (x: AtWorkRow): WorkspaceWork => {
    const isMine = x.userId === viewer.userId
    return {
      id: x.id,
      kind: x.kind,
      project: project(x.projectId),
      title: isMine ? titleOf(x) : null,
      since: x.startedAt.toISOString(),
      mine: isMine,
      person: isMine || (TOLD_WITH_A_NAME.has(x.kind) && project(x.projectId) !== null) ? person(x.userId) : null,
      work: isMine ? (what.get(x.subject)?.work ?? null) : null,
    }
  }
  const busy = look.machines
    .map((w): BusyWorkspace & { first: number } => {
      const isAgent = isAgentWorkspace(w.kind)
      const all = look.work.filter((x) => x.workspaceId === w.id)
      const rows = all.filter(isWork)
      const isOwn = ((w.kind === 'interactive' || w.kind === 'thread') && w.ownerUserId === viewer.userId) || all.some((x) => x.userId === viewer.userId)
      const state = w.isDraining ? 'stops' : isAgent && rows.length === 0 && w.state === 'running' ? 'rests' : 'works'
      const since = state === 'works' && rows[0] ? rows[0].startedAt : w.stateChangedAt
      return {
        workspaceId: w.id,
        of: w.kind === 'environment_build' ? 'build' : w.kind === 'code_index' ? 'code_index' : w.kind === 'studio_agent' ? 'studio' : isAgent ? 'agent' : w.kind === 'thread' ? 'thread' : 'person',
        state,
        since: since.toISOString(),
        name: open.has(w.homeId) ? w.name.slice(0, TITLE) : null,
        owner: open.has(w.homeId) ? person(w.ownerUserId) : null,
        ...(w.kind === 'thread' && open.has(w.homeId) ? { threadOf: w.homeId } : {}),
        project: project(w.projectId),
        mine: isOwn,
        work: rows.map(work).sort((a, b) => Number(b.mine) - Number(a.mine)).slice(0, L.work),
        canAsk: mine.length > 0 && state === 'works' && peopleIn(w, rows, viewer.userId).length > 0,
        first: since.getTime(),
      }
    })
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.first - b.first || (a.workspaceId < b.workspaceId ? -1 : 1))
  return {
    running: look.machines.length,
    max: look.max,
    waiting: look.waiting.length,
    mine: mine.slice(0, L.mine).map((row) => ({ row, at: places.get(row.id)! })).sort((a, b) => a.at.place - b.at.place).map(({ row, at }) => ({
      id: row.id,
      kind: row.kind,
      project: project(row.projectId),
      title: titleOf(row),
      place: at.place,
      aboutSeconds: at.aboutSeconds,
      askedAt: row.askedAt.toISOString(),
      reason: row.blockedBy ?? 'turn',
      work: what.get(row.subject)?.work ?? null,
    })),
    mineMore: Math.max(0, mine.length - L.mine),
    busy: viewer.isGuest ? null : busy.slice(0, L.busy).map(({ first: _first, ...w }) => w),
    busyMore: viewer.isGuest ? 0 : Math.max(0, busy.length - L.busy),
  }
}

/** Of these projects those that the person may open, with their names; on a transaction of theirs. */
async function projectsFor(tx: OrgTx, viewer: LineViewer, ids: readonly string[]): Promise<Map<string, { id: string; key: string; name: string }>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('runners.line_projects')<{ id: string; key: string; name: string }>`
    select p.id, p.key, left(p.name, ${TITLE}) as name from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${viewer.userId}
    where p.org_id = ${tx.orgId} and p.id = any(${`{${ids.join(',')}}`}::uuid[]) and p.archived_at is null and ${viewableProjectCondition(tx, viewer.who)}`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Tells the people whose work goes on in a workspace that somebody waits for one. How many were told. `allow`: counts the ask, and refuses one too many. */
export async function askForWorkspace(env: { db: Db; notifier: Notifier; now: () => number }, orgId: string, asker: string, workspaceId: string, allow: () => Promise<void>): Promise<number> {
  return asPlatform(() =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        const at = new Date(env.now())
        const w = (await machines(tx, at)).find((m) => m.id === workspaceId)
        if (!w) throw new ApiError('not_found', 'This workspace is not busy any more.')
        if (!(await waitingRows(tx)).some((r) => r.userId === asker)) throw new ApiError('conflict', 'Nothing of yours waits for a workspace.', { details: { reason: 'not_in_line' } })
        const work = (await atWork(tx)).filter((x) => x.workspaceId === workspaceId && isWork(x))
        const people = w.isDraining ? [] : peopleIn(w, work, asker)
        if (people.length === 0) throw new ApiError('conflict', 'Nobody else works in this workspace now.', { details: { reason: 'nobody_to_ask' } })
        await allow()
        const [by] = await tx.named('runners.line_asked_by')<{ name: string | null }>`select display_name as name from users where id = ${asker}`
        const [project] = w.projectId ? await tx.named('runners.line_asked_project')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${w.projectId}` : []
        for (const userId of people) {
          await env.notifier.notify(tx, {
            type: 'workspace.asked_for',
            orgId,
            recipients: [userId],
            actorId: asker,
            payload: { name: (isAgentWorkspace(w.kind) ? (project?.name ?? '') : w.name).slice(0, 200), work: work.find((x) => x.userId === userId)?.kind ?? 'cowork', byName: (by?.name ?? '').slice(0, 200) },
            dedupeKey: `workspace.asked_for:${workspaceId}:${asker}:${at.toISOString()}`,
          })
        }
        return people.length
      },
      { name: 'runners.line_asked' },
    ),
  )
}
