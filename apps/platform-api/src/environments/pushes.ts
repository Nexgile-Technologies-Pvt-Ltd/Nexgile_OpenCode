/**
 * Changes that make a build old (MCH-3): a push to the default branch of a repository that an environment is built from, when it changed the
 * description, a lock file or a file that the description watches (`reasonToBuild`). Pushes of every host come over the Git event bus.
 *
 * GitHub names the files of a push in its message, most of the time. When a message does not have them all, `environments.changed` asks the host for
 * the difference of the two commits; when the host cannot tell it either, the environment is built: a build too many costs minutes, one too few leaves
 * people with old packages and without a word about it.
 *
 * A push told twice is one build: `wantBuild` only writes down that one is wanted, and a commit that is built already is not wanted again.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { reasonToBuild } from '@nexgile/shared/environments'
import { repositoryOf } from '../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS } from '../modules/git/host-pull-requests.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../modules/git/push.ts'
import { failureOf } from '../specs/design-docs/link-check.ts'
import { pullRequestNumbersOf } from '../specs/github/pr-sync.ts'
import type { GitHostClient } from '../specs/repo-sync/git-host.ts'
import type { RepositoryPlace } from '../specs/repo-sync/hosts.ts'
import { pathsOfPush } from '../specs/repo-sync/push-files.ts'
import { ownerAndName } from '../specs/repo-sync/store.ts'
import { wantBuild } from './due.ts'
import type { EnvironmentsEnv } from './env.ts'
import { lookAtPullRequests } from './propose/store.ts'

export const PUSH_SUBSCRIBER = 'environments.pushes'
/** A pull request of "Write it for me" that is closed without a merge is no push. */
export const PULL_REQUEST_SUBSCRIBER = 'environments.pull_requests'
const PULL_REQUEST_EVENTS = ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS] as const
export const CHANGED_JOB = 'environments.changed'
const CHANGED_ATTEMPTS = 6

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export interface PushesEnv extends Pick<EnvironmentsEnv, 'db' | 'now' | 'flagOn' | 'logger'> {
  bus: GitEventBus
  queue?: JobQueue
}

interface Follower {
  id: string
  folder: string
  watch: string[]
  isMain: boolean
}

/** The environments that are built from the repository and follow its changes. */
const followers = (tx: OrgTx, repositoryId: string): Promise<Follower[]> => tx.named('environments.followers')<Follower>`
  select e.id, e.folder, to_jsonb(e.watch) as watch, er.position = 0 as "isMain" from environment_repositories er join environments e on e.org_id = er.org_id and e.id = er.environment_id
  where er.org_id = ${tx.orgId} and er.repository_id = ${repositoryId} and e.deleted_at is null and 'change' = any(e.rebuild) order by e.id`

/** Notes the builds that a change asks for. `paths`: null when nobody can say what changed. Answers how many. */
export async function noteChange(env: Pick<EnvironmentsEnv, 'now' | 'logger'>, tx: OrgTx, change: { repositoryId: string; commit: string; paths: readonly string[] | null }): Promise<number> {
  let wanted = 0
  for (const e of await followers(tx, change.repositoryId)) {
    // The described folder and the watched files are of the main repository; of the others the lock files count
    const why = change.paths === null ? ({ reason: 'pushed', path: null } as const) : reasonToBuild(change.paths, e.isMain ? e.folder : '', e.isMain ? e.watch : [])
    if (!why) continue
    const [built] = await tx.named('environments.built_already')`
      select 1 from environment_builds b where b.org_id = ${tx.orgId} and b.environment_id = ${e.id} and b.state in ('building', 'copying', 'good')
        and b.number = (select max(number) from environment_builds n where n.org_id = b.org_id and n.environment_id = b.environment_id)
        and b.commits @> ${JSON.stringify([{ repositoryId: change.repositoryId, commit: change.commit }])}::text::jsonb`
    if (built) continue
    await wantBuild(tx, e.id, { cause: why.reason, repositoryId: change.repositoryId, path: why.path, commit: change.commit }, new Date(env.now()))
    env.logger.info('A change asks for a new build of an environment', { event: 'environment_change', org_id: tx.orgId, environment_id: e.id, repository_id: change.repositoryId, reason: why.reason, commit: change.commit.slice(0, 12) })
    wanted++
  }
  return wanted
}

/** Follows the pushes of the connected repositories (worker role). Answers the way to end it. */
export function followPushes(env: PushesEnv): () => void {
  const ends = [
    env.bus.subscribe(PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, (event) => pushed(env, event).then(() => {})),
    env.bus.subscribe(PULL_REQUEST_SUBSCRIBER, { events: PULL_REQUEST_EVENTS }, (event) => pullRequestTold(env, event).then(() => {})),
  ]
  return () => ends.forEach((end) => end())
}

/** Answers how many of "Write it for me" wait for one of the pull requests that the event names: they are looked at now. */
export async function pullRequestTold(env: Pick<PushesEnv, 'db' | 'now' | 'flagOn'>, event: GitEvent): Promise<number> {
  const { orgId, repositoryId } = event
  if (!repositoryId || !env.flagOn(orgId)) return 0
  const numbers = pullRequestNumbersOf(event)
  return numbers.length === 0 ? 0 : env.db.withOrg(orgId, (tx) => lookAtPullRequests(tx, repositoryId, new Date(env.now()), numbers), { name: 'environments.pull_requests' })
}

export async function pushed(env: PushesEnv, event: GitEvent): Promise<'nothing' | 'noted' | 'asked'> {
  const push = pushOf(event)
  const { orgId, repositoryId } = event
  if (!push || push.branch === null || !repositoryId || !env.flagOn(orgId)) return 'nothing'
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const repository = await repositoryOf(tx, repositoryId)
      const commit = repository ? defaultBranchCommit(push, repository.defaultBranch) : null
      if (!commit) return 'nothing'
      // One of "Write it for me" may have been merged with it
      await lookAtPullRequests(tx, repositoryId, new Date(env.now()))
      if ((await followers(tx, repositoryId)).length === 0) return 'nothing'
      if (push.complete) return (await noteChange(env, tx, { repositoryId, commit, paths: push.files })) > 0 ? 'noted' : 'nothing'
      const queue = env.queue ?? createJobQueue(env.db)
      await queue.enqueue({ kind: CHANGED_JOB, orgId, payload: { repository_id: repositoryId, before: push.before, commit }, dedupeKey: `${CHANGED_JOB}:${repositoryId}:${pushKey(commit, event.deliveryId)}`, maxAttempts: CHANGED_ATTEMPTS }, tx)
      return 'asked'
    },
    { name: 'environments.pushed' },
  )
}

export interface ChangedDeps {
  env: () => Pick<EnvironmentsEnv, 'now' | 'logger' | 'flagOn'>
  host: () => (orgId: string, repository: RepositoryPlace) => GitHostClient
}

/** Asks the host what a push changed. `isLast`: the last try, after which the environment is built without knowing. */
export async function changed(db: Db, deps: ChangedDeps, input: { orgId: string; repositoryId: string; before: string | null; commit: string }, isLast: boolean): Promise<void> {
  const env = deps.env()
  const { orgId, repositoryId, before, commit } = input
  if (!env.flagOn(orgId)) return
  const repository = await db.withOrg(orgId, async (tx) => (await tx.named('environments.pushed_repository')<RepositoryPlace & { fullName: string }>`
    select installation_id as "installationId", id as "gitRepositoryId", provider, full_name as "fullName" from repositories where org_id = ${tx.orgId} and id = ${repositoryId} and removed_at is null`)[0], { name: 'environments.pushed_repository' })
  if (!repository) return
  let paths: string[] | null = null
  // A generic server has no address that tells what changed
  if (before && repository.provider !== 'generic') {
    try {
      paths = await pathsOfPush(deps.host()(orgId, repository), { orgId, repositoryId, ...ownerAndName(repository.fullName) }, before, commit)
    } catch (error) {
      const { retry } = failureOf(error, env.now())
      if (!isLast && retry instanceof Date) throw new RetryJobAt(retry, 'The Git host limits calls')
      if (!isLast && retry === 'backoff') throw error
    }
  }
  await db.withOrg(orgId, (tx) => noteChange(env, tx, { repositoryId, commit, paths }), { name: 'environments.changed' })
}

export function registerChangedJob(registry: JobRegistry, deps: ChangedDeps): void {
  registry.register(CHANGED_JOB, {
    samplePayload: { repository_id: '00000000-0000-4000-8000-000000000001', before: 'a'.repeat(40), commit: 'b'.repeat(40) },
    maxAttempts: CHANGED_ATTEMPTS,
    async handler(payload, ctx) {
      const { repository_id: repositoryId, before, commit } = payload
      if (!ctx.orgId || typeof repositoryId !== 'string' || !UUID.test(repositoryId) || typeof commit !== 'string' || !COMMIT.test(commit)) return
      await changed(ctx.db, deps, { orgId: ctx.orgId, repositoryId, commit, before: typeof before === 'string' && COMMIT.test(before) ? before : null }, ctx.attempt >= ctx.maxAttempts)
    },
  })
}
