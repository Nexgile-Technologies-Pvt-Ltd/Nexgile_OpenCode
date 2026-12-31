/**
 * What the Git hosts tell (STU-11): a push to a branch with a project's folder, and a pull request of a project that somebody merged or
 * closed. Both only ask the job to look (`sync.ts`), which reads the branch itself: of two pushes close together, the newer one counts.
 *
 * A push is the only moment at which a host says who it was, and only GitHub does so in a way that proves a person here: the account that
 * pushed, which a member linked. The names in the commits can be anything.
 *
 * A push to a branch that is none of a project's asks for a look at the branches of the repository (BLD-8, `outside.ts`).
 */
import { createHash } from 'node:crypto'
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../../modules/git/host-pull-requests.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { closedPullRequest } from '../../specs/repo-sync/webhook.ts'
import { inFolder } from './folder.ts'
import { askRequest } from '../promotions/request.ts'
import { askGit, keepPusher } from './links.ts'
import { OWN_BRANCHES, queueBranches } from './outside.ts'

export interface StudioPushOptions {
  bus: GitEventBus
  db: Db
  queue: JobQueue
  /** The flag `studio.enabled` for an organisation. */
  enabled: (orgId: string) => boolean
  /** Whether projects have branches there (`studio.gaps.lib`). */
  hasBranches: (orgId: string) => boolean
}

/** Asks for the projects whose folder this push may have changed; returns them. */
export async function noticePush(o: Pick<StudioPushOptions, 'db' | 'queue' | 'enabled' | 'hasBranches'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push?.branch || !repositoryId || !o.enabled(e.orgId)) return []
  const { branch, after, complete, files } = push
  if (o.hasBranches(e.orgId)) await noticeOutside(o, e, repositoryId, { branch, after, complete, files })
  const found = await o.db.withOrg(
    e.orgId,
    (tx) => tx.named('studio.git.pushed_to')<{ projectId: string; folder: string }>`
      select l.project_id as "projectId", l.folder from studio_git_links l
      where l.org_id = ${tx.orgId} and l.repository_id = ${repositoryId} and (l.branch = ${branch} or l.request->>'branch' = ${branch})
        and (${after}::text is null or (l.place->>'commit' is distinct from ${after} and l.request->>'commit' is distinct from ${after}))
        and not exists (select 1 from studio_git_commits c where c.org_id = l.org_id and c.project_id = l.project_id and c.written_commit = ${after})
      order by l.project_id`,
    { name: 'studio.git.pushed_to' },
  )
  const links = found.filter(({ folder }) => !complete || folder === '' || files.some((file) => file.startsWith(inFolder(folder, ''))))
  if (links.length === 0) return []
  const userId = after === null ? null : await pusherOf(o.db, e)
  await o.db.withOrg(
    e.orgId,
    async (tx) => {
      for (const { projectId } of links) {
        await keepPusher(tx, projectId, after, userId)
        await askGit(o.queue, tx, projectId)
      }
    },
    { name: 'studio.git.pushed' },
  )
  return links.map(({ projectId }) => projectId)
}

/** Asks for the pull request with this branch, with which somebody brings a branch of a project into another one (BLD-9), unless Studio itself wrote `commit`. */
async function askPromotions(queue: JobQueue, tx: OrgTx, repositoryId: string, branch: string, commit: string | null): Promise<void> {
  const found = await tx.named('studio.git.promotions_of_branch')<{ id: string }>`
    select r.id from studio_promotions r join studio_git_links l on l.org_id = r.org_id and l.project_id = r.target_id
    where r.org_id = ${tx.orgId} and r.state = 'open' and l.repository_id = ${repositoryId} and r.request->>'branch' = ${branch} and (${commit}::text is null or r.request->>'commit' is distinct from ${commit})`
  for (const { id } of found) await askRequest(queue, tx, id)
}

/** A push to a branch that no branch of a project follows: the projects in that repository look for it. */
async function noticeOutside(o: Pick<StudioPushOptions, 'db' | 'queue'>, e: GitEvent, repositoryId: string, { branch, after, complete, files }: { branch: string; after: string | null; complete: boolean; files: string[] }): Promise<void> {
  if (branch.startsWith(OWN_BRANCHES)) {
    await o.db.withOrg(e.orgId, (tx) => askPromotions(o.queue, tx, repositoryId, branch, after), { name: 'studio.git.pushed_to_promotion' })
    return
  }
  const found = await o.db.withOrg(
    e.orgId,
    (tx) => tx.named('studio.git.pushed_beside')<{ projectId: string; folder: string; isSeen: boolean }>`
      select l.project_id as "projectId", l.folder, coalesce(jsonb_exists(l.outside->'seen', ${branch}), false) as "isSeen" from studio_git_links l
        join studio_projects p on p.org_id = l.org_id and p.id = l.project_id and p.branch_of is null and p.deleted_at is null
      where l.org_id = ${tx.orgId} and l.repository_id = ${repositoryId} and l.place->>'commit' is not null and l.outside->'seen'->${branch}->>'commit' is distinct from ${after}
        and not exists (select 1 from studio_git_links o join studio_projects b on b.org_id = o.org_id and b.id = o.project_id
          where o.org_id = l.org_id and o.repository_id = l.repository_id and (b.id = p.id or b.branch_of = p.id) and (o.branch = ${branch} or o.request->>'branch' = ${branch}))
      order by l.project_id`,
    { name: 'studio.git.pushed_beside' },
  )
  const projects = found.filter(({ folder, isSeen }) => !isSeen || !complete || folder === '' || files.some((file) => file.startsWith(inFolder(folder, ''))))
  if (projects.length === 0) return
  // a name can be longer than the key of a job
  const nameKey = createHash('sha256').update(branch).digest('hex').slice(0, 32)
  const userId = after === null ? null : await pusherOf(o.db, e)
  await o.db.withOrg(
    e.orgId,
    async (tx) => {
      for (const { projectId } of projects) await queueBranches(o.queue, tx, projectId, `push:${nameKey}:${after ?? crypto.randomUUID()}`, after === null ? {} : { pushed: { branch, commit: after, userId } })
    },
    { name: 'studio.git.pushed_beside' },
  )
}

/** The person who linked the GitHub account that pushed. */
async function pusherOf(db: Db, e: GitEvent): Promise<string | null> {
  if (e.provider !== 'github') return null
  const sender = (e.payload as { sender?: { id?: unknown; type?: unknown } } | null)?.sender
  if (sender?.type !== 'User' || !Number.isSafeInteger(sender.id)) return null
  const [row] = await db.system(
    'studio.git',
    (tx) => tx.named('studio.git.pusher')<{ userId: string }>`select user_id as "userId" from user_git_identities where provider = 'github' and host_user_id = ${sender.id as number}`,
    { name: 'studio.git.pusher' },
  )
  return row?.userId ?? null
}

/** Asks for the project whose pull request this event ended; returns it. */
export async function noticePullRequest(o: Pick<StudioPushOptions, 'db' | 'queue' | 'enabled'>, e: GitEvent): Promise<string[]> {
  const closed = closedPullRequest(e)
  const { repositoryId } = e
  if (!closed || !repositoryId || !o.enabled(e.orgId)) return []
  return o.db.withOrg(
    e.orgId,
    async (tx: OrgTx) => {
      const links = await tx.named('studio.git.request_ended')<{ projectId: string }>`
        select project_id as "projectId" from studio_git_links where org_id = ${tx.orgId} and repository_id = ${repositoryId} and request->>'branch' = ${closed.branch} and (request->>'number')::int = ${closed.number}`
      for (const { projectId } of links) await askGit(o.queue, tx, projectId)
      // BLD-9: the one with which somebody brings a branch into another
      await askPromotions(o.queue, tx, repositoryId, closed.branch, null)
      return links.map(({ projectId }) => projectId)
    },
    { name: 'studio.git.request_ended' },
  )
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); registering again on the same bus replaces the subscription. */
export function registerStudioGitPushes(o: StudioPushOptions): () => void {
  registered.get(o.bus)?.()
  const offs = [
    o.bus.subscribe('studio.git.pushes', { events: PUSH_EVENTS }, async (e) => void (await noticePush(o, e))),
    o.bus.subscribe('studio.git.requests', { events: ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] }, async (e) => void (await noticePullRequest(o, e))),
  ]
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    registered.delete(o.bus)
    for (const off of offs) off()
  }
  registered.set(o.bus, remove)
  return remove
}
