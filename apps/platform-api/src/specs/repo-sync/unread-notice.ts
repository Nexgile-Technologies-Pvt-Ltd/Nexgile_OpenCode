/**
 * QAL-2: the notice that a repository of a project cannot be read any more (`specs.repositories.tell_unread`): the GitHub App was suspended,
 * uninstalled or taken from the repository, the repository is gone from its host, or a connection was removed. Nothing new is read from then
 * on, and until somebody opens a page nobody would know. A refused access token is told of by `git.token_invalid`.
 *
 * To the Owners and Admins of the projects that use the repository, those of the organisation among them, because only they can give the
 * access again: one notice for each person, however many repositories and projects it is about. It is sent `WAIT_MS` after the access ended,
 * and only about what still cannot be read then: an app that is moved from one account to another, or a choice that is taken back at once,
 * is nobody's business.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { RepositoryUnreadReason } from '@nexgile/platform-client'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { registerRepositoriesRemovedHook } from '../../modules/git/hooks.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { projectPeople } from '../approvals.ts'
import { ofPeople, readOnlyRow } from '../authz.ts'
import { unreadColumns } from './unread.ts'

export const TELL_UNREAD_JOB = 'specs.repositories.tell_unread'
/** Also the name of the hook of removed repositories. */
export const UNREAD_SUBSCRIBER = 'specs.repositories.unread'
export const WAIT_MS = 10 * 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

interface Ended {
  installationId: string
  /** The moment at which the access ended, as the rows have it. */
  since: Date
  /** Who took it away in Nexgile: they know. */
  byUserId?: string | null
}

const keyOf = (e: Ended) => `${e.installationId}:${e.since.getTime()}`

/** Queues the notice about the repositories of a connection whose access ended at `since`. */
export async function askToTellUnread(queue: Pick<JobQueue, 'enqueue'>, tx: OrgTx, ended: Ended, now: number): Promise<void> {
  await queue.enqueue(
    {
      kind: TELL_UNREAD_JOB,
      orgId: tx.orgId,
      payload: { installationId: ended.installationId, since: ended.since.toISOString(), byUserId: ended.byUserId ?? null },
      runAt: new Date(now + WAIT_MS),
      dedupeKey: `${TELL_UNREAD_JOB}:${keyOf(ended)}`,
    },
    tx,
  )
}

export interface UnreadNoticeEnv {
  db: Db
  notifier: SpecsNotifier
  logger: Pick<Logger, 'info'>
}

interface OfProject {
  projectId: string
  projectKey: string
  repositories: number
  why: Exclude<RepositoryUnreadReason, 'refused'>
}

/** Tells everybody once; returns how many people. Safe to run again. */
export async function tellOfUnread(env: UnreadNoticeEnv, orgId: string, ended: Ended): Promise<number> {
  const told = await env.db.withOrg(
    orgId,
    async (tx) => {
      const projects = await tx.named('specs.repositories.tell_unread')<OfProject>`
        select x.id as "projectId", x.key as "projectKey", count(*)::int as repositories, min(x."unreadWhy") as why from (
          select p.id, p.key, ${unreadColumns(tx)}
          from repositories r join spec_project_repositories c on c.org_id = r.org_id and c.git_repository_id = r.id
          join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
          where r.org_id = ${tx.orgId} and r.installation_id = ${ended.installationId} and p.archived_at is null and ${ofPeople(tx)} and not ${readOnlyRow(tx)}) x
        where x."unreadWhy" in ('removed', 'suspended') and date_trunc('milliseconds', x."unreadSince") = ${ended.since}::timestamptz
        group by x.id, x.key order by x.key, x.id`
      if (projects.length === 0) return 0
      const repairers = new Set((await tx.named('specs.repositories.tell_unread_repairers')<{ userId: string }>`
        select user_id::text as "userId" from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`).map((r) => r.userId))
      const theirs = new Map<string, OfProject[]>()
      for (const project of projects) {
        for (const { userId, role } of await projectPeople(tx, project.projectId)) {
          if ((role !== 'owner' && role !== 'admin') || userId === ended.byUserId) continue
          theirs.set(userId, [...(theirs.get(userId) ?? []), project])
        }
      }
      for (const [userId, [first, ...others]] of theirs) {
        await env.notifier.notify(tx, {
          type: 'specs.repositories.unread',
          orgId: tx.orgId,
          recipients: [userId],
          payload: { ...first!, ...(others.length > 0 ? { elsewhere: others.length } : {}), mayRepair: repairers.has(userId) },
          dedupeKey: `repositories-unread:${keyOf(ended)}`,
        })
      }
      return theirs.size
    },
    { name: 'specs.repositories.tell_unread' },
  )
  if (told > 0) env.logger.info('People were told that repositories of their projects cannot be read any more', { event: 'specs.repositories.unread_told', org_id: orgId, installation_id: ended.installationId, people: told })
  return told
}

export function registerUnreadNotice(registry: JobRegistry, envOf: () => UnreadNoticeEnv): void {
  if (registry.has(TELL_UNREAD_JOB)) return
  registry.register(TELL_UNREAD_JOB, {
    samplePayload: { installationId: '00000000-0000-4000-8000-000000000001', since: '2026-12-29T00:00:00.000Z', byUserId: null },
    maxAttempts: 5,
    async handler(payload, ctx) {
      const { installationId, since, byUserId } = payload
      const at = typeof since === 'string' ? new Date(since) : null
      if (!ctx.orgId || typeof installationId !== 'string' || !UUID.test(installationId) || !at || Number.isNaN(at.getTime())) return
      await tellOfUnread({ ...envOf(), db: ctx.db }, ctx.orgId, { installationId, since: at, byUserId: typeof byUserId === 'string' ? byUserId : null })
    },
  })
}

export interface FollowUnreadOptions {
  bus: GitEventBus
  db: Db
  queue: Pick<JobQueue, 'enqueue'>
  now: () => number
}

const externalIdOf = (payload: unknown): string | null => {
  const id = (payload as { installation?: { id?: unknown } } | null)?.installation?.id
  return typeof id === 'number' || typeof id === 'string' ? String(id) : null
}

let remover: (() => void) | null = null

/** Follows what ends an access (worker role): repositories that were removed, and an app that was suspended. Again: in place of the one before. */
export function followUnread(o: FollowUnreadOptions): () => void {
  remover?.()
  const removeHook = registerRepositoriesRemovedHook(UNREAD_SUBSCRIBER, async (event) => {
    await o.db.withOrg(event.orgId, (tx) => askToTellUnread(o.queue, tx, { installationId: event.installationId, since: event.removedAt, byUserId: event.byUserId }, o.now()), { name: 'specs.repositories.removed' })
  })
  const removeSubscription = o.bus.subscribe(UNREAD_SUBSCRIBER, { provider: 'github', events: ['installation'] }, async (e) => {
    const externalId = e.action === 'suspend' ? externalIdOf(e.payload) : null
    if (externalId === null) return
    await o.db.withOrg(
      e.orgId,
      async (tx) => {
        const [app] = await tx.named('specs.repositories.suspended_app')<{ id: string; since: Date }>`
          select id, suspended_at as since from git_installations
          where org_id = ${tx.orgId} and provider = 'github' and external_id = ${externalId} and removed_at is null and suspended_at is not null`
        if (app) await askToTellUnread(o.queue, tx, { installationId: app.id, since: new Date(app.since) }, o.now())
      },
      { name: 'specs.repositories.suspended' },
    )
  })
  const remove = () => {
    if (remover !== remove) return
    remover = null
    removeHook()
    removeSubscription()
  }
  remover = remove
  return remove
}
