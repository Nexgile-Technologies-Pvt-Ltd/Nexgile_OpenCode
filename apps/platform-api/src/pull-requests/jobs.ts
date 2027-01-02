/**
 * The work on the list of pull requests that nobody holds a page open for (PRQ-4, docs/cloud/read-pull-requests.md):
 *
 * - `pull_requests.look` reads the open ones of the repositories that `wantLook` noted, a few at a time. It is ordered when somebody opens the list and the
 *   answers are old, or a host told that something happened: while nobody looks, no host is asked. GitHub says everything with its list; the other hosts are asked
 *   once more for each one that is new or changed.
 * - `pull_requests.sweep`, once a day, forgets those that were closed 30 days ago, and those that nobody looked at for 90.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import type { RequestToRead } from '../specs/repo-sync/request-to-read.ts'
import type { PullRequestsEnv } from './env.ts'
import { PULL_REQUEST_PROVIDERS } from './hosts/index.ts'
import type { ListedRequest } from './hosts/github.ts'
import { problemOf } from './read.ts'
import * as store from './store.ts'

export const LOOK_JOB = 'pull_requests.look'
export const SWEEP_JOB = 'pull_requests.sweep'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const DAY = 86_400 * SECOND
/** Open ones of a repository that are kept; a repository with more shows those that changed last. */
export const OPEN_MAX = 500
/** So many are read one by one in one look at a repository; the rest comes with the next, which begins at once. */
const ONE_BY_ONE = 200
const REPOSITORIES_AT_ONCE = 4
const REQUESTS_AT_ONCE = 4
/**
 * After this the job gives its place back and orders itself again. There are few places, and for all organisations: with the minutes that it had here, one with many
 * open ones at a slow host let every other list stand at "Reading" for as long.
 */
export const WORK_MS = 5 * SECOND
/** So many are read one by one even when the time is over: a list that alone takes longer than the time must still come to its end. */
const AT_LEAST = 40
/** Checks that run are looked at again after this, and everything else after the longer time: not every host changes the time of a pull request for a check or a vote. */
const PENDING_MS = MINUTE
const OLD_MS = 30 * MINUTE
const AGAIN_MS = { away: MINUTE, limited: 5 * MINUTE, refused: 10 * MINUTE, scope: 10 * MINUTE, gone: 10 * MINUTE } as const
/** Not before a limited host said so, and not much later than it may be right again. */
const LONGEST_WAIT_MS = 60 * MINUTE
const CLOSED_KEPT_DAYS = 30
const UNSEEN_KEPT_DAYS = 90

/** The hosts that are read for the organisation now. */
export const providersOf = (env: Pick<PullRequestsEnv, 'isHostOn'>, orgId: string): string[] => PULL_REQUEST_PROVIDERS.filter((p) => env.isHostOn(orgId, p))

/** Orders a look when something has to be read. Two who ask in the same moment order it once. */
export async function orderLook(env: PullRequestsEnv, tx: OrgTx, isAsked: boolean): Promise<void> {
  const at = new Date(env.now())
  if (await store.wantLook(tx, providersOf(env, tx.orgId), at, isAsked)) await enqueueLook(env, tx.orgId, at, tx)
}
const enqueueLook = (env: PullRequestsEnv, orgId: string, at: Date, tx: OrgTx) =>
  env.queue.enqueue({ kind: LOOK_JOB, orgId, payload: {}, dedupeKey: `${LOOK_JOB}:${orgId}:${Math.floor(at.getTime() / (2 * SECOND))}`, maxAttempts: 2, isSoon: true }, tx)

async function each<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items]
  await Promise.all(Array.from({ length: Math.min(atOnce, left.length) }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await run(item)
  }))
}

async function lookAt(env: PullRequestsEnv, orgId: string, repository: store.HeldRepository, isOver: () => boolean, signal?: AbortSignal): Promise<void> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `pull_requests.${name}` })
  const began = new Date(env.now())
  try {
    const host = env.requests(orgId, repository)
    const { items, isMore } = await host.openRequests(OPEN_MAX)
    const wholes = items.flatMap((i: ListedRequest): RequestToRead[] => (i.whole ? [i.whole] : []))
    const isWhole = wholes.length === items.length
    const open = items.map((i) => i.number)
    const { numbers, isMore: isMoreToRead } = await inOrg('look_list', async (tx) => {
      await store.savePullRequests(tx, repository.id, isWhole ? wholes : items, isWhole, began)
      if (!isMore) await store.closeOthers(tx, repository.id, open, began)
      // of a list that is cut nobody knows whether the others are still open
      if (isWhole && !isMore) return { numbers: [], isMore: false }
      return store.toRead(tx, repository.id, { pendingBefore: new Date(began.getTime() - PENDING_MS), before: new Date(began.getTime() - OLD_MS), limit: ONE_BY_ONE, ...(isMore ? { notIn: open } : {}) })
    })
    let [begun, done] = [0, 0]
    await each(numbers, REQUESTS_AT_ONCE, async (number) => {
      if (signal?.aborted || (begun >= AT_LEAST && isOver())) return
      begun += 1
      const request = await host.requestToRead(number)
      done += 1
      await inOrg('look_one', async (tx) => {
        const at = new Date(env.now())
        if (request) await store.savePullRequests(tx, repository.id, [request], true, at)
        else await store.gonePullRequest(tx, repository.id, number)
        if (done % 20 === 0) await store.holdOn(tx, repository.id, new Date(at.getTime() + store.HELD_MS))
      })
    })
    await inOrg('looked', (tx) => store.lookedAt(tx, repository.id, { at: new Date(Math.max(began.getTime(), repository.wantedAt.getTime())), isCut: isMore, isMoreToDo: isMoreToRead || done < numbers.length }))
  } catch (err) {
    const found = problemOf(err)
    const problem = found?.problem ?? 'away'
    const now = env.now()
    const wait = found?.retryAt ? Math.min(Math.max(found.retryAt - now, 5 * SECOND), LONGEST_WAIT_MS) : AGAIN_MS[problem]
    await inOrg('not_looked', (tx) => store.notLooked(tx, repository.id, problem, new Date(now + wait)))
    env.log.warn('The pull requests of a repository were not read', { event: 'pull_requests.not_read', org_id: orgId, repository_id: repository.id, problem, error: err instanceof Error ? err.name : 'unknown' })
    // something of ours went wrong, not the host
    if (!found) throw err
  }
}

/** Reads every repository that waits. False: there was no time for all of them. */
export async function look(env: PullRequestsEnv, orgId: string, signal?: AbortSignal, workMs = WORK_MS): Promise<boolean> {
  const until = Date.now() + workMs
  const isOver = () => Date.now() > until || signal?.aborted === true
  const providers = providersOf(env, orgId)
  let trouble: unknown = null
  await Promise.all(Array.from({ length: REPOSITORIES_AT_ONCE }, async () => {
    while (!isOver()) {
      const next = await env.db.withOrg(orgId, (tx) => store.holdNext(tx, providers, env.gitHubUrl, new Date(env.now())), { name: 'pull_requests.hold' })
      if (!next) return
      await lookAt(env, orgId, next, isOver, signal).catch((err: unknown) => {
        trouble ??= err
      })
    }
  }))
  if (trouble) throw trouble
  return !isOver()
}

export async function sweep(env: Pick<PullRequestsEnv, 'db' | 'now'>): Promise<number> {
  const before = (days: number) => new Date(env.now() - days * DAY)
  return env.db.system('retention.sweep', async (tx) => {
    const [row] = await tx.named('pull_requests.sweep')<{ n: number }>`
      with old as (
        select p.id from pull_requests p join repositories r on r.org_id = p.org_id and r.id = p.repository_id
        where (p.closed_at < ${before(CLOSED_KEPT_DAYS)} and p.read_at < ${before(CLOSED_KEPT_DAYS)}) or p.read_at < ${before(UNSEEN_KEPT_DAYS)} or r.removed_at < ${before(CLOSED_KEPT_DAYS)} limit 20000
      ), gone as (delete from pull_requests p using old where p.id = old.id returning 1) select count(*)::int as n from gone`
    return row?.n ?? 0
  }, { name: 'pull_requests.sweep' })
}

export function registerPullRequestJobs(registry: JobRegistry, envOf: () => PullRequestsEnv): void {
  if (registry.has(LOOK_JOB)) return
  registry.register(LOOK_JOB, {
    samplePayload: {},
    maxAttempts: 2,
    // somebody looks at the list
    places: { most: (concurrency) => Math.max(1, Math.floor(concurrency / 4)), isFirst: true, isWaiting: true },
    async handler(_payload, ctx) {
      const env = envOf()
      const { orgId } = ctx
      if (!orgId || !env.isOn(orgId)) return
      // without a key: the job with the same one may have ended while this one held what is left
      if (!(await look(env, orgId, ctx.signal))) await env.queue.enqueue({ kind: LOOK_JOB, orgId, payload: {}, maxAttempts: 2, isSoon: true })
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 86_400 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const n = await sweep(envOf())
      if (n > 0) ctx.log.info('Old pull requests were forgotten', { event: SWEEP_JOB, n })
    },
  })
}
