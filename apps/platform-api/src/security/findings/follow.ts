/**
 * What the Git host tells (SCN-1): the places of the findings follow the branches.
 *
 * - **A pull request was merged:** what was still found on its branch is on the branch that took it now, and what a source had found on both and
 *   no longer finds on the pull request's branch is gone there too. So a weakness does not count as repaired only because its branch is deleted
 *   after the merge, and a repair counts from the merge on and not from the next search on.
 * - **The pull request of a repair was merged or closed:** its findings are repaired, or open again (repair.ts).
 * - **A branch was deleted:** nothing is there any more.
 * - **The main branch got another name (LST, #2305):** a host says it as a branch that is deleted beside another one that is the default branch now. The code is the same, so
 *   what was found is found on the branch of the new name, and nobody repaired it.
 *
 * Idempotent: the same delivery twice changes nothing the second time. A pull request of a fork says nothing about a branch here.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../../modules/git/host-pull-requests.ts'
import { mainBranches, type FollowsMainBranch } from '../../modules/git/main-branch.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { closedPullRequest } from '../../specs/repo-sync/webhook.ts'
import { endRepairsOf } from './repair.ts'
import { settle } from './settle.ts'
import { type FindingsEnv, holdRepository } from './take.ts'

export const FINDINGS_SUBSCRIBER = 'security.findings'
/** A host may tell that the branch is deleted before it tells of the merge just before that. */
const BEHIND_MS = 3_600_000

export interface Merged {
  number: number
  branch: string
  target: string | null
  commit: string | null
}

const obj = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
const name = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value.length <= 255 ? value : null)

/** The merged pull request of an event: from a branch of the same repository, with the branch that took it. Null for every other event. */
export function mergedOf(e: Pick<GitEvent, 'provider' | 'event' | 'action' | 'payload'>): Merged | null {
  const closed = closedPullRequest(e)
  if (!closed?.merged) return null
  const about = { number: closed.number, branch: closed.branch, commit: closed.mergeCommitSha }
  if (saysPullRequests(e.provider)) {
    const pr = hostPullRequestOf(e)
    return pr?.isFromFork ? null : { ...about, target: pr?.target ?? null }
  }
  const payload = obj(e.payload)
  if (e.event === 'pull_request') {
    const pr = obj(payload.pull_request)
    const [head, base] = [obj(pr.head), obj(pr.base)]
    // the repository of a fork that was deleted since is null
    const isSame = obj(head.repo).id !== undefined && obj(head.repo).id === obj(base.repo).id
    return isSame ? { ...about, target: name(base.ref) } : null
  }
  const attributes = obj(payload.object_attributes)
  return attributes.source_project_id === attributes.target_project_id ? { ...about, target: name(attributes.target_branch) } : null
}

/** A pull request was merged; answers how many findings have another state now. */
export async function followMerge(tx: OrgTx, now: Date, repositoryId: string, merged: Merged): Promise<number> {
  await holdRepository(tx, repositoryId)
  const [repository] = await tx.named('security.follow_repository')<{ defaultBranch: string | null }>`select default_branch as "defaultBranch" from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`
  const target = merged.target ?? repository?.defaultBranch
  if (!target || target === merged.branch) return 0
  const of = tx.fragment`p.org_id = ${tx.orgId} and p.branch = ${merged.branch} and p.finding_id = f.id and f.org_id = p.org_id and f.repository_id = ${repositoryId}`
  const came = await tx.named('security.follow_came')<{ id: string }>`
    insert into security_finding_places (org_id, finding_id, source_kind, source_name, branch, source_ref, source_key, source_rule, source_url, severity, path, start_line, end_line, commit_sha, first_seen_at, last_seen_at)
    select p.org_id, p.finding_id, p.source_kind, p.source_name, ${target}, p.source_ref, p.source_key, p.source_rule, p.source_url, p.severity, p.path, p.start_line, p.end_line, ${merged.commit}, ${now}, p.last_seen_at
    from security_finding_places p join security_findings f on ${of} where p.gone_at is null or (p.gone_why = 'branch' and p.gone_at > ${new Date(now.getTime() - BEHIND_MS)})
    on conflict (org_id, finding_id, source_kind, source_name, branch) do nothing returning finding_id as id`
  const gone = await tx.named('security.follow_gone')<{ id: string }>`
    update security_finding_places t set gone_at = ${now}, gone_why = 'merged' from security_finding_places p, security_findings f
    where ${of} and p.gone_why = 'scan' and t.org_id = p.org_id and t.finding_id = p.finding_id and t.source_kind = p.source_kind and t.source_name = p.source_name and t.branch = ${target}
      and t.gone_at is null and t.last_seen_at < p.gone_at
    returning t.finding_id as id`
  return settle(tx, now, [...new Set([...came, ...gone].map(({ id }) => id))], { because: 'merged', branch: target, commit: merged.commit })
}

/**
 * The main branch is called `to` now: every place on it follows, those too that are gone, so that what was repaired there once comes back as the same finding. Where a source
 * looked at the branch of the new name already, that answer is the later one and stays. Answers how many findings have another state now.
 */
export async function followRenamed(tx: OrgTx, now: Date, repositoryId: string, from: string, to: string): Promise<number> {
  await holdRepository(tx, repositoryId)
  const of = tx.fragment`p.org_id = ${tx.orgId} and p.branch = ${from} and f.org_id = p.org_id and f.id = p.finding_id and f.repository_id = ${repositoryId}`
  await tx.named('security.follow_renamed')`
    update security_finding_places p set branch = ${to} from security_findings f
    where ${of} and not exists (
      select 1 from security_finding_places o where o.org_id = p.org_id and o.finding_id = p.finding_id and o.source_kind = p.source_kind and o.source_name = p.source_name and o.branch = ${to})`
  const left = await tx.named('security.follow_renamed_both')<{ id: string }>`
    update security_finding_places p set gone_at = ${now}, gone_why = 'branch' from security_findings f where ${of} and p.gone_at is null returning p.finding_id as id`
  return settle(tx, now, [...new Set(left.map(({ id }) => id))], { because: 'branch', branch: from })
}

/** The same as a part that follows the main branch (modules/git/main-branch.ts): of a host that tells of no deletion, and of one that told it too early. Answers how many places. */
export const followInFindings: FollowsMainBranch = async (tx, { repositoryId, from, to, now }) => {
  const [places] = await tx.named('security.follow_renamed_count')<{ n: number }>`
    select count(*)::integer as n from security_finding_places p join security_findings f on f.org_id = p.org_id and f.id = p.finding_id
    where p.org_id = ${tx.orgId} and p.branch = ${from} and f.repository_id = ${repositoryId}`
  if (places!.n > 0) await followRenamed(tx, now, repositoryId, from, to)
  return places!.n
}

/** A branch was deleted; answers how many findings have another state now. */
export async function followDeleted(tx: OrgTx, now: Date, repositoryId: string, branch: string): Promise<number> {
  const { main, earlier } = await mainBranches(tx, repositoryId, now)
  // no host deletes the default branch: it has another name there, which nobody told here yet. What follows then is asked for with the name (modules/git/main-branch.ts)
  if (branch === main) return 0
  if (branch === earlier && main !== null) return followRenamed(tx, now, repositoryId, branch, main)
  await holdRepository(tx, repositoryId)
  const gone = await tx.named('security.follow_deleted')<{ id: string }>`
    update security_finding_places p set gone_at = ${now}, gone_why = 'branch' from security_findings f
    where p.org_id = ${tx.orgId} and p.branch = ${branch} and p.gone_at is null and f.org_id = p.org_id and f.id = p.finding_id and f.repository_id = ${repositoryId} returning p.finding_id as id`
  return settle(tx, now, [...new Set(gone.map(({ id }) => id))], { because: 'branch', branch })
}

/** Handles one delivery; answers how many findings have another state now. */
export async function followGit(o: { db: Db } & Pick<FindingsEnv, 'now' | 'isOn'>, e: GitEvent): Promise<number> {
  const { repositoryId } = e
  if (!repositoryId || !o.isOn(e.orgId)) return 0
  const closed = closedPullRequest(e)
  if (closed) {
    const merged = mergedOf(e)
    return o.db.withOrg(
      e.orgId,
      async (tx) => {
        const now = new Date(o.now())
        // first the repairs, so that what they repaired is not carried over with the branch
        const repaired = await endRepairsOf(tx, now, repositoryId, { number: closed.number, branch: merged?.branch ?? null, into: merged?.target ?? null, commit: merged?.commit ?? null, isMerged: closed.merged })
        return repaired + (merged ? await followMerge(tx, now, repositoryId, merged) : 0)
      },
      { name: 'security.follow_merge' },
    )
  }
  const push = pushOf(e)
  if (push?.change !== 'deleted' || !push.branch || push.again) return 0
  const { branch } = push
  return o.db.withOrg(e.orgId, (tx) => followDeleted(tx, new Date(o.now()), repositoryId, branch), { name: 'security.follow_deleted' })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the events of the Git hosts; again on the same bus, it takes the place of the first. Returns what ends it. */
export function followFindings(o: { bus: GitEventBus; db: Db } & Pick<FindingsEnv, 'now' | 'isOn'>): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(FINDINGS_SUBSCRIBER, { events: ['pull_request', 'Merge Request Hook', ...HOST_PULL_REQUEST_EVENTS, ...PUSH_EVENTS] }, async (e) => void (await followGit(o, e)))
  registered.set(o.bus, off)
  return off
}
