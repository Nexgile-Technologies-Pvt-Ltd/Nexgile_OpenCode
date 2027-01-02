/**
 * LST (#2305): the main branch of a repository gets another name at its Git host (`master` becomes `main`). The repository keeps its row, and whatever follows "the default
 * branch" goes on. What names the branch does not: an automatic review "only into `master`" read no pull request any more, a task "when `master` is pushed" never started again,
 * and when the host told that `master` was deleted, every weakness of the repository counted as repaired, because nothing was found on any branch any more.
 *
 * Whoever keeps what a host says about the default branch queues `git.repositories.main_branch` with the earlier one (main-branch-queue.ts). That another branch is the default
 * one does not say that it is the same one under another name: so the job asks the host for the earlier branch, some times within a day, and only when it is gone the parts
 * follow. Each of them knows its own tables and is idempotent. Somebody may also delete the earlier branch weeks later: then the message of the deletion asks again.
 *
 * The branch to follow is the default one of now, not the one of the message: two renames in a row come out right in any order.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { startOf } from '@nexgile/agent-spec/cut'
import type { AuditSink } from '../../audit/sink.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from './event-bus.ts'
import { LOOKS_MS, lookForBranch, MAIN_BRANCH_JOB, type EarlierBranch } from './main-branch-queue.ts'
import { isFoundHost, type FoundPushDeps } from './push-look.ts'
import { PUSH_EVENTS, pushOf } from './push.ts'
import { IN_TX } from './read-again-queue.ts'

export const MAIN_BRANCH_SUBSCRIBER = 'git.main_branch'
/** A host that says "too many requests" is asked again after this. */
const LIMITED_MS = 15 * 60_000
/** A branch that is deleted this long after it was the default one is no longer taken for the same one under another name. */
export const EARLIER_FOR_MS = 30 * 24 * 60 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export interface MainBranchRenamed {
  repositoryId: string
  from: string
  to: string
  now: Date
}

/** A part of the platform that keeps the names of branches: gives what it has of the earlier one the present name, and answers how much that was. */
export type FollowsMainBranch = (tx: OrgTx, renamed: MainBranchRenamed) => Promise<number>

/** The default branch and the one before it, as long as a deletion of that one can mean that it only got another name. */
export async function mainBranches(tx: OrgTx, repositoryId: string, now: Date): Promise<{ main: string | null; earlier: string | null }> {
  const [row] = await tx.named('git.main_branch.branches')<{ main: string | null; earlier: string | null }>`
    select default_branch as main, case when earlier_branch_until > ${new Date(now.getTime() - EARLIER_FOR_MS)} then earlier_branch end as earlier
    from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
  return row ?? { main: null, earlier: null }
}

interface Known {
  id: string
  installationId: string
  fullName: string
  provider: string
  main: string | null
}

/** Every part that there is, by the name that the audit log gives it. */
export type MainBranchParts = Readonly<Record<'reviews' | 'automations' | 'task_starts' | 'searches' | 'findings', FollowsMainBranch>>

export type Followed = 'followed' | 'there' | 'same' | 'unknown'

/** Asks for the earlier branch and lets every part follow when it is gone. `there`: it still is, so it is another branch. `unknown`: the host does not say, or there is nothing to follow to. */
export async function followMainBranch(
  deps: Pick<FoundPushDeps, 'headOf' | 'failureOf' | 'enabled'> & { db: Db; now: () => Date; audit: AuditSink; follow: MainBranchParts },
  orgId: string,
  { id, branch }: EarlierBranch,
): Promise<{ result: Followed; counts: Partial<Record<keyof MainBranchParts, number>> }> {
  const answer = (result: Followed, counts: Partial<Record<keyof MainBranchParts, number>> = {}) => ({ result, counts })
  const [repo] = await deps.db.withOrg(
    orgId,
    (tx) => tx.named('git.main_branch.repository')<Known>`
      select r.id, r.installation_id as "installationId", r.full_name as "fullName", r.provider, r.default_branch as main
      from repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
      where r.org_id = ${tx.orgId} and r.id = ${id} and r.removed_at is null and i.removed_at is null and i.suspended_at is null`,
    { name: 'git.main_branch.repository' },
  )
  const host = repo?.provider
  if (!repo || repo.main === null || !isFoundHost(host) || !deps.enabled(orgId, host)) return answer('unknown')
  const { main } = repo
  if (main === branch) return answer('same')
  try {
    // the new one first: a host that finds neither says nothing about the earlier one
    if ((await deps.headOf(orgId, repo, main, host)) === null) return answer('unknown')
    if ((await deps.headOf(orgId, repo, branch, host)) !== null) return answer('there')
  } catch (err) {
    const failure = deps.failureOf(err)
    if (failure === 'limited') throw new RetryJobAt(new Date(deps.now().getTime() + LIMITED_MS), 'the host asks to wait')
    if (failure === null || failure === 'not_now') throw err
    return answer('unknown')
  }
  const counts = { reviews: 0, automations: 0, task_starts: 0, searches: 0, findings: 0 }
  for (const [part, follow] of Object.entries(deps.follow) as Array<[keyof MainBranchParts, FollowsMainBranch]>) {
    counts[part] = await deps.db.withOrg(
      orgId,
      async (tx) => {
        // the default branch can be another one again since the host was asked: that change has a job of its own
        const [still] = await tx.named('git.main_branch.still')<{ id: string }>`select id from repositories where org_id = ${tx.orgId} and id = ${id} and default_branch = ${main} for share`
        return still ? follow(tx, { repositoryId: id, from: branch, to: main, now: deps.now() }) : 0
      },
      { name: `git.main_branch.${part}` },
    )
  }
  if (Object.values(counts).some((n) => n > 0)) {
    await deps.db.withOrg(
      orgId,
      (tx) =>
        deps.audit.record(
          { action: 'git.main_branch_followed', orgId, actor: { type: 'system', id: null }, target: { type: 'repository', id }, outcome: 'success', details: { from: startOf(branch, 200), to: startOf(main, 200), ...counts } },
          tx,
        ),
      { name: 'git.main_branch.audit' },
    )
  }
  return answer('followed', counts)
}

interface Payload extends EarlierBranch {
  since: Date
  look: number
}

function payloadOf(payload: Record<string, unknown>): Payload | null {
  const { repository_id: id, branch, look } = payload
  const since = new Date(typeof payload.since === 'string' ? payload.since : NaN)
  if (typeof id !== 'string' || !UUID.test(id) || typeof branch !== 'string' || branch === '' || typeof look !== 'number' || Number.isNaN(since.getTime())) return null
  return { id, branch, since, look }
}

/** The job (worker role). */
export function registerMainBranch(registry: JobRegistry, deps: () => Pick<FoundPushDeps, 'headOf' | 'failureOf' | 'enabled'> & { audit: AuditSink }, follow: MainBranchParts): void {
  if (registry.has(MAIN_BRANCH_JOB)) return
  registry.register(MAIN_BRANCH_JOB, {
    samplePayload: { repository_id: '01934f5e-7a1b-7c3d-8e9f-00000000000b', branch: 'master', since: '2027-01-02T12:00:00.000Z', look: 0 },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const asked = payloadOf(payload)
      const { orgId } = ctx
      if (!orgId || !asked) throw new Error(`${MAIN_BRANCH_JOB} needs an organisation, repository_id, branch, since and look`)
      const { headOf, failureOf, enabled, audit } = deps()
      const { result, counts } = await followMainBranch({ headOf, failureOf, enabled, audit, db: ctx.db, now: ctx.now, follow }, orgId, asked)
      const next = asked.look + 1
      if ((result === 'there' || result === 'unknown') && next < LOOKS_MS.length) {
        await ctx.db.withOrg(orgId, (tx) => lookForBranch(tx, asked, asked.since, next), { name: 'git.main_branch.again' })
      }
      ctx.log.info('The default branch of a repository is another one', { event: 'git.main_branch', org_id: orgId, repository_id: asked.id, look: asked.look, result, ...counts })
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** The earlier default branch is deleted, perhaps weeks after another one took its place: what names it follows now. Registering again on the same bus replaces the first. */
export function followDeletedMainBranch(o: { bus: GitEventBus; db: Db; now: () => number }): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(MAIN_BRANCH_SUBSCRIBER, { events: PUSH_EVENTS }, (e) => deletedMainBranch(o, e))
  registered.set(o.bus, off)
  return off
}

export async function deletedMainBranch(o: { db: Db; now: () => number }, e: GitEvent): Promise<void> {
  const push = pushOf(e)
  const { repositoryId } = e
  if (push?.change !== 'deleted' || !push.branch || push.again || !repositoryId) return
  const { branch } = push
  await o.db.withOrg(
    e.orgId,
    async (tx) => {
      const now = new Date(o.now())
      if ((await mainBranches(tx, repositoryId, now)).earlier !== branch) return
      // the last look: what the message says is asked once more, and nothing later
      await IN_TX.enqueue(
        {
          kind: MAIN_BRANCH_JOB,
          payload: { repository_id: repositoryId, branch, since: now.toISOString(), look: LOOKS_MS.length },
          dedupeKey: `${MAIN_BRANCH_JOB}:${repositoryId}:${branch}:${e.deliveryId}`,
          maxAttempts: 8,
        },
        tx,
      )
    },
    { name: 'git.main_branch.deleted' },
  )
}
