/**
 * What the reviews of a repository learn from the answers of people (PRQ-2). A finding that somebody closed as no problem is not written again at the same
 * place, in whatever pull request. Once three findings of one kind were closed, the kind is not written any more, and the settings page offers a line for
 * `REVIEW.md` that says so. A person decides about the line, and can have the kind written again.
 *
 * What counts is said by people of the team: whoever closes a finding in Nexgile, and whoever closes its conversation on the code host in a pull request
 * from the repository itself. In one from a fork that may be a stranger, whose answer holds for that pull request alone.
 */
import type { OrgTx } from '@nexgile/db'
import { textArray } from '../modules/directory/store.ts'
import type { FindingKey } from './findings.ts'
import type { UnwantedKind } from './kinds.ts'

/** So many answers, and the kind is not written any more. */
export const ANSWERS_NEEDED = 3
const TITLES_KEPT = 10
const ELSEWHERE_MAX = 500

export type KindState = 'proposed' | 'later' | 'asked' | 'again'

export interface KindRow {
  kind: string
  state: KindState
  since: Date | null
  line: string | null
  prNumber: number | null
  prUrl: string | null
  decidedAt: Date | null
  createdAt: Date
  /** Findings of the kind that people closed; those from before `since` do not count. */
  closed: number
}

/** The answer of somebody of the team: see above. */
const ofTheTeam = (tx: OrgTx) => tx.fragment`f.status = 'closed' and (f.closed_by is not null or exists (select 1 from pull_request_reviews r where r.org_id = f.org_id and r.id = f.review_id and not r.from_fork))`

/** Counts the answers to a kind again, after a finding of it was closed or opened. The same however often it runs. */
export async function learn(tx: OrgTx, repositoryId: string, kind: string | null, at: Date): Promise<void> {
  if (kind === null) return
  await tx.named('review.learn_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.kind:${repositoryId}:${kind}`}, 0))`
  const [now] = await tx.named('review.learn')<{ closed: number; state: KindState | null }>`
    select k.state, (select count(*)::int from pull_request_review_findings f where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.kind = ${kind} and ${ofTheTeam(tx)} and f.status_at > coalesce(k.since, '-infinity')) as closed
    from (select 1) one left join review_kinds k on k.org_id = ${tx.orgId} and k.repository_id = ${repositoryId} and k.kind = ${kind}`
  const { closed, state } = now!
  if (closed >= ANSWERS_NEEDED && (state === null || state === 'again')) {
    await tx.named('review.learned')`
      insert into review_kinds (org_id, repository_id, kind, state, created_at) values (${tx.orgId}, ${repositoryId}, ${kind}, 'proposed', ${at})
      on conflict (org_id, repository_id, kind) do update set state = 'proposed', since = null, line = null, pr_number = null, pr_url = null, decided_by = null, decided_at = null, created_at = excluded.created_at`
  } else if (closed < ANSWERS_NEEDED && state === 'proposed') {
    // somebody opened one of them again before anybody decided about the line
    await tx.named('review.unlearned')`delete from review_kinds where org_id = ${tx.orgId} and repository_id = ${repositoryId} and kind = ${kind}`
  }
}

/** The kinds of a repository about which something was learned, the newest first; or the one of `kind`. */
export async function kindsOf(tx: OrgTx, repositoryId: string, kind: string | null = null): Promise<KindRow[]> {
  return [...(await tx.named('review.kinds')<KindRow>`
    select k.kind, k.state, k.since, k.line, k.pr_number as "prNumber", k.pr_url as "prUrl", k.decided_at as "decidedAt", k.created_at as "createdAt",
      (select count(*)::int from pull_request_review_findings f where f.org_id = k.org_id and f.repository_id = k.repository_id and f.kind = k.kind and ${ofTheTeam(tx)} and f.status_at > coalesce(k.since, '-infinity')) as closed
    from review_kinds k where k.org_id = ${tx.orgId} and k.repository_id = ${repositoryId} and (${kind}::text is null or k.kind = ${kind}) order by coalesce(k.decided_at, k.created_at) desc, k.kind limit 200`)]
}

export interface Learned {
  unwanted: UnwantedKind[]
  /** The names that the kinds of this repository have, the most frequent first. */
  known: string[]
  /** Findings of other pull requests that somebody of the team closed, in the files of this one. */
  closed: FindingKey[]
}

/** What a review of this pull request has to know of the answers to earlier ones. */
export async function learnedFor(tx: OrgTx, repositoryId: string, prNumber: number, paths: readonly string[]): Promise<Learned> {
  const unwanted = await tx.named('review.unwanted')<UnwantedKind>`
    select k.kind, coalesce((select array_agg(t.title) from (
        select f.title from pull_request_review_findings f where f.org_id = k.org_id and f.repository_id = k.repository_id and f.kind = k.kind and ${ofTheTeam(tx)} order by f.status_at desc limit ${TITLES_KEPT}) t), '{}') as titles
    from review_kinds k where k.org_id = ${tx.orgId} and k.repository_id = ${repositoryId} and k.state <> 'again' order by k.created_at desc, k.kind limit 200`
  const known = await tx.named('review.known_kinds')<{ kind: string }>`
    select kind from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and kind is not null group by kind order by count(*) desc, kind limit 40`
  const closed = await tx.named('review.closed_elsewhere')<FindingKey>`
    select f.path, f.anchor, f.category, f.title, f.kind from pull_request_review_findings f
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.pr_number <> ${prNumber} and f.path = any(${textArray([...paths])}::text[]) and ${ofTheTeam(tx)} order by f.status_at desc limit ${ELSEWHERE_MAX}`
  return { unwanted: unwanted.map((u) => ({ kind: u.kind, titles: [...u.titles] })), known: known.map((k) => k.kind), closed: [...closed] }
}
