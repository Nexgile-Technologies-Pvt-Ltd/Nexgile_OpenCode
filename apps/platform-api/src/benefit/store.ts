/** The facts of the numbers in the database (CTL-11; the migration `benefit_numbers` says what the rows mean): repositories, pull requests, and how far the count is. */
import type { Db, OrgTx } from '@nexgile/db'
import type { BenefitWork, PullRequestProblem } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import type { HostPerson } from '../specs/repo-sync/request-to-read.ts'
import type { KnownThread, RequestFact } from './facts.ts'

/** One count of an organisation at a time. */
export async function lockCount(tx: OrgTx): Promise<void> {
  await tx.named('benefit.lock')`select pg_advisory_xact_lock(hashtext(${`benefit:${tx.orgId}`}))`
}

// ── how far it is ───────────────────────────────────────────────────────────

export interface OrgRow {
  requestMinutes: number | null
  lookMinutes: number | null
  peopleShown: boolean
  peopleShownAt: Date | null
  version: number
  beganOn: string | null
  countedUntil: string | null
  countedAt: Date | null
  askedFrom: string | null
  askedAt: Date | null
}

const NEW: OrgRow = { requestMinutes: null, lookMinutes: null, peopleShown: false, peopleShownAt: null, version: 1, beganOn: null, countedUntil: null, countedAt: null, askedFrom: null, askedAt: null }

export async function newOrg(tx: OrgTx): Promise<void> {
  await tx.named('benefit.org_new')`insert into benefit_orgs (org_id) values (${tx.orgId}) on conflict do nothing`
}

export async function readOrg(tx: OrgTx, forUpdate = false): Promise<OrgRow> {
  const [row] = await tx.named('benefit.org')<OrgRow>`
    select request_minutes as "requestMinutes", look_minutes as "lookMinutes", people_shown as "peopleShown", people_shown_at as "peopleShownAt", version, began_on::text as "beganOn",
      counted_until::text as "countedUntil", counted_at as "countedAt", asked_from::text as "askedFrom", asked_at as "askedAt"
    from benefit_orgs where org_id = ${tx.orgId} ${forUpdate ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : NEW
}

// ── the repositories ────────────────────────────────────────────────────────

export interface DueRepository {
  id: string
  lookedFrom: string | null
  lookedAt: Date | null
}

/**
 * The repositories in which agents work (a workspace has them, or an agent opened a pull request there) that were not looked at since `before`, or not as far back
 * as `from`. A host that did not answer is left alone until it may be asked again.
 */
export async function dueRepositories(tx: OrgTx, providers: readonly string[], o: { before: Date; from: string; now: Date }): Promise<DueRepository[]> {
  return (await tx.named('benefit.due_repositories')<DueRepository>`
    select r.id, s.looked_from::text as "lookedFrom", s.looked_at as "lookedAt"
    from repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
      left join benefit_repositories s on s.org_id = r.org_id and s.repository_id = r.id
    where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider = any(${textArray([...providers])}::text[])
      and (s.looked_at is null or s.looked_at < ${o.before} or s.looked_from > ${o.from}::date) and (s.not_before is null or s.not_before <= ${o.now})
      and (s.looked_at is not null or exists (select 1 from workspace_repositories w where w.org_id = r.org_id and w.repository_id = r.id)
        or exists (select 1 from cowork_threads t where t.org_id = r.org_id and t.repository_id = r.id) or exists (select 1 from work_item_runs w where w.org_id = r.org_id and w.repository_id = r.id))
    order by s.looked_at nulls first, r.id limit 2000`).map((r) => ({ ...r }))
}

export async function looked(tx: OrgTx, repositoryId: string, o: { at: Date; from: string }): Promise<void> {
  await tx.named('benefit.looked')`
    insert into benefit_repositories (org_id, repository_id, looked_from, looked_at) values (${tx.orgId}, ${repositoryId}, ${o.from}::date, ${o.at})
    on conflict (org_id, repository_id) do update set looked_from = least(benefit_repositories.looked_from, excluded.looked_from), looked_at = excluded.looked_at, not_before = null, problem = null`
}

export async function notLooked(tx: OrgTx, repositoryId: string, problem: PullRequestProblem, notBefore: Date): Promise<void> {
  await tx.named('benefit.not_looked')`
    insert into benefit_repositories (org_id, repository_id, problem, not_before) values (${tx.orgId}, ${repositoryId}, ${problem}, ${notBefore})
    on conflict (org_id, repository_id) do update set problem = excluded.problem, not_before = excluded.not_before`
}

// ── the pull requests ───────────────────────────────────────────────────────

export async function knownStates(tx: OrgTx, repositoryId: string): Promise<Map<number, RequestFact['state']>> {
  const rows = await tx.named('benefit.known')<{ number: number; state: RequestFact['state'] }>`select number, state from benefit_requests where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return new Map(rows.map((r) => [r.number, r.state]))
}

const WORK_OF_DOOR: Readonly<Record<string, BenefitWork>> = { api: 'api', mcp: 'api', cli: 'api', slack: 'message', teams: 'message', comment: 'message', security: 'repair', alert: 'repair', ticket: 'ticket' }
export const workOfDoor = (tx: OrgTx, door: ReturnType<OrgTx['fragment']>) => tx.fragment`coalesce(${JSON.stringify(WORK_OF_DOOR)}::text::jsonb ->> ${door}, 'other')`

/** The threads that opened these pull requests, as far as the platform started them itself: from outside, for a work item, to repair a weakness. */
export async function knownThreads(tx: OrgTx, repositoryId: string, of: ReadonlyArray<{ number: number; url: string; openedAt: string | null }>): Promise<Map<number, KnownThread>> {
  if (of.length === 0) return new Map()
  const rows = await tx.named('benefit.threads_of')<KnownThread & { number: number }>`
    select distinct on (p.number) p.number, a.work, a.user_id::text as "userId", a.thread_id as "threadId"
    from jsonb_to_recordset(${JSON.stringify(of)}::text::jsonb) as p(number int, url text, "openedAt" timestamptz)
    cross join lateral (
      (select 1 as rank, t.created_at, ${workOfDoor(tx, tx.fragment`t.door`)} as work, t.acts_for as user_id, t.runner_thread_id as thread_id from cowork_threads t
        where t.org_id = ${tx.orgId} and t.repository_id = ${repositoryId} and t.pr_number = p.number and t.created_at <= coalesce(p."openedAt", 'infinity'))
      union all (select 2, w.created_at, 'ticket', w.requested_by, w.thread_id from work_item_runs w where w.org_id = ${tx.orgId} and w.pr_url = p.url and w.created_at <= coalesce(p."openedAt", 'infinity'))
      union all (select 3, s.asked_at, 'repair', s.asked_by, null from security_repairs s where s.org_id = ${tx.orgId} and s.repository_id = ${repositoryId} and s.pr_number = p.number)
    ) a order by p.number, a.rank, a.created_at`
  return new Map(rows.map(({ number, ...thread }) => [number, thread]))
}

/** People of its use whose account is gone: a runner told of it after they were deleted. An organisation reads only its own members, so it cannot know. */
export async function peopleGone(db: Db, orgId: string, since: Date): Promise<string[]> {
  const rows = await db.system('benefit.due', (tx) => tx.named('benefit.people_gone')<{ id: string }>`
    select e.user_id::text as id from (select distinct user_id from usage_events where org_id = ${orgId} and meter like 'ai.%' and occurred_at >= ${since} and user_id is not null) e where not exists (select 1 from users u where u.id = e.user_id)`, { name: 'benefit.people_gone' })
  return rows.map((r) => r.id)
}

/** Members of the organisation who linked their GitHub account (their number there): what belongs to a person alone, so no transaction of the organisation reads it. */
export async function linkedAtGitHub(db: Db, orgId: string): Promise<Map<string, string>> {
  const rows = await db.system('benefit.due', (tx) => tx.named('benefit.linked')<{ userId: string; id: string }>`
    select i.user_id::text as "userId", i.host_user_id::text as id from user_git_identities i join memberships m on m.user_id = i.user_id and m.org_id = ${orgId} where i.provider = 'github'`, { name: 'benefit.linked' })
  return new Map(rows.map((r) => [r.id, r.userId]))
}

/** The people of the organisation behind accounts at one Git host: they linked them for commits in their name (`linked`: or for what agents may read). */
export async function peopleAt(tx: OrgTx, at: { provider: string; baseUrl: string }, authors: readonly HostPerson[], linked: ReadonlyMap<string, string>): Promise<(author: HostPerson | null) => string | null> {
  if (authors.length === 0) return () => null
  const [ids, logins] = [authors.flatMap((a) => a.id ?? []), authors.flatMap((a) => a.login?.toLowerCase() ?? [])]
  const rows = await tx.named('benefit.people_at')<{ userId: string; id: string | null; login: string | null }>`
    select a.user_id::text as "userId", a.id, lower(a.login) as login from (
      select user_id, host_user_id as id, login from person_git_accounts where org_id = ${tx.orgId} and provider = ${at.provider} and base_url = ${at.baseUrl}
      -- Azure DevOps names people by the address with which they sign in to it
      union all select u.id, null, u.primary_email from memberships m join users u on u.id = m.user_id where ${at.provider} = 'azure_devops' and m.org_id = ${tx.orgId} and u.email_verified
    ) a where a.id = any(${textArray(ids)}::text[]) or (a.id is null and lower(a.login) = any(${textArray(logins)}::text[]))`
  const byId = new Map(rows.flatMap((r) => (r.id ? [[r.id, r.userId] as const] : [])))
  const byLogin = new Map(rows.flatMap((r) => (r.id === null && r.login ? [[r.login, r.userId] as const] : [])))
  return (author) => (author?.id ? (byId.get(author.id) ?? linked.get(author.id)) : undefined) ?? (author?.login ? byLogin.get(author.login.toLowerCase()) : undefined) ?? null
}

/** What was worked out from the use of a thread (whose it was, its group, what it cost) stays. */
export async function saveFacts(tx: OrgTx, repositoryId: string, facts: readonly RequestFact[], at: Date): Promise<void> {
  if (facts.length === 0) return
  const lines = [...new Map(facts.map((f) => [f.number, f])).values()].sort((a, b) => a.number - b.number)
  await tx.named('benefit.save_requests')`
    insert into benefit_requests as r (org_id, repository_id, number, state, made_by, work, user_id, threads, opened_at, ended_at, is_changed, takes_back, takes_back_commits, merge_commit, read_at)
    select ${tx.orgId}::uuid, ${repositoryId}::uuid, n.number, n.state, n."madeBy", n.work, u.id, array(select jsonb_array_elements_text(n.threads)), n."openedAt", n."endedAt", n."isChanged",
      array(select x::int from jsonb_array_elements_text(n."takesBack") x), array(select jsonb_array_elements_text(n."takesBackCommits")), n."mergeCommit", ${at}::timestamptz
    from jsonb_to_recordset(${JSON.stringify(lines)}::text::jsonb) as n(number int, state text, "madeBy" text, work text, "userId" uuid, threads jsonb, "openedAt" timestamptz, "endedAt" timestamptz, "isChanged" boolean,
      "takesBack" jsonb, "takesBackCommits" jsonb, "mergeCommit" text) left join users u on u.id = n."userId"
    on conflict (org_id, repository_id, number) do update set state = excluded.state, made_by = excluded.made_by, work = case when excluded.work <> '' or excluded.made_by <> 'agent' then excluded.work else r.work end,
      user_id = coalesce(excluded.user_id, case when r.made_by = excluded.made_by then r.user_id end), threads = case when excluded.threads = '{}' then r.threads else excluded.threads end, opened_at = excluded.opened_at,
      ended_at = excluded.ended_at, is_changed = excluded.is_changed, takes_back = excluded.takes_back, takes_back_commits = excluded.takes_back_commits, merge_commit = excluded.merge_commit, read_at = excluded.read_at`
}

/** The host has none with this number any more. */
export async function forgetRequest(tx: OrgTx, repositoryId: string, number: number): Promise<void> {
  await tx.named('benefit.forget_request')`delete from benefit_requests where org_id = ${tx.orgId} and repository_id = ${repositoryId} and number = ${number}`
}
