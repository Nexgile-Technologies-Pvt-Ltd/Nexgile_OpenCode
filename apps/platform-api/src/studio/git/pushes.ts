/**
 * What the Git hosts tell (STU-11): a push to a branch with a project's folder, and a pull request of a project that somebody merged or
 * closed. Both only ask the job to look (`sync.ts`), which reads the branch itself: of two pushes close together, the newer one counts.
 *
 * A push is the only moment at which a host says who it was, and only GitHub does so in a way that proves a person here: the account that
 * pushed, which a member linked. The names in the commits can be anything.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../../modules/git/host-pull-requests.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { closedPullRequest } from '../../specs/repo-sync/webhook.ts'
import { inFolder } from './folder.ts'
import { askGit } from './links.ts'

export interface StudioPushOptions {
  bus: GitEventBus
  db: Db
  queue: JobQueue
  /** The flag `studio.enabled` for an organisation. */
  enabled: (orgId: string) => boolean
}

/** Asks for the projects whose folder this push may have changed; returns them. */
export async function noticePush(o: Pick<StudioPushOptions, 'db' | 'queue' | 'enabled'>, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (!push?.branch || !repositoryId || !o.enabled(e.orgId)) return []
  const { branch, after, complete, files } = push
  const found = await o.db.withOrg(
    e.orgId,
    (tx) => tx.named('studio.git.pushed_to')<{ projectId: string; folder: string }>`
      select l.project_id as "projectId", l.folder from studio_git_links l
      where l.org_id = ${tx.orgId} and l.repository_id = ${repositoryId} and (l.branch = ${branch} or l.request->>'branch' = ${branch})
        and l.place->>'commit' is distinct from ${after} and l.request->>'commit' is distinct from ${after}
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
        await tx.named('studio.git.pushed')`
          update studio_git_links set pushed_commit = ${after}, pushed_by = (select user_id from memberships where org_id = ${tx.orgId} and user_id = ${userId}) where org_id = ${tx.orgId} and project_id = ${projectId}`
        await askGit(o.queue, tx, projectId)
      }
    },
    { name: 'studio.git.pushed' },
  )
  return links.map(({ projectId }) => projectId)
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
