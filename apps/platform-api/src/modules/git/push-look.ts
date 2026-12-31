/**
 * RPO-2.2: a push to a repository without a webhook on GitLab, on Azure DevOps (RPO-3.3) or on Bitbucket (RPO-4). The
 * host tells nobody about it, so the platform looks at the default branch every 15 minutes:
 *
 * - `git.pushes.sweep`, every 15 minutes: one `git.pushes.look` for each such connection with a repository to look at.
 * - `git.pushes.look` (payload `{ installation_id, provider }`): one call (the default branch) for each repository, the ones
 *   looked at longest ago first, at most `LOOK_REPOSITORIES_MAX`. A branch that moved since the head known before
 *   (repository-heads.ts) queues `git.pushes.found` in the transaction that keeps the new head. The first look at a
 *   repository keeps its head and starts nothing. Where the default branch is another one than before, with another commit, it is read
 *   again: what follows the code hears of it, and no automation starts, because nobody pushed (`again`).
 * - `git.pushes.found` (payload `{ repository_id, branch, before, commit, delivery_id }`): publishes the push on the Git
 *   event bus as the webhook would, with the shape of push.ts instead of a payload. A handler that fails fails this job,
 *   which is tried again with the same delivery id. Also what read-again.ts found, of GitHub's repositories too.
 *
 * Looked at: repositories of an attached connection whose token works, that somebody uses. Used is a repository in a
 * workspace that ran in the last 14 days, one that an environment is built from (MCH-3), one whose pushes start a task (AUT-3), one
 * of whose code the platform keeps an index (WIS-1), or one connected to a live project where something happened in that time. A repository a webhook reported a push of in the last day is left out.
 * Not the whole connection: a group's connection can have a
 * webhook on some of its projects only. After a silent day it is looked at again, so a webhook that the host turned off loses
 * no push of the default branch.
 *
 * Only the default branch is looked at: a push to another branch is noticed through the webhook only. When there is no such
 * branch any more, the connection's list is refreshed, which knows the new one.
 *
 * The host's rate limit ends a look; the rest goes first in the next one. So do three answers in a row that say "not now", and
 * a token that is refused (the daily validation tells the organisation). With the host's kill switch off for the organisation
 * (`specs.gitlab_pushes`, `cloud.azure_devops`, `cloud.bitbucket`) nothing is looked at, and what was found before is not published.
 *
 * Logs: `git.pushes.looked` (counts), `git.push_found` (ids and a short commit); never a branch or a name.
 */
import type { Db, JobQueue, OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'
import { AZURE_PUSH_EVENT } from './azure-devops/events.ts'
import { BITBUCKET_PUSH_EVENT } from './bitbucket/events.ts'
import type { GitEventBus } from './event-bus.ts'
import { allAttachedInstallations } from './github/store.ts'
import { keepLook, keepNoHead, LOOKED, type HeadToLookAt } from './repository-heads.ts'
import { enqueueTokenSync } from './token-jobs.ts'

/** The hosts that are looked at: GitHub tells of every push through the App. */
export const LOOKED_AT_HOSTS = ['gitlab', 'azure_devops', 'bitbucket'] as const
export type LookedAtHost = (typeof LOOKED_AT_HOSTS)[number]
const PUSH_EVENT_OF: Readonly<Record<LookedAtHost, string>> = { gitlab: 'Push Hook', azure_devops: AZURE_PUSH_EVENT, bitbucket: BITBUCKET_PUSH_EVENT }

/** The hosts whose default branch can be asked for when something else than a push says that it is another one (read-again.ts). */
export type FoundHost = LookedAtHost | 'github'
export const isFoundHost = (provider: string | undefined): provider is FoundHost => provider === 'github' || LOOKED_AT_HOSTS.some((h) => h === provider)
const FOUND_EVENT_OF: Readonly<Record<FoundHost, string>> = { ...PUSH_EVENT_OF, github: 'push' }

export const PUSH_SWEEP_JOB = 'git.pushes.sweep'
export const PUSH_LOOK_JOB = 'git.pushes.look'
export const PUSH_FOUND_JOB = 'git.pushes.found'

export const PUSH_LOOK_EVERY_SECONDS = 15 * 60
/** A repository nobody used for this long is not looked at. */
export const LOOK_USED_DAYS = 14
/** A repository a webhook reported a push of in this time is not looked at. */
export const WEBHOOK_HEARD_HOURS = 24
/** Repositories of one connection in one look; more take turns. */
export const LOOK_REPOSITORIES_MAX = 300
const LOOK_AT_ONCE = 4
/** Answers in a row that say "not now" before a look gives up. */
const NOT_NOW_MAX = 3
/** A look asks a repository again only when its last look or delivery is older than this (a little less than the period). */
const LOOK_AGAIN_SECONDS = PUSH_LOOK_EVERY_SECONDS - 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/**
 * What a host's failure means for a look: its rate limit and a refused token end it, a few answers that say `not_now` in a
 * row too; `gone` (no such repository, or this one is closed to the token) concerns this repository only.
 */
export type LookFailure = 'limited' | 'refused' | 'not_now' | 'gone'

export interface FoundPushDeps {
  bus: GitEventBus
  /** The host's kill switch for the organisation; for GitHub, whether its App is set up. */
  enabled(orgId: string, host: FoundHost): boolean
  /** The commit a branch of a repository is at now; null when there is no such branch. GitHub's needs its name, `<owner>/<name>`. */
  headOf(orgId: string, repo: { id: string; installationId: string; fullName?: string }, branch: string, host: FoundHost): Promise<string | null>
  /** What a failure of `headOf` is; null for one that is not the host's. */
  failureOf(err: unknown): LookFailure | null
}

export interface PushLookDeps extends FoundPushDeps {
  registry?: MetricsRegistry
}

/** What `git.pushes.found` publishes. */
interface FoundPush {
  repository_id: string
  branch: string
  /** The commit known before; null when none was. */
  before: string | null
  commit: string
  delivery_id: string
  /** Nobody pushed: the default branch is another one, or the repository can be read again. */
  again?: boolean
}

/** Queues what a look found, in the transaction that keeps the new head. */
export async function enqueueFoundPush(queue: Pick<JobQueue, 'enqueue'>, tx: OrgTx, found: FoundPush): Promise<void> {
  await queue.enqueue({ kind: PUSH_FOUND_JOB, payload: { ...found }, dedupeKey: `${PUSH_FOUND_JOB}:${found.delivery_id}`, maxAttempts: 8 }, tx)
}

/** The repositories of a connection to look at now, the ones looked at longest ago first. */
export async function repositoriesToLookAt(tx: OrgTx, installationId: string, now: Date, limit = LOOK_REPOSITORIES_MAX): Promise<HeadToLookAt[]> {
  const usedSince = new Date(now.getTime() - LOOK_USED_DAYS * 86_400_000)
  const heardSince = new Date(now.getTime() - WEBHOOK_HEARD_HOURS * 3_600_000)
  const lookedBefore = new Date(now.getTime() - LOOK_AGAIN_SECONDS * 1000)
  return tx.named('git.pushes.to_look_at')<HeadToLookAt>`
    select r.id, r.installation_id as "installationId", r.default_branch as "defaultBranch", r.head_branch as "headBranch", r.head_commit as "headCommit"
    from repositories r
    join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
    join git_token_credentials t on t.org_id = r.org_id and t.installation_id = r.installation_id
    where r.org_id = ${tx.orgId} and r.installation_id = ${installationId} and r.provider = i.provider and i.provider in ('gitlab', 'azure_devops', 'bitbucket')
      and r.removed_at is null and not r.archived and r.default_branch is not null
      and i.removed_at is null and i.suspended_at is null and t.state = 'valid'
      and (r.push_reported_at is null or r.push_reported_at < ${heardSince})
      and (r.head_checked_at is null or r.head_checked_at < ${lookedBefore})
      and (
        exists (
          select 1 from workspace_repositories wr join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id
          where wr.org_id = r.org_id and wr.repository_id = r.id and w.deleted_at is null and coalesce(w.last_active_at, w.created_at) >= ${usedSince}
        )
        or exists (
          select 1 from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = r.org_id and c.git_repository_id = r.id and p.archived_at is null
            and greatest(c.created_at, p.updated_at, (select a.at from spec_activity a where a.org_id = p.org_id and a.project_id = p.id order by a.id desc limit 1)) >= ${usedSince}
        )
        or exists (
          select 1 from environment_repositories er join environments e on e.org_id = er.org_id and e.id = er.environment_id
          where er.org_id = r.org_id and er.repository_id = r.id and e.deleted_at is null and 'change' = any(e.rebuild)
        )
        or exists (
          select 1 from cowork_task_starts s join workspaces w on w.org_id = s.org_id and w.id = s.workspace_id
          where s.org_id = r.org_id and s.kind = 'trigger' and s.enabled and s.source_id = r.id and s.event = 'code_push' and w.deleted_at is null
        )
        or exists (
          select 1 from hosted_code_indexes h where h.org_id = r.org_id and h.repository_id = r.id and h.state not in ('off', 'over_limit')
        )
      )
    order by r.head_checked_at nulls first, r.id
    limit ${limit}`
}

/** The delivery id of a push a look found: the same for each try of its job, another one when the branch comes back to the commit later. */
const foundId = (repositoryId: string, commit: string, at: Date) => `${LOOKED}${repositoryId}:${commit.slice(0, 12)}:${Math.floor(at.getTime() / 1000)}`

export interface LookResult {
  looked: number
  found: number
  /** Why the look ended before the last repository; null when it did not. */
  stopped: Exclude<LookFailure, 'gone'> | null
}

/** Looks at the repositories of one connection once. */
export async function lookForPushes(deps: Pick<PushLookDeps, 'headOf' | 'failureOf'>, db: Db, queue: JobQueue, orgId: string, connection: { id: string; host: LookedAtHost }, now: () => Date): Promise<LookResult> {
  const repos = await db.withOrg(orgId, (tx) => repositoriesToLookAt(tx, connection.id, now()), { name: 'git.pushes.to_look_at' })
  const out: LookResult = { looked: 0, found: 0, stopped: null }
  let notNow = 0
  /** The branch, or the repository, is not there: the list says what is there now. Once a day, since an empty repository has no branch. */
  const noBranch = async (tx: OrgTx, repo: HeadToLookAt, at: Date) => {
    await enqueueTokenSync(queue, tx, connection.id, `no-branch:${repo.id}:${repo.defaultBranch}:${at.toISOString().slice(0, 10)}`)
    await keepNoHead(tx, repo.id, at)
  }
  for (let i = 0; i < repos.length && !out.stopped; i += LOOK_AT_ONCE) {
    await Promise.all(
      repos.slice(i, i + LOOK_AT_ONCE).map(async (repo) => {
        let commit: string | null
        try {
          commit = await deps.headOf(orgId, repo, repo.defaultBranch, connection.host)
        } catch (err) {
          const f = deps.failureOf(err)
          if (!f) throw err
          if (f === 'limited' || f === 'refused') {
            out.stopped = f
            return
          }
          if (f === 'not_now' && ++notNow >= NOT_NOW_MAX) out.stopped ??= 'not_now'
          // it goes to the end of the line, so that a few repositories that always fail keep no others from their turn
          await db.withOrg(orgId, (tx) => (f === 'gone' ? noBranch(tx, repo, now()) : keepNoHead(tx, repo.id, now())), { name: 'git.pushes.no_head' })
          return
        }
        notNow = 0
        out.looked += 1
        const at = now()
        const source = commit === null ? '' : foundId(repo.id, commit, at)
        const kept = await db.withOrg(
          orgId,
          async (tx) => {
            if (commit === null) return noBranch(tx, repo, at)
            const r = await keepLook(tx, repo, { commit, source, at })
            if (r !== 'moved' && r !== 'switched') return r
            await enqueueFoundPush(queue, tx, { repository_id: repo.id, branch: repo.defaultBranch, before: repo.headCommit, commit, delivery_id: source, ...(r === 'switched' ? { again: true } : {}) })
            return r
          },
          { name: 'git.pushes.looked' },
        )
        if (kept === 'moved' || kept === 'switched') out.found += 1
      }),
    )
  }
  return out
}

/** Publishes a push a look found, unless the repository is gone or the switch is off meanwhile. */
export async function publishFoundPush(deps: Pick<PushLookDeps, 'bus' | 'enabled'>, db: Db, orgId: string, payload: Record<string, unknown>, ctx: Pick<JobContext, 'log'>): Promise<boolean> {
  const { repository_id: repositoryId, branch, before, commit, delivery_id: deliveryId } = payload
  const isAgain = payload.again === true
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof branch !== 'string' || typeof deliveryId !== 'string' || typeof commit !== 'string' || !COMMIT.test(commit) || (isAgain && before === null ? false : typeof before !== 'string' || !COMMIT.test(before))) {
    throw new Error(`${PUSH_FOUND_JOB} needs repository_id, branch, before, commit and delivery_id`)
  }
  const [repo] = await db.withOrg(orgId, (tx) => tx.named('git.pushes.repository')<{ provider: string }>`select provider from repositories where org_id = ${tx.orgId} and id = ${repositoryId} and removed_at is null`, { name: 'git.pushes.repository' })
  const host = repo?.provider
  if (!isFoundHost(host) || !deps.enabled(orgId, host)) return false
  await deps.bus.publish({
    provider: host,
    orgId,
    repositoryId,
    event: FOUND_EVENT_OF[host],
    action: null,
    deliveryId,
    payload: null,
    push: { branch, tag: null, change: 'updated', forced: null, before: typeof before === 'string' ? before : null, after: commit, files: [], complete: false, defaultBranch: branch, ...(isAgain ? { again: true as const } : {}) },
  })
  ctx.log.info(isAgain ? 'The default branch of a repository is read again' : 'A push that no webhook told of was found', { event: 'git.push_found', provider: host, org_id: orgId, repository_id: repositoryId, delivery_id: deliveryId, commit: commit.slice(0, 12) })
  return true
}

const counters = new WeakMap<MetricsRegistry, Counter>()
function looksCounter(registry: MetricsRegistry): Counter {
  let c = counters.get(registry)
  if (!c) {
    c = registry.counter('git_push_looks_total', 'Looks at the connections of GitLab, Azure DevOps and Bitbucket without a webhook for pushes, by result (done, limited, refused, not_now; RPO-2.2).', ['result'])
    counters.set(registry, c)
  }
  return c
}

/** Registers the three jobs (worker role). */
export function registerPushLook(registry: JobRegistry, deps: () => PushLookDeps): void {
  if (registry.has(PUSH_SWEEP_JOB)) return
  registry.register(PUSH_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: PUSH_LOOK_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const d = deps()
      const now = ctx.now()
      const slot = Math.floor(now.getTime() / 1000 / PUSH_LOOK_EVERY_SECONDS)
      let connections = 0
      for (const host of LOOKED_AT_HOSTS) {
        for (const { orgId, id } of await allAttachedInstallations(ctx.db, [host])) {
          if (!d.enabled(orgId, host)) continue
          const due = await ctx.db.withOrg(orgId, (tx) => repositoriesToLookAt(tx, id, now, 1), { name: 'git.pushes.sweep' })
          if (due.length === 0) continue
          connections += 1
          await ctx.queue.enqueue({ kind: PUSH_LOOK_JOB, orgId, payload: { installation_id: id, provider: host }, dedupeKey: `${PUSH_LOOK_JOB}:${id}:${slot}`, maxAttempts: 2 })
        }
      }
      if (connections > 0) ctx.log.info('Connections without a webhook are looked at for pushes', { event: 'git.pushes.sweep', connections })
    },
  })
  registry.register(PUSH_LOOK_JOB, {
    samplePayload: { installation_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a', provider: 'gitlab' },
    maxAttempts: 2,
    async handler(payload, ctx) {
      const installationId = String(payload.installation_id ?? '')
      if (!ctx.orgId || !UUID.test(installationId)) throw new Error(`${PUSH_LOOK_JOB} needs an organisation and installation_id`)
      // a job from before RPO-3.3 names no host
      const host = LOOKED_AT_HOSTS.find((h) => h === payload.provider) ?? 'gitlab'
      const d = deps()
      if (!d.enabled(ctx.orgId, host)) return
      const r = await lookForPushes(d, ctx.db, ctx.queue, ctx.orgId, { id: installationId, host }, ctx.now)
      if (d.registry) looksCounter(d.registry).inc({ result: r.stopped ?? 'done' })
      ctx.log[r.stopped ? 'warn' : 'info']('A connection was looked at for pushes', { event: 'git.pushes.looked', provider: host, org_id: ctx.orgId, installation_id: installationId, repositories: r.looked, found: r.found, ...(r.stopped ? { stopped: r.stopped } : {}) })
    },
  })
  registry.register(PUSH_FOUND_JOB, {
    samplePayload: {
      repository_id: '01934f5e-7a1b-7c3d-8e9f-00000000000b',
      branch: 'main',
      before: '6113728f27ae82c7b1a177c8d03f9e96e0adf246',
      commit: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c',
      delivery_id: 'look:01934f5e-7a1b-7c3d-8e9f-00000000000b:0d1a26e67d8f:1798000000',
    },
    maxAttempts: 8,
    async handler(payload, ctx) {
      if (!ctx.orgId) throw new Error(`${PUSH_FOUND_JOB} needs the job's organisation`)
      await publishFoundPush(deps(), ctx.db, ctx.orgId, payload, ctx)
    },
  })
}
