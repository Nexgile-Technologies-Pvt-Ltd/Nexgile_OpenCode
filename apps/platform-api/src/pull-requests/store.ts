/**
 * The pull requests in the database (PRQ-4; the migration `pull_requests` says what the rows mean): what a list shows of the open ones, and what the page showed
 * last, for as long as the Git host does not answer. Never a line of code.
 */
import type { OrgTx } from '@nexgile/db'
import { THREAD_BRANCH_PREFIX } from '@nexgile/shared/threads/worktrees'
import type { PullRequestProblem, PullRequestSort, PullRequestView } from '@nexgile/platform-client'
import { textArray } from '../modules/directory/store.ts'
import type { CommitToRead, FileToRead, HostReviewer, OpenRequest, RequestToRead } from '../specs/repo-sync/request-to-read.ts'
import type { ChangeGroup, ReadChange } from './changes.ts'
import { findChatsOf } from './chats.ts'
import { PULL_REQUEST_PROVIDERS, type PullRequestProvider } from './hosts/index.ts'
import type { HostAccount } from './people.ts'
import { holdsWords } from '../text-search/looked-for.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** Repositories of an organisation whose pull requests are read: those with the newest pushes. */
export const REPOSITORIES_MAX = 1_000

export interface RepositoryRow {
  id: string
  installationId: string
  provider: PullRequestProvider
  fullName: string
  defaultBranch: string | null
  htmlUrl: string
  /** Where its host is, as `person_git_accounts` has it. */
  baseUrl: string
  /** Only a customer's relay reaches the host (RPO-9). */
  isRelayed: boolean
}

const uuids = (tx: OrgTx, ids: readonly string[]) => tx.fragment`${`{${ids.join(',')}}`}::uuid[]`
/** Without what PostgreSQL cannot keep, and at most `max` letters. */
export const kept = (text: string, max: number): string => text.replaceAll('\0', '').toWellFormed().slice(0, max).replace(/[\ud800-\udbff]$/, '')
const keptOr = (text: string | null | undefined, max: number): string | null => (text ? kept(text, max) || null : null)

/** `c.base_url` of a repository's connection; GitHub has one address. */
const place = (tx: OrgTx, gitHubUrl: string) => tx.fragment`
  repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
  left join git_token_credentials t on t.org_id = r.org_id and t.installation_id = r.installation_id and r.provider <> 'github'
  cross join lateral (select rtrim(case when r.provider = 'github' then ${gitHubUrl}::text else t.base_url end, '/') as base_url, t.relay_source is not null as is_relayed) c`

const repositoryColumns = (tx: OrgTx) => tx.fragment`
  r.id, r.installation_id as "installationId", r.provider, r.full_name as "fullName", r.default_branch as "defaultBranch", r.html_url as "htmlUrl", coalesce(c.base_url, '') as "baseUrl", c.is_relayed as "isRelayed"`

/** Null: it is not there, was taken away, or is on no host that has pull requests. */
export async function repositoryById(tx: OrgTx, id: string, gitHubUrl: string): Promise<RepositoryRow | null> {
  const [row] = await tx.named('pull_requests.repository')<RepositoryRow>`
    select ${repositoryColumns(tx)} from ${place(tx, gitHubUrl)} where r.org_id = ${tx.orgId} and r.id = ${id} and r.removed_at is null and r.provider = any(${textArray([...PULL_REQUEST_PROVIDERS])}::text[])`
  return row ? { ...row } : null
}

/** The repositories whose page has one of these addresses (in small letters): connected twice, it is there twice. */
export async function repositoriesAt(tx: OrgTx, addresses: readonly string[], gitHubUrl: string): Promise<RepositoryRow[]> {
  const rows = await tx.named('pull_requests.repositories_at')<RepositoryRow>`
    select ${repositoryColumns(tx)} from ${place(tx, gitHubUrl)}
    where r.org_id = ${tx.orgId} and r.removed_at is null and lower(rtrim(r.html_url, '/')) = any(${textArray([...addresses])}::text[]) and r.provider = any(${textArray([...PULL_REQUEST_PROVIDERS])}::text[]) order by r.id limit 20`
  return rows.map((r) => ({ ...r }))
}

// ── what is known of a repository ───────────────────────────────────────────

/** So old the answer of a host may be: GitHub tells us what happens, the others are asked. */
const OLD_MS = { github: HOUR, busy: 2 * MINUTE, quiet: 10 * MINUTE } as const
/** Whoever presses the button again within this gets what was just read. */
const JUST_READ_MS = 15_000
/** So long one program may be at a repository before another takes over. */
export const HELD_MS = 3 * MINUTE

/** The repositories whose open ones are read, the newest push first. */
const watched = (tx: OrgTx, providers: readonly string[]) => tx.fragment`(
  select r.org_id, r.id, r.provider from repositories r join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
  where r.org_id = ${tx.orgId} and r.removed_at is null and not r.archived and r.provider = any(${textArray([...providers])}::text[])
  order by coalesce(r.pushed_at, '-infinity'::timestamptz) desc, r.id desc limit ${REPOSITORIES_MAX})`

/**
 * Notes which repositories have to be read from their hosts: never read, something happened there, or the answer is old. `isAsked`: a person pressed the button.
 * Answers whether there is anything for a job to do.
 */
export async function wantLook(tx: OrgTx, providers: readonly string[], at: Date, isAsked: boolean): Promise<boolean> {
  const before = (ms: number) => new Date(at.getTime() - ms)
  const rows = await tx.named('pull_requests.want')`
    insert into pull_request_repositories (org_id, repository_id, wanted_at)
    select w.org_id, w.id, ${at} from ${watched(tx, providers)} w left join pull_request_repositories s on s.org_id = w.org_id and s.repository_id = w.id
    where s.repository_id is null or (
      (s.held_until is null or s.held_until <= ${at}) and (s.not_before is null or s.not_before <= ${at} or (${isAsked} and s.problem <> 'limited'))
      and (s.looked_at is null or s.wanted_at > s.looked_at or s.looked_at <= case when ${isAsked} then ${before(JUST_READ_MS)}::timestamptz when w.provider = 'github' then ${before(OLD_MS.github)}::timestamptz
        when exists (select 1 from pull_requests p where p.org_id = s.org_id and p.repository_id = s.repository_id and p.closed_at is null) then ${before(OLD_MS.busy)}::timestamptz else ${before(OLD_MS.quiet)}::timestamptz end))
    on conflict (org_id, repository_id) do update set
      wanted_at = case when pull_request_repositories.looked_at is null or pull_request_repositories.wanted_at > pull_request_repositories.looked_at then least(pull_request_repositories.wanted_at, excluded.wanted_at) else excluded.wanted_at end,
      not_before = null
    returning 1`
  return rows.length > 0
}

export interface HeldRepository extends RepositoryRow {
  wantedAt: Date
}

const waits = (tx: OrgTx, at: Date) => tx.fragment`(s.looked_at is null or s.wanted_at > s.looked_at) and s.wanted_at is not null and (s.not_before is null or s.not_before <= ${at})`

/** Takes the next repository that has to be read, for `HELD_MS`; null: none is left. */
export async function holdNext(tx: OrgTx, providers: readonly string[], gitHubUrl: string, at: Date): Promise<HeldRepository | null> {
  const [held] = await tx.named('pull_requests.hold')<{ id: string; wantedAt: Date }>`
    update pull_request_repositories set held_until = ${new Date(at.getTime() + HELD_MS)}
    where org_id = ${tx.orgId} and repository_id = (
      select s.repository_id from pull_request_repositories s join repositories r on r.org_id = s.org_id and r.id = s.repository_id
      where s.org_id = ${tx.orgId} and ${waits(tx, at)} and (s.held_until is null or s.held_until <= ${at}) and r.removed_at is null and r.provider = any(${textArray([...providers])}::text[])
      order by s.looked_at nulls first, s.wanted_at, s.repository_id for update of s skip locked limit 1)
    returning repository_id as id, wanted_at as "wantedAt"`
  if (!held) return null
  const repository = await repositoryById(tx, held.id, gitHubUrl)
  // its connection went in this moment
  return repository ? { ...repository, wantedAt: held.wantedAt } : null
}

export async function holdOn(tx: OrgTx, repositoryId: string, until: Date): Promise<void> {
  await tx.named('pull_requests.hold_on')`update pull_request_repositories set held_until = ${until} where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

/** `at`: when the look began, or was wanted if another program's clock is ahead, so that what happened since is looked at again. */
export async function lookedAt(tx: OrgTx, repositoryId: string, o: { at: Date; isCut: boolean; isMoreToDo: boolean }): Promise<void> {
  await tx.named('pull_requests.looked')`
    update pull_request_repositories set looked_at = ${o.at}, held_until = null, not_before = null, problem = null, is_cut = ${o.isCut},
      wanted_at = case when ${o.isMoreToDo} then greatest(wanted_at, ${new Date(o.at.getTime() + 1)}) else wanted_at end
    where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

export async function notLooked(tx: OrgTx, repositoryId: string, problem: PullRequestProblem, notBefore: Date): Promise<void> {
  await tx.named('pull_requests.not_looked')`
    update pull_request_repositories set held_until = null, not_before = ${notBefore}, problem = ${problem} where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
}

/** The host says that something happened to these pull requests. Only what was looked at before is noted: nothing is read while nobody looks. */
export async function changedAtHost(tx: OrgTx, repositoryId: string, which: { numbers: readonly number[]; branches: readonly string[] }, at: Date): Promise<void> {
  await tx.named('pull_requests.changed_repository')`
    update pull_request_repositories set wanted_at = greatest(wanted_at, ${at}) where org_id = ${tx.orgId} and repository_id = ${repositoryId} and looked_at is not null`
  await tx.named('pull_requests.changed')`
    update pull_requests set is_stale = true where org_id = ${tx.orgId} and repository_id = ${repositoryId} and not is_stale
      and (number = any(${`{${which.numbers.join(',')}}`}::int[]) or (closed_at is null and head_ref = any(${textArray([...which.branches])}::text[])))`
}

export interface LookRow {
  repositories: number
  read: number
  isReading: boolean
  at: Date | null
  problems: Array<{ id: string; name: string; provider: PullRequestProvider; problem: PullRequestProblem; at: Date | null }>
}

/** How far the look at all repositories is. The names of those that could not be read are for whoever may open them. */
export async function lookOf(tx: OrgTx, providers: readonly string[], at: Date): Promise<LookRow> {
  const [counts] = await tx.named('pull_requests.look_counts')<Omit<LookRow, 'problems'>>`
    select count(*)::int as repositories, count(s.looked_at)::int as read, min(s.looked_at) as at, coalesce(bool_or(s.held_until > ${at} or ${waits(tx, at)}), false) as "isReading"
    from ${watched(tx, providers)} w left join pull_request_repositories s on s.org_id = w.org_id and s.repository_id = w.id`
  const problems = await tx.named('pull_requests.look_problems')<LookRow['problems'][number]>`
    select r.id, r.full_name as name, r.provider, s.problem, s.looked_at as at from ${watched(tx, providers)} w join pull_request_repositories s on s.org_id = w.org_id and s.repository_id = w.id
      join repositories r on r.org_id = w.org_id and r.id = w.id where s.problem is not null order by lower(r.full_name), r.id`
  return { ...counts!, problems: problems.map((p) => ({ ...p })) }
}

// ── one of them ─────────────────────────────────────────────────────────────

export interface PullRequestRow {
  id: string
  repositoryId: string
  number: number
  headSha: string | null
  isStale: boolean
  closedAt: Date | null
  readAt: Date
}

/** One line of a list; null: the host did not say it with the list, so what was known stays, and it is read. */
interface Line {
  id: string
  number: number
  title: string
  url: string
  state: RequestToRead['state']
  head_ref: string
  base_ref: string
  head_sha: string | null
  author_id: string | null
  author_login: string | null
  author_name: string | null
  by_program: boolean
  checks: string | null
  review: string | null
  reviewers: Array<Pick<HostReviewer, 'id' | 'login' | 'name' | 'state' | 'isTeam'>> | null
  additions: number | null
  deletions: number | null
  files: number | null
  opened_at: string | null
  changed_at: string | null
}

const reviewersKept = (reviewers: readonly HostReviewer[]) =>
  reviewers.slice(0, 500).map((r) => ({ id: keptOr(r.id, 320), login: keptOr(r.login, 320), name: kept(r.name, 320), state: r.state, isTeam: r.isTeam }))

function lineOf(request: OpenRequest | RequestToRead): Line {
  const whole = 'summary' in request ? request : null
  return {
    id: Bun.randomUUIDv7(), number: request.number, title: kept(request.title, 1_000), url: kept(request.url, 2_048), state: request.state, head_ref: kept(request.headRef, 1_000), base_ref: kept(request.baseRef, 1_000), head_sha: request.headSha,
    author_id: keptOr(request.author?.id, 320), author_login: keptOr(request.author?.login, 320), author_name: keptOr(request.author?.name, 320), by_program: request.isByProgram,
    checks: whole?.summary.checks ?? null, review: whole?.summary.review ?? null, reviewers: whole ? reviewersKept(whole.reviewers) : null, additions: whole?.additions ?? null, deletions: whole?.deletions ?? null, files: whole?.files ?? null,
    opened_at: request.openedAt, changed_at: request.changedAt,
  }
}

const closed = (tx: OrgTx) => tx.fragment`n.state in ('merged', 'closed')`

/**
 * What the host just said of them. Those of a list without their checks and reviewers (`isWhole` false) keep what was known, and are read one by one when they are
 * new, changed since, or have another newest commit.
 */
export async function savePullRequests(tx: OrgTx, repositoryId: string, requests: ReadonlyArray<OpenRequest | RequestToRead>, isWhole: boolean, at: Date): Promise<Array<{ id: string; number: number }>> {
  if (requests.length === 0) return []
  const lines = [...new Map(requests.map((r) => [r.number, lineOf(r)])).values()].sort((a, b) => a.number - b.number)
  const saved = await tx.named('pull_requests.save')<{ id: string; number: number }>`
    insert into pull_requests as p (id, org_id, repository_id, number, title, url, state, head_ref, base_ref, head_sha, author_id, author_login, author_name, by_program, checks, review, reviewers, additions, deletions, files,
      opened_at, changed_at, closed_at, is_stale, read_at)
    select n.id, ${tx.orgId}, ${repositoryId}, n.number, n.title, n.url, n.state, n.head_ref, n.base_ref, n.head_sha, n.author_id, n.author_login, n.author_name, n.by_program, coalesce(n.checks, 'none'), coalesce(n.review, 'none'),
      coalesce(n.reviewers, '[]'), n.additions, n.deletions, n.files, n.opened_at, n.changed_at, case when ${closed(tx)} then ${at}::timestamptz end, ${!isWhole}, ${at}
    from jsonb_to_recordset(${JSON.stringify(lines)}::text::jsonb) as n(id uuid, number int, title text, url text, state text, head_ref text, base_ref text, head_sha text, author_id text, author_login text, author_name text, by_program boolean,
      checks text, review text, reviewers jsonb, additions int, deletions int, files int, opened_at timestamptz, changed_at timestamptz)
    on conflict (org_id, repository_id, number) do update set
      title = excluded.title, url = excluded.url, state = excluded.state, head_ref = excluded.head_ref, base_ref = excluded.base_ref, head_sha = coalesce(excluded.head_sha, p.head_sha),
      author_id = excluded.author_id, author_login = excluded.author_login, author_name = excluded.author_name, by_program = excluded.by_program,
      checks = case when ${isWhole} then excluded.checks else p.checks end, review = case when ${isWhole} then excluded.review else p.review end, reviewers = case when ${isWhole} then excluded.reviewers else p.reviewers end,
      additions = case when ${isWhole} then excluded.additions else p.additions end, deletions = case when ${isWhole} then excluded.deletions else p.deletions end, files = case when ${isWhole} then excluded.files else p.files end,
      opened_at = coalesce(excluded.opened_at, p.opened_at), changed_at = coalesce(excluded.changed_at, p.changed_at), closed_at = case when excluded.closed_at is not null then coalesce(p.closed_at, excluded.closed_at) end,
      is_stale = not ${isWhole} and (p.is_stale or p.closed_at is not null or excluded.changed_at is distinct from p.changed_at or (excluded.head_sha is not null and excluded.head_sha is distinct from p.head_sha)),
      read_at = case when ${isWhole} then excluded.read_at else p.read_at end
    returning p.id, p.number`
  const byPrograms = new Set(lines.filter((l) => l.by_program).map((l) => l.number))
  await findChatsOf(tx, saved.filter((s) => byPrograms.has(s.number)).map((s) => s.id))
  return saved
}

/** Those that the host no longer has among the open ones. */
export async function closeOthers(tx: OrgTx, repositoryId: string, open: readonly number[], at: Date): Promise<void> {
  await tx.named('pull_requests.close_others')`
    update pull_requests set state = 'closed', closed_at = ${at}, is_stale = true where org_id = ${tx.orgId} and repository_id = ${repositoryId} and closed_at is null and not (number = any(${`{${open.join(',')}}`}::int[]))`
}

/** The numbers of open ones that have to be read one by one: what is not known yet first, then those whose checks run, then the oldest answers. */
export async function toRead(tx: OrgTx, repositoryId: string, o: { pendingBefore: Date; before: Date; limit: number; notIn?: readonly number[] }): Promise<{ numbers: number[]; isMore: boolean }> {
  const rows = await tx.named('pull_requests.to_read')<{ number: number }>`
    select number from pull_requests where org_id = ${tx.orgId} and repository_id = ${repositoryId} and closed_at is null
      and (is_stale or (checks = 'pending' and read_at <= ${o.pendingBefore}) or read_at <= ${o.before} or not (number = any(${o.notIn ? `{${o.notIn.join(',')}}` : null}::int[])))
    order by is_stale desc, checks = 'pending' desc, read_at, number limit ${o.limit + 1}`
  return { numbers: rows.slice(0, o.limit).map((r) => r.number), isMore: rows.length > o.limit }
}

/** The host has none with this number any more. */
export async function gonePullRequest(tx: OrgTx, repositoryId: string, number: number): Promise<void> {
  await tx.named('pull_requests.gone')`delete from pull_requests where org_id = ${tx.orgId} and repository_id = ${repositoryId} and number = ${number}`
}

// ── what the page showed last ───────────────────────────────────────────────

/** A changed file without its difference. */
export type KeptFile = Pick<ReadChange, 'path' | 'previousPath' | 'status' | 'additions' | 'deletions' | 'without' | 'quiet' | 'isMoved' | 'isPicture' | 'digest'>
export interface KeptFiles {
  version: number
  head: string
  files: KeptFile[]
  isMore: boolean
  groups: ChangeGroup[]
}
export interface KeptPage {
  request: RequestToRead
  commits?: { head: string; commits: CommitToRead[]; isMore: boolean }
}

export interface PageRow extends PullRequestRow {
  page: KeptPage | null
  files: KeptFiles | null
  pageReadAt: Date | null
}

export async function pageOf(tx: OrgTx, repositoryId: string, number: number): Promise<PageRow | null> {
  const [row] = await tx.named('pull_requests.page')<PageRow>`
    select p.id, p.repository_id as "repositoryId", p.number, p.head_sha as "headSha", p.is_stale as "isStale", p.closed_at as "closedAt", p.read_at as "readAt", g.page, g.files, g.read_at as "pageReadAt"
    from pull_requests p left join pull_request_pages g on g.org_id = p.org_id and g.pull_request_id = p.id where p.org_id = ${tx.orgId} and p.repository_id = ${repositoryId} and p.number = ${number}`
  return row ? { ...row } : null
}

/** Everything but what is too long for a page that is only kept for bad times. */
const clean = <T>(value: T): T => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'string' ? v.replaceAll('\0', '').toWellFormed() : v))) as T

/** Keeps what the page shows. The commits and the files of another commit are forgotten. */
export async function savePage(tx: OrgTx, pullRequestId: string, request: RequestToRead, at: Date): Promise<void> {
  if (request.headSha === null) return
  await tx.named('pull_requests.save_page')`
    insert into pull_request_pages as g (org_id, pull_request_id, head_sha, page, read_at) values (${tx.orgId}, ${pullRequestId}, ${request.headSha}, ${clean({ request })}::jsonb, ${at})
    on conflict (org_id, pull_request_id) do update set head_sha = excluded.head_sha, read_at = excluded.read_at,
      page = case when g.head_sha = excluded.head_sha and g.page ? 'commits' then excluded.page || jsonb_build_object('commits', g.page -> 'commits') else excluded.page end,
      files = case when g.head_sha = excluded.head_sha then g.files end
    where g.read_at <= excluded.read_at`
}

export async function saveCommits(tx: OrgTx, pullRequestId: string, commits: NonNullable<KeptPage['commits']>): Promise<void> {
  await tx.named('pull_requests.save_commits')`
    update pull_request_pages set page = page || ${clean({ commits })}::jsonb where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and head_sha = ${commits.head}`
}

export async function saveFiles(tx: OrgTx, pullRequestId: string, files: KeptFiles): Promise<void> {
  await tx.named('pull_requests.save_files')`
    update pull_request_pages set files = ${clean(files)}::jsonb where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and head_sha = ${files.head}`
}

export const keptFile = ({ path, previousPath, status, additions, deletions, without, quiet, isMoved, isPicture, digest }: ReadChange | (FileToRead & KeptFile)): KeptFile =>
  ({ path, previousPath, status, additions, deletions, without, quiet, isMoved, isPicture, digest })

// ── which files the person has read ─────────────────────────────────────────

export async function readDigests(tx: OrgTx, pullRequestId: string, userId: string): Promise<Map<string, string>> {
  const rows = await tx.named('pull_requests.read_files')<{ path: string; digest: string }>`
    select path, digest from pull_request_read_files where org_id = ${tx.orgId} and pull_request_id = ${pullRequestId} and user_id = ${userId}`
  return new Map(rows.map((r) => [r.path, r.digest]))
}

export async function markFiles(tx: OrgTx, pullRequestId: string, userId: string, files: ReadonlyArray<{ path: string; digest: string }>, isRead: boolean, at: Date): Promise<void> {
  const list = JSON.stringify([...new Map(files.map((f) => [f.path, f])).values()].sort((a, b) => (a.path < b.path ? -1 : 1)))
  if (isRead) {
    await tx.named('pull_requests.mark_read')`
      insert into pull_request_read_files (org_id, pull_request_id, user_id, path, digest, read_at)
      select ${tx.orgId}, ${pullRequestId}, ${userId}, f.path, f.digest, ${at} from jsonb_to_recordset(${list}::text::jsonb) as f(path text, digest text)
      on conflict (org_id, pull_request_id, user_id, path) do update set digest = excluded.digest, read_at = excluded.read_at`
  } else {
    await tx.named('pull_requests.mark_unread')`
      delete from pull_request_read_files t using jsonb_to_recordset(${list}::text::jsonb) as f(path text) where t.org_id = ${tx.orgId} and t.pull_request_id = ${pullRequestId} and t.user_id = ${userId} and t.path = f.path`
  }
}

// ── the list ────────────────────────────────────────────────────────────────

export interface Wanted {
  view: PullRequestView
  repositoryId?: string
  query?: string
  checks?: string
  review?: string
  sort: PullRequestSort
  after?: { value: string; id: string }
  limit: number
}

export interface Whose {
  accounts: readonly HostAccount[]
  userId: string | null
  /** The repositories that they may open; null: every one. */
  open: readonly string[] | null
  providers: readonly string[]
  gitHubUrl: string
  botLogin: string | null
}

export interface EntryRow {
  id: string
  number: number
  title: string
  url: string
  state: 'open' | 'draft'
  repositoryId: string
  repositoryName: string
  provider: PullRequestProvider
  authorName: string | null
  byProgram: boolean
  isMe: boolean
  isAgents: boolean
  forName: string | null
  threadId: string | null
  checks: 'none' | 'pending' | 'failing' | 'passing'
  review: 'none' | 'review_required' | 'approved' | 'changes_requested'
  waitsForMe: boolean
  additions: number | null
  deletions: number | null
  files: number | null
  openedAt: Date | null
  changedAt: Date | null
  sortValue: string
}

const isPerson = (tx: OrgTx, accounts: readonly HostAccount[], id: ReturnType<OrgTx['fragment']>, login: ReturnType<OrgTx['fragment']>) => tx.fragment`exists (
  select 1 from jsonb_to_recordset(${JSON.stringify(accounts)}::text::jsonb) as me(provider text, "baseUrl" text, id text, login text)
  where me.provider = r.provider and me."baseUrl" = c.base_url and case when me.id is not null and ${id} is not null then me.id = ${id} else lower(me.login) = lower(${login}) end)`

/**
 * Whose agent opened `p`: the thread or the run of a work item that has it as its pull request and was there before it (a thread that a person starts on the pull
 * request of somebody else did not open it), a chat or a thread of the app in a workspace (`chats.ts`; one in a person's name is that person's, whoever has the
 * workspace), a repair of a found weakness, or anything of ours that opened it as our App. A thread is known by its branch too, also when it works in the name of
 * a person. GitHub's GraphQL calls a bot by its name without "[bot]" (`isBotLogin`).
 */
export const byAgent = (tx: OrgTx, botLogin: string | null) => tx.fragment`lateral (
  select a.thread_id, a.for_user, a.rank from (
    (select t.id as thread_id, t.acts_for as for_user, 1 as rank from cowork_threads t
      where t.org_id = p.org_id and t.repository_id = p.repository_id and t.pr_number = p.number and t.created_at <= coalesce(p.opened_at, 'infinity') order by t.created_at, t.id limit 1)
    union all (select null, w.requested_by, 2 from work_item_runs w where w.org_id = p.org_id and w.pr_url = p.url and w.created_at <= coalesce(p.opened_at, 'infinity') order by w.created_at, w.id limit 1)
    union all (select null, case when p.by_program then w.owner_user_id end, 3 from workspaces w where w.org_id = p.org_id and w.id = p.agent_workspace_id)
    union all (select null, null, 4 from security_repairs s where s.org_id = p.org_id and s.repository_id = p.repository_id and s.pr_number = p.number limit 1)
    union all (select null, null, 5 where starts_with(p.head_ref, ${THREAD_BRANCH_PREFIX})
      or exists (select 1 from runner_watches w where w.org_id = p.org_id and w.repo = lower(r.full_name) and w.kind = 'own_branch' and w.event = p.head_ref)
      or (r.provider = 'github' and (lower(p.author_login) = lower(${botLogin}::text) or (p.by_program and lower(p.author_login || '[bot]') = lower(${botLogin}::text)))))
  ) a order by a.rank limit 1)`

const base = (tx: OrgTx, who: Whose) => tx.fragment`
  select p.id, p.number, p.title, p.url, p.state, p.repository_id, r.full_name, r.provider, p.author_name, p.by_program, p.checks, p.review, p.additions, p.deletions, p.files, p.opened_at, p.changed_at, p.head_ref,
    a.rank is not null as is_agents, a.thread_id, a.for_user, ${isPerson(tx, who.accounts, tx.fragment`p.author_id`, tx.fragment`p.author_login`)} as is_me,
    exists (select 1 from jsonb_to_recordset(p.reviewers) as v(id text, login text, state text, "isTeam" boolean) where v.state = 'asked' and not v."isTeam" and ${isPerson(tx, who.accounts, tx.fragment`v.id`, tx.fragment`v.login`)}) as waits
  from pull_requests p join ${place(tx, who.gitHubUrl)} on r.org_id = p.org_id and r.id = p.repository_id left join ${byAgent(tx, who.botLogin)} a on true
  where p.org_id = ${tx.orgId} and p.closed_at is null and r.removed_at is null and r.provider = any(${textArray([...who.providers])}::text[])
    and ${who.open === null ? tx.fragment`true` : tx.fragment`p.repository_id = any(${uuids(tx, who.open)})`}`

const filtered = (tx: OrgTx, who: Whose, o: Pick<Wanted, 'repositoryId' | 'query' | 'checks' | 'review'>) => {
  // `#12` and `12` are a number, and also words of a title
  const number = o.query && /^#?\d{1,9}$/.test(o.query) ? Number(o.query.replace('#', '')) : null
  return tx.fragment`
  with every as materialized (${base(tx, who)}), found as (
    select e.*, (e.is_me or e.for_user = ${who.userId}::uuid) is true as is_mine from every e
    where (${o.repositoryId ?? null}::uuid is null or e.repository_id = ${o.repositoryId ?? null}::uuid) and (${o.checks ?? null}::text is null or e.checks = ${o.checks ?? null}) and (${o.review ?? null}::text is null or e.review = ${o.review ?? null})
      and (${holdsWords(tx, tx.fragment`concat_ws(' ', e.title, e.full_name, e.author_name, e.head_ref)`, o.query)} or e.number = ${number}::int))`
}

const inView = (tx: OrgTx, view: PullRequestView) => (view === 'waits' ? tx.fragment`f.waits` : view === 'mine' ? tx.fragment`f.is_mine` : view === 'agents' ? tx.fragment`f.is_agents` : tx.fragment`true`)

export async function listOpen(tx: OrgTx, who: Whose, o: Wanted): Promise<EntryRow[]> {
  const value = o.sort === 'size' ? tx.fragment`coalesce(f.additions + f.deletions, 2147483647)::float8` : o.sort === 'age' ? tx.fragment`extract(epoch from coalesce(f.opened_at, f.changed_at, 'epoch'))::float8` : tx.fragment`-extract(epoch from coalesce(f.changed_at, f.opened_at, 'epoch'))::float8`
  return (await tx.named('pull_requests.list')<EntryRow>`
    ${filtered(tx, who, o)}, sorted as (select f.*, ${value} as sort_value from found f where ${inView(tx, o.view)})
    select f.id, f.number, f.title, f.url, f.state, f.repository_id as "repositoryId", f.full_name as "repositoryName", f.provider, f.author_name as "authorName", f.by_program as "byProgram", f.is_me as "isMe", f.is_agents as "isAgents",
      u.display_name as "forName", f.thread_id as "threadId", f.checks, f.review, f.waits as "waitsForMe", f.additions, f.deletions, f.files, f.opened_at as "openedAt", f.changed_at as "changedAt", f.sort_value::text as "sortValue"
    from sorted f left join users u on u.id = f.for_user
    where ${o.after?.value ?? null}::float8 is null or (f.sort_value, f.id) > (${o.after?.value ?? null}::float8, ${o.after?.id ?? null}::uuid) order by f.sort_value, f.id limit ${o.limit}`).map((r) => ({ ...r }))
}

export async function countOpen(tx: OrgTx, who: Whose, o: Pick<Wanted, 'repositoryId' | 'query' | 'checks' | 'review'>): Promise<{ counts: Record<PullRequestView, number>; repositories: Array<{ id: string; name: string; provider: PullRequestProvider; open: number }> }> {
  const [row] = await tx.named('pull_requests.counts')<{ counts: Record<PullRequestView, number>; repositories: Array<{ id: string; name: string; provider: PullRequestProvider; open: number }> }>`
    ${filtered(tx, who, o)}
    select (select json_build_object('open', count(*), 'waits', count(*) filter (where f.waits), 'mine', count(*) filter (where f.is_mine), 'agents', count(*) filter (where f.is_agents)) from found f) as counts,
      (select coalesce(json_agg(g order by lower(g.name), g.id), '[]') from (select e.repository_id as id, e.full_name as name, e.provider, count(*)::int as open from every e group by 1, 2, 3 order by lower(e.full_name), e.repository_id limit ${REPOSITORIES_MAX}) g) as repositories`
  return row!
}

/** The repositories with an open one or with a problem, for the question whether the person may open them. */
export async function repositoriesInList(tx: OrgTx): Promise<string[]> {
  return (await tx.named('pull_requests.in_list')<{ id: string }>`
    select repository_id as id from pull_requests where org_id = ${tx.orgId} and closed_at is null union select repository_id from pull_request_repositories where org_id = ${tx.orgId} and problem is not null order by 1`).map((r) => r.id)
}

/** What was read of it is old: somebody just did something there. */
export async function noteChanged(tx: OrgTx, id: string): Promise<void> {
  await tx.named('pull_requests.noted')`update pull_requests set is_stale = true where org_id = ${tx.orgId} and id = ${id}`
}

/** Whose agent opened this one. */
export async function agentOf(tx: OrgTx, pullRequestId: string, botLogin: string | null): Promise<{ threadId: string | null; userId: string | null; forName: string | null } | null> {
  const [row] = await tx.named('pull_requests.agent')<{ threadId: string | null; userId: string | null; forName: string | null }>`
    select a.thread_id as "threadId", a.for_user as "userId", u.display_name as "forName" from pull_requests p join repositories r on r.org_id = p.org_id and r.id = p.repository_id join ${byAgent(tx, botLogin)} a on true
      left join users u on u.id = a.for_user where p.org_id = ${tx.orgId} and p.id = ${pullRequestId}`
  return row ? { ...row } : null
}
