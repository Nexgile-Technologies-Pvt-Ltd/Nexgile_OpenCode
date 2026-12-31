/**
 * What the Git host tells (SCN-1): the places of the findings follow the branches.
 *
 * - **A pull request was merged:** what was still found on its branch is on the branch that took it now, and what a source had found on both and
 *   no longer finds on the pull request's branch is gone there too. So a weakness does not count as repaired only because its branch is deleted
 *   after the merge, and a repair counts from the merge on and not from the next search on.
 * - **A branch was deleted:** nothing is there any more.
 *
 * Idempotent: the same delivery twice changes nothing the second time. A pull request of a fork says nothing about a branch here.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../../modules/git/host-pull-requests.ts'
import { PUSH_EVENTS, pushOf } from '../../modules/git/push.ts'
import { closedPullRequest } from '../../specs/repo-sync/webhook.ts'
import { type Standing, stateAfter } from './states.ts'
import { type EventRow, type FindingsEnv, holdRepository, inParts, newEvent, writeEvents } from './take.ts'
import type { CodeFindingState } from '@nexgile/platform-client'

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

interface Followed extends Standing {
  id: string
  openAt: number
}

/** Writes the states of these findings again after their places changed. */
async function settle(tx: OrgTx, now: Date, ids: readonly string[], details: { because: 'merged' | 'branch'; branch: string; commit?: string | null }): Promise<number> {
  const events: EventRow[] = []
  await inParts(ids, async (json) => {
    const rows = await tx.named('security.follow_states')<Followed>`
      select f.id, f.state, f.open_state as "openState", f.accepted_ends_at as "acceptedEndsAt",
        (select count(*)::integer from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.gone_at is null) as "openAt"
      from security_findings f where f.org_id = ${tx.orgId} and f.id = any(array(select value::uuid from jsonb_array_elements_text(${json}::text::jsonb))) order by f.id for update of f`
    const changes = rows.map((row) => ({ id: row.id, from: row.state, to: stateAfter(row, row.openAt > 0, now) })).filter(({ from, to }) => from !== to)
    if (changes.length === 0) return
    await tx.named('security.follow_change')`
      update security_findings f set state = c.state, closed_at = case when c.state = 'repaired' then ${now}::timestamptz end, state_at = ${now}, state_by = null, state_reason = null, accepted_until = null, accepted_ends_at = null,
        opened_at = case when f.state = 'repaired' then ${now}::timestamptz else f.opened_at end, version = f.version + 1, changed_at = ${now}
      from jsonb_to_recordset(${JSON.stringify(changes.map(({ id, to }) => ({ id, state: to satisfies CodeFindingState })))}::text::jsonb) as c(id uuid, state text) where f.org_id = ${tx.orgId} and f.id = c.id`
    for (const { id, from, to } of changes) events.push(newEvent(id, now, 'state', details, { from, to }))
  })
  await writeEvents(tx, events)
  return events.length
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

/** A branch was deleted; answers how many findings have another state now. */
export async function followDeleted(tx: OrgTx, now: Date, repositoryId: string, branch: string): Promise<number> {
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
  const merged = mergedOf(e)
  if (merged) return o.db.withOrg(e.orgId, (tx) => followMerge(tx, new Date(o.now()), repositoryId, merged), { name: 'security.follow_merge' })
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
