/**
 * The rows of a project that is connected to a folder of a repository (STU-11, migration 0360): where the two stand, what is wanted, and
 * which job works on it.
 *
 * `askGit` is what everybody calls who changed something: it counts `asked` up and queues a job, in the transaction of the change. A job
 * takes the project for a while (`takeLease`), works until `done` has caught up with `asked`, and lets go. A second job that finds it taken
 * ends at once, because the first one sees the higher number.
 *
 * Each branch of a project has a row of its own (BLD-8, migration 0578): the same repository and folder as the main one, and the branch of
 * its name. `start` is what the job does first: make the first commit of an empty repository, make that branch, take in one that somebody
 * made there, or delete it.
 */
import { forNobody, type JobQueue, type OrgTx } from '@nexgile/db'
import type { StudioGitDecide, StudioGitMode, StudioGitProblem, StudioGitProblemCode } from '@nexgile/platform-client'
import type { z } from 'zod'
import { uuidList } from '../lists.ts'

export const SYNC_JOB = 'studio.git.sync'

/** The state of one branch: the commit up to which its folder is taken over, and what stands in the folder there. */
export interface Place {
  /** The version that stands there; 0 when none does. */
  version: number
  /** Null before the branch was looked at for the first time. */
  commit: string | null
  /** Git changed too: the versions up to this one have to go into one commit, with everything that Git has. */
  together: number | null
}

/** The branch of the pull request. `number` is null between the first commit and the request. */
export interface RequestPlace extends Place {
  commit: string
  branch: string
  number: number | null
  url: string | null
  open: boolean
}

export type Problem = Omit<StudioGitProblem, 'url'>
/** `code`: the problem that it answers. */
export type Decision = z.output<typeof StudioGitDecide> & { code: StudioGitProblemCode }

export type LinkStart = 'begin' | 'make' | 'take' | 'delete'

export interface LinkRow {
  projectId: string
  /** The project of the main branch: itself for that one. */
  mainId: string
  repositoryId: string
  folder: string
  branch: string
  mode: StudioGitMode
  connectedBy: string | null
  connectedByName: string | null
  connectedAt: Date
  place: Place
  request: RequestPlace | null
  others: { total: number; names: string[] }
  problem: Problem | null
  decision: Decision | null
  decidedBy: string | null
  start: LinkStart | null
  startCommit: string | null
  /** When the repository's other branches were looked through last; of the main one alone. */
  outsideAt: Date | null
  pushedCommit: string | null
  pushedBy: string | null
  asked: number
  done: number
  leaseUntil: Date | null
  lookedAt: Date | null
  installationId: string
  provider: string
  fullName: string
  defaultBranch: string | null
  htmlUrl: string | null
  removed: boolean
  pushReportedAt: Date | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  l.project_id as "projectId", coalesce(p.branch_of, p.id) as "mainId", l.repository_id as "repositoryId", l.folder, l.branch, l.mode, l.connected_by as "connectedBy", u.display_name as "connectedByName", l.connected_at as "connectedAt",
  l.place, l.request, l.others, l.problem, l.decision, l.decided_by as "decidedBy", l.start, l.start_commit as "startCommit", (l.outside->>'at')::timestamptz as "outsideAt", l.pushed_commit as "pushedCommit", l.pushed_by as "pushedBy", l.asked, l.done, l.lease_until as "leaseUntil",
  l.looked_at as "lookedAt", r.installation_id as "installationId", r.provider, r.full_name as "fullName", r.default_branch as "defaultBranch", r.html_url as "htmlUrl", (r.removed_at is not null) as removed,
  r.push_reported_at as "pushReportedAt"
  from studio_git_links l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id join repositories r on r.org_id = l.org_id and r.id = l.repository_id left join users u on u.id = l.connected_by`

export async function findLink(tx: OrgTx, projectId: string): Promise<LinkRow | null> {
  const [row] = await tx.named('studio.git.link')<LinkRow>`select ${COLUMNS(tx)} where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`
  return row ?? null
}

export interface NewLink {
  repositoryId: string
  folder: string
  branch: string
  mode: StudioGitMode
  place: Place
  userId: string | null
  at: Date
  start?: LinkStart | null
  startCommit?: string | null
}

/** Connects the project, or connects it with another place, where everything begins again. */
export async function putLink(tx: OrgTx, projectId: string, l: NewLink): Promise<void> {
  await tx.named('studio.git.forget_commits')`delete from studio_git_commits where org_id = ${tx.orgId} and project_id = ${projectId}`
  await tx.named('studio.git.connect')`
    insert into studio_git_links (org_id, project_id, repository_id, folder, branch, mode, connected_by, connected_at, place, start, start_commit)
    values (${tx.orgId}, ${projectId}, ${l.repositoryId}, ${l.folder}, ${l.branch}, ${l.mode}, ${l.userId}, ${l.at}, ${l.place}::jsonb, ${l.start ?? null}, ${l.startCommit ?? null})
    on conflict (org_id, project_id) do update set repository_id = excluded.repository_id, folder = excluded.folder, branch = excluded.branch, mode = excluded.mode, connected_by = excluded.connected_by,
      connected_at = excluded.connected_at, place = excluded.place, request = null, others = default, problem = null, decision = null, decided_by = null, pushed_commit = null, pushed_by = null, lease_id = null,
      lease_until = null, looked_at = null, start = excluded.start, start_commit = excluded.start_commit, outside = null, asked = studio_git_links.asked + 1`
}

/**
 * From now on another way for new versions. A pull request that is open stays open at the host, and nothing is written to it any more. A
 * job that works on the project right now stops at its next step.
 */
export async function changeMode(tx: OrgTx, projectId: string, mode: StudioGitMode): Promise<void> {
  await tx.named('studio.git.mode')`update studio_git_links set mode = ${mode}, request = null, lease_id = null, lease_until = null where org_id = ${tx.orgId} and project_id = ${projectId} and mode <> ${mode}`
}

/** Disconnects all branches of a project, also those that somebody deleted. */
export async function deleteLinksOf(tx: OrgTx, mainId: string): Promise<void> {
  const rows = await tx.named('studio.git.linked_branches')<{ id: string }>`
    select l.project_id as id from studio_git_links l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id where l.org_id = ${tx.orgId} and p.branch_of = ${mainId}`
  for (const { id } of rows) await deleteLink(tx, id)
}

/** What the job does first with the branch of the repository, from now on. */
export async function putStart(tx: OrgTx, projectId: string, start: LinkStart | null, commit: string | null = null): Promise<void> {
  await tx.named('studio.git.start')`update studio_git_links set start = ${start}, start_commit = ${commit}, decision = null, decided_by = null where org_id = ${tx.orgId} and project_id = ${projectId}`
}

export async function deleteLink(tx: OrgTx, projectId: string): Promise<boolean> {
  await tx.named('studio.git.forget_commits')`delete from studio_git_commits where org_id = ${tx.orgId} and project_id = ${projectId}`
  return (await tx.named('studio.git.disconnect')`delete from studio_git_links where org_id = ${tx.orgId} and project_id = ${projectId} returning 1`).length > 0
}

/** Whether one of the two is the other, or lies in it. */
const overlap = (a: string, b: string): boolean => a === b || a === '' || b === '' || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

/**
 * The other projects whose folder is this one, or is in it or around it: each would read the other's files as its own. A project that was
 * deleted lets its folder go. One project at a time is connected with a repository, so that no two of them both find it free. Of one that is
 * shut to the person, `project` is null: they hear that the folder is taken, and not by what.
 */
export async function overlappingLinks(tx: OrgTx, projectId: string, at: Pick<NewLink, 'repositoryId' | 'branch' | 'folder'>): Promise<Array<{ project: { id: string; title: string } | null; folder: string }>> {
  await tx.named('studio.git.connect_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-git:${at.repositoryId}`}, 0))`
  const taken = await forNobody(tx, async () => {
    const others = await tx.named('studio.git.folders')<{ id: string; folder: string; deleted: boolean }>`
      select p.id, l.folder, (p.deleted_at is not null) as deleted from studio_git_links l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id
      where l.org_id = ${tx.orgId} and l.repository_id = ${at.repositoryId} and l.branch = ${at.branch} and l.project_id <> ${projectId} order by l.folder`
    const near = others.filter(({ folder }) => overlap(folder, at.folder))
    for (const { id, deleted } of near) if (deleted) await deleteLink(tx, id)
    return near.filter(({ deleted }) => !deleted)
  })
  if (taken.length === 0) return []
  const seen = await tx.named('studio.git.folder_projects')<{ id: string; title: string }>`select id, title from studio_projects where org_id = ${tx.orgId} and id = any(${uuidList(tx, taken.map(({ id }) => id))})`
  const projects = new Map(seen.map((one) => [one.id, one]))
  return taken.map(({ id, folder }) => ({ project: projects.get(id) ?? null, folder }))
}

// ── what is wanted, and who does it ──────────────────────────────────────────

/** Something changed here or there: a job brings the two in step. Nothing for a project that is not connected. */
export async function askGit(queue: JobQueue, tx: OrgTx, projectId: string, runAt?: Date): Promise<boolean> {
  const [row] = await tx.named('studio.git.ask')<{ asked: number; connectedAt: Date }>`
    update studio_git_links set asked = asked + 1 where org_id = ${tx.orgId} and project_id = ${projectId} returning asked, connected_at as "connectedAt"`
  if (!row) return false
  // a project that is connected again counts from the start, and the queue takes no key a second time
  await queueSync(queue, tx, projectId, `${row.connectedAt.getTime()}:${row.asked}`, { ...(runAt && { runAt }) })
  return true
}

/** `crowded`: how many jobs in a row gave up before this one, because others pushed to the branch all the time. */
export async function queueSync(queue: JobQueue, tx: OrgTx, projectId: string, key: string, { runAt, crowded = 0 }: { runAt?: Date; crowded?: number } = {}): Promise<void> {
  await queue.enqueue({ kind: SYNC_JOB, payload: { projectId, ...(crowded > 0 && { crowded }) }, dedupeKey: `${SYNC_JOB}:${projectId}:${key}`, ...(runAt && { runAt }) }, tx)
}

/** Every step at a host is shorter than this: whoever holds a project longer without a sign is gone. */
export const LEASE_SECONDS = 300

/** Takes the project for one job; null when nothing is left to do, or when another job has it. */
export async function takeLease(tx: OrgTx, projectId: string, leaseId: string, now: Date): Promise<LinkRow | null> {
  const [held] = await tx.named('studio.git.lease')`
    update studio_git_links set lease_id = ${leaseId}, lease_until = ${new Date(now.getTime() + LEASE_SECONDS * 1000)}
    where org_id = ${tx.orgId} and project_id = ${projectId} and asked <> done and (lease_until is null or lease_until < ${now}) returning 1`
  return held ? findLink(tx, projectId) : null
}

/** What a step of a job reached. False when the job does not hold the project any more: somebody connected it with another place. */
export async function keepStep(tx: OrgTx, projectId: string, leaseId: string, now: Date, to: { place: Place; request: RequestPlace | null; others?: LinkRow['others']; started?: boolean }): Promise<boolean> {
  const rows = await tx.named('studio.git.step')`
    update studio_git_links set place = ${to.place}::jsonb, request = ${to.request}::jsonb, others = coalesce(${to.others ?? null}::jsonb, others),
      start = case when ${to.started ?? false} then null else start end, start_commit = case when ${to.started ?? false} then null else start_commit end, lease_until = ${new Date(now.getTime() + LEASE_SECONDS * 1000)}
    where org_id = ${tx.orgId} and project_id = ${projectId} and lease_id = ${leaseId} returning 1`
  return rows.length > 0
}

/** The job is through with what was asked up to `asked`. Answers whether more was asked meanwhile; then it keeps the project. */
export async function finishRound(tx: OrgTx, projectId: string, leaseId: string, now: Date, asked: number, problem: Problem | null): Promise<boolean> {
  const [row] = await tx.named('studio.git.finish')<{ more: boolean }>`
    update studio_git_links set done = ${asked}, problem = ${problem}::jsonb, looked_at = ${now}, lease_until = case when asked = ${asked} then null else lease_until end,
      decision = case when asked = ${asked} then null else decision end, decided_by = case when asked = ${asked} then null else decided_by end
    where org_id = ${tx.orgId} and project_id = ${projectId} and lease_id = ${leaseId} returning asked <> ${asked} as more`
  return row?.more ?? false
}

/** Lets go without being through: the next attempt of the job goes on. */
export async function dropLease(tx: OrgTx, projectId: string, leaseId: string, problem: Problem | null): Promise<void> {
  await tx.named('studio.git.drop_lease')`
    update studio_git_links set lease_until = null, problem = coalesce(${problem}::jsonb, problem) where org_id = ${tx.orgId} and project_id = ${projectId} and lease_id = ${leaseId}`
}

export async function putDecision(tx: OrgTx, projectId: string, decision: Decision, userId: string): Promise<void> {
  await tx.named('studio.git.decide')`
    update studio_git_links set decision = ${decision}::jsonb, decided_by = ${userId} where org_id = ${tx.orgId} and project_id = ${projectId}`
}

// ── the branches of the repository that are not the project's ────────────────

/** What a look at a branch of the repository saw. */
export interface OutsideBranch {
  commit: string
  /** The commit that it has in common with the main branch, and the version that this one had there. */
  base: string | null
  version: number | null
  /** `none`: no folder of the project; `same`: as the main branch had it; `change`: somebody changed it. */
  has: 'none' | 'same' | 'change'
  /** Somebody deleted this branch here. It does not come back by itself. */
  left?: true
  /** Why one that somebody changed did not come in by itself. */
  why?: 'same' | 'name' | 'name_taken' | 'full' | 'step'
}
export interface Outside {
  at: string
  /** The repository has more branches than are looked through, or the look goes on. */
  more: boolean
  seen: Record<string, OutsideBranch>
}

export async function outsideOf(tx: OrgTx, mainId: string): Promise<Outside | null> {
  const [row] = await tx.named('studio.git.outside')<{ outside: Outside | null }>`select outside from studio_git_links where org_id = ${tx.orgId} and project_id = ${mainId}`
  return row?.outside ?? null
}

/**
 * What a look saw, unless the project is connected to another place by now. A branch that somebody deleted here meanwhile stays marked: one
 * that `before`, when the look began, did not have yet.
 */
export async function keepOutside(tx: OrgTx, mainId: string, link: Pick<LinkRow, 'connectedAt'>, next: Outside, before: Outside | null): Promise<void> {
  const [now] = await tx.named('studio.git.outside_now')<{ outside: Outside | null }>`
    select outside from studio_git_links where org_id = ${tx.orgId} and project_id = ${mainId} and connected_at = ${link.connectedAt} for update`
  if (!now) return
  const own = await linkedNames(tx, mainId)
  const isGone = (name: string): boolean => !next.more && !next.seen[name] && before?.seen[name]?.left === true
  const left = Object.entries(now.outside?.seen ?? {}).flatMap(([name, one]) => (one.left && !isGone(name) ? [[name, { ...(next.seen[name] ?? one), left: true as const }] as const] : []))
  const seen = Object.fromEntries([...Object.entries(next.seen).filter(([name]) => !own.has(name)), ...left])
  await tx.named('studio.git.keep_outside')`update studio_git_links set outside = ${{ ...next, seen }}::jsonb where org_id = ${tx.orgId} and project_id = ${mainId}`
}

/** One branch of the repository: `null` forgets what was seen of it, because it is one of the project's now. */
export async function noteOutside(tx: OrgTx, mainId: string, name: string, seen: OutsideBranch | null): Promise<void> {
  const now = await outsideOf(tx, mainId)
  if (seen === null && !now?.seen[name]) return
  const { [name]: _, ...others } = now?.seen ?? {}
  const next: Outside = { at: now?.at ?? new Date(0).toISOString(), more: now?.more ?? false, seen: { ...others, ...(seen && { [name]: seen }) } }
  await tx.named('studio.git.note_outside')`update studio_git_links set outside = ${next}::jsonb where org_id = ${tx.orgId} and project_id = ${mainId}`
}

/** The branches of the repository that belong to branches of the project, also to those that were deleted here, and those of their pull requests. */
export async function linkedNames(tx: OrgTx, mainId: string): Promise<Set<string>> {
  const rows = await tx.named('studio.git.linked_names')<{ branch: string; request: string | null }>`
    select l.branch, l.request->>'branch' as request from studio_git_links l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id where l.org_id = ${tx.orgId} and (p.id = ${mainId} or p.branch_of = ${mainId})`
  return new Set(rows.flatMap(({ branch, request }) => (request === null ? [branch] : [branch, request])))
}

/** Who pushed the newest commit, when the host proved it and they are a member. */
export async function keepPusher(tx: OrgTx, projectId: string, commit: string | null, userId: string | null): Promise<void> {
  await tx.named('studio.git.pushed')`
    update studio_git_links set pushed_commit = ${commit}, pushed_by = (select user_id from memberships where org_id = ${tx.orgId} and user_id = ${userId}) where org_id = ${tx.orgId} and project_id = ${projectId}`
}

// ── where a branch begins in the repository ───────────────────────────────────

/** What is known of the branch from which one was made: where a new branch of the repository begins. */
export interface Beginning {
  /** Up to which commit it was taken over; null before the first look. */
  commit: string | null
  /** Its job has something to do, and nothing holds it up. */
  isAtWork: boolean
  /** The commit of the version from which the branch was made, or of the last one before it that has one; and of the first one after it. */
  at: { version: number; commit: string } | null
  after: string | null
  version: number
}

/**
 * Of the branch from which this one was made, or of the main one when that is gone or has no place in the repository. Null for the main one.
 */
export async function beginningOf(tx: OrgTx, projectId: string): Promise<Beginning | null> {
  const [row] = await tx.named('studio.git.beginning')<Beginning>`
    with source as (
      select l.project_id, l.place->>'commit' as commit, l.asked <> l.done and coalesce(l.problem->>'code' in ('main_first', 'not_answering', 'rate_limited'), true) as "isAtWork", case when l.project_id = b.made_from then b.made_from_version else b.main_version end as version
      from studio_branches b join studio_projects p on p.org_id = b.org_id and p.id = b.project_id
        join studio_git_links mine on mine.org_id = b.org_id and mine.project_id = b.project_id
        join studio_git_links l on l.org_id = b.org_id and l.repository_id = mine.repository_id and l.folder = mine.folder and l.project_id in (b.made_from, p.branch_of)
      where b.org_id = ${tx.orgId} and b.project_id = ${projectId} and p.branch_of is not null
      order by l.project_id is distinct from b.made_from limit 1
    )
    select s.commit, s."isAtWork", s.version,
      (select jsonb_build_object('version', c.version, 'commit', coalesce(c.written_commit, c.read_commit)) from studio_git_commits c
        where c.org_id = ${tx.orgId} and c.project_id = s.project_id and c.version <= s.version and coalesce(c.written_commit, c.read_commit) is not null order by c.version desc limit 1) as at,
      (select c.written_commit from studio_git_commits c where c.org_id = ${tx.orgId} and c.project_id = s.project_id and c.version > s.version and c.written_commit is not null order by c.version limit 1) as after
    from source s`
  return row ?? null
}

/** Asks for the branches that waited for this one: its commits are there now. */
export async function askWaiting(queue: JobQueue, tx: OrgTx, projectId: string): Promise<void> {
  const waiting = await tx.named('studio.git.waiting')<{ id: string }>`
    select l.project_id as id from studio_git_links l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id left join studio_branches b on b.org_id = l.org_id and b.project_id = l.project_id
    where l.org_id = ${tx.orgId} and (p.branch_of = ${projectId} or b.made_from = ${projectId}) and p.deleted_at is null and l.start = 'make' and l.problem->>'code' = 'main_first'`
  for (const { id } of waiting) await askGit(queue, tx, id)
}

// ── the commits of the versions ──────────────────────────────────────────────

export interface CommitRow {
  version: number
  readCommit: string | null
  readAuthor: string | null
  writtenCommit: string | null
  within: number | null
}

export async function keepRead(tx: OrgTx, projectId: string, version: number, commit: string, author: string | null): Promise<void> {
  await tx.named('studio.git.read')`
    insert into studio_git_commits (org_id, project_id, version, read_commit, read_author) values (${tx.orgId}, ${projectId}, ${version}, ${commit}, ${author})
    on conflict (org_id, project_id, version) do update set read_commit = excluded.read_commit, read_author = excluded.read_author`
}

/** `commit` holds `version`, and those of `with` too, which have none of their own. */
export async function keepWritten(tx: OrgTx, projectId: string, version: number, commit: string, withVersions: readonly number[]): Promise<void> {
  await tx.named('studio.git.written')`
    insert into studio_git_commits (org_id, project_id, version, written_commit) values (${tx.orgId}, ${projectId}, ${version}, ${commit})
    on conflict (org_id, project_id, version) do update set written_commit = excluded.written_commit, within = null`
  if (withVersions.length === 0) return
  await tx.named('studio.git.within')`
    insert into studio_git_commits (org_id, project_id, version, within) select ${tx.orgId}, ${projectId}, v::int, ${version} from jsonb_array_elements_text((${{ versions: withVersions }}::jsonb)->'versions') as v
    on conflict (org_id, project_id, version) do update set within = excluded.within, written_commit = null`
}

/**
 * The version that came from one of these commits (`read`) or went into it. After a commit that was read, Studio's own part of the version
 * can still be on its way.
 */
export async function versionAt(tx: OrgTx, projectId: string, commit: string, orCommit = commit): Promise<{ version: number; read: boolean } | null> {
  const [row] = await tx.named('studio.git.version_at')<{ version: number; read: boolean }>`
    select version, coalesce(written_commit not in (${commit}, ${orCommit}), true) as read from studio_git_commits
    where org_id = ${tx.orgId} and project_id = ${projectId} and (written_commit in (${commit}, ${orCommit}) or read_commit in (${commit}, ${orCommit})) order by read, version desc limit 1`
  return row ?? null
}

/** The newest versions, the newest first, with their commits. */
export function commitsOf(tx: OrgTx, projectId: string, limit: number): Promise<CommitRow[]> {
  return tx.named('studio.git.commits')<CommitRow>`
    select version, read_commit as "readCommit", read_author as "readAuthor", written_commit as "writtenCommit", within from studio_git_commits
    where org_id = ${tx.orgId} and project_id = ${projectId} order by version desc limit ${limit}`
}
