/**
 * CTL-5: what the Git hosts said about each person, as rows. Whether somebody may read a repository is answered here and nowhere else: by `mayReadRow` in a
 * statement, and by `whyNotRow` where a page says why not. An answer of a host holds for an hour, and what nobody said is a no.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { RepositoryRightsProblem } from '@nexgile/platform-client'

/** What a host said holds for so long when it cannot be asked again. */
export const HOLDS_MS = 60 * 60_000

export const uuidList = (ids: readonly string[]): string => `{${ids.join(',')}}`

type Fragments = Pick<Tx, 'fragment'>
/** A column or a value of a statement. */
type Value = SqlFragment | string

/**
 * The address of the Git server of `r` (a repository) with its connection `i` and its credential `c`, as people's accounts are kept with it. A server
 * without one has the beginning of the clone address.
 */
export const serverOf = (tx: Fragments, gitHubUrl: string): SqlFragment =>
  tx.fragment`case when r.provider = 'github' then ${gitHubUrl}::text else coalesce(regexp_replace(c.base_url, '/+$', ''), substring(r.clone_url from '^[a-z]+://[^/]+'), 'https://unknown') end`

/** The host of `r` can be asked for a person's rights: it is one that we know, the repository is still connected, and it is not behind a relay. */
export const canBeAsked = (tx: Fragments): SqlFragment =>
  tx.fragment`(r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and r.removed_at is null and i.removed_at is null and (r.provider = 'github' or (c.base_url is not null and c.relay_source is null)))`

/** `r` with what `serverOf` and `canBeAsked` read. */
export const withServer = (tx: Fragments): SqlFragment =>
  tx.fragment`join git_installations i on i.org_id = r.org_id and i.id = r.installation_id left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id`

/** `userId` may read the repository `r`: anybody a public one and what is on no Git host (its project says who sees it), the others when their host said so after `since`. */
export const mayReadRow = (tx: Fragments, userId: Value, since: Date): SqlFragment => tx.fragment`(
  r.provider = 'import' or not r.private or exists (
    select 1 from repository_rights x left join repository_rights_looks l on l.org_id = x.org_id and l.user_id = x.user_id and l.base_url = x.base_url
    where x.org_id = r.org_id and x.user_id = ${userId}::uuid and x.repository_id = r.id and x.can_read and greatest(x.asked_at, l.asked_at) > ${since}))`

/** Why not, for one that `mayReadRow` refuses, with `withServer`. */
export const whyNotRow = (tx: Fragments, userId: Value, since: Date, gitHubUrl: string): SqlFragment => tx.fragment`(
  case when not ${canBeAsked(tx)} then 'no_sign_in'
  else coalesce((
    select case
      when l.problem in ('not_linked', 'ended', 'sso', 'no_sign_in') then l.problem
      when x.repository_id is null and l.asked_at > ${since} then 'no_access'
      when not x.can_read and greatest(x.asked_at, l.asked_at) > ${since} then 'no_access'
      else 'away' end
    from repository_rights_looks l left join repository_rights x on x.org_id = l.org_id and x.user_id = l.user_id and x.repository_id = r.id
    where l.org_id = r.org_id and l.user_id = ${userId}::uuid and l.base_url = ${serverOf(tx, gitHubUrl)}), 'not_linked') end)`

export interface RepositoryFacts {
  id: string
  fullName: string
  provider: 'github' | 'gitlab' | 'generic' | 'azure_devops' | 'bitbucket' | 'import'
  baseUrl: string
  hostId: string
  installation: string
  installationId: string
  /** The host is asked for each person: it is private, and can be asked. */
  isAsked: boolean
  mayRead: boolean
  why: RepositoryRightsProblem
  /** When the host last said whether; null: never. */
  saidAt: Date | null
}

/** The repositories with what is known for the person. `ids` null: every one that a host is asked for. */
export async function factsOf(tx: OrgTx, userId: string, ids: readonly string[] | null, since: Date, gitHubUrl: string): Promise<RepositoryFacts[]> {
  const rows = await tx.named('repository_rights.facts')<RepositoryFacts>`
    select r.id, r.full_name as "fullName", r.provider, ${serverOf(tx, gitHubUrl)} as "baseUrl", split_part(r.external_id, '@', 1) as "hostId", i.external_id as installation,
      r.installation_id as "installationId", r.private and ${canBeAsked(tx)} as "isAsked", ${mayReadRow(tx, userId, since)} as "mayRead", ${whyNotRow(tx, userId, since, gitHubUrl)} as why,
      (select greatest(x.asked_at, l.asked_at) from repository_rights x left join repository_rights_looks l on l.org_id = x.org_id and l.user_id = x.user_id and l.base_url = x.base_url
        where x.org_id = r.org_id and x.user_id = ${userId}::uuid and x.repository_id = r.id) as "saidAt"
    from repositories r ${withServer(tx)}
    where r.org_id = ${tx.orgId} and ${ids === null ? tx.fragment`r.private and ${canBeAsked(tx)}` : tx.fragment`r.id = any(${uuidList(ids)}::uuid[])`}
    order by r.id`
  return rows.map((r) => ({ ...r, saidAt: r.saidAt === null ? null : new Date(r.saidAt) }))
}

export interface Look {
  baseUrl: string
  account: string | null
  /** When the host last answered with the whole list. */
  askedAt: Date | null
  triedAt: Date
  problem: RepositoryRightsProblem | null
}

export async function looksOf(tx: OrgTx, userId: string): Promise<Map<string, Look>> {
  const rows = await tx.named('repository_rights.looks')<Look>`
    select base_url as "baseUrl", account, asked_at as "askedAt", tried_at as "triedAt", problem from repository_rights_looks where org_id = ${tx.orgId} and user_id = ${userId}`
  return new Map(rows.map((l) => [l.baseUrl, { ...l, askedAt: l.askedAt === null ? null : new Date(l.askedAt), triedAt: new Date(l.triedAt) }]))
}

/** One that was connected after `at` is in no list of before. The first 48 bits of our ids are their time (RFC 9562, version 7). */
export async function hasNewSince(tx: OrgTx, baseUrl: string, gitHubUrl: string, at: Date): Promise<boolean> {
  const first = at.getTime().toString(16).padStart(12, '0')
  const rows = await tx.named('repository_rights.new_since')`
    select 1 from repositories r ${withServer(tx)}
    where r.org_id = ${tx.orgId} and r.id > ${`${first.slice(0, 8)}-${first.slice(8)}-0000-0000-000000000000`}::uuid and r.private and ${canBeAsked(tx)} and ${serverOf(tx, gitHubUrl)} = ${baseUrl} limit 1`
  return rows.length > 0
}

interface Answer {
  userId: string
  baseUrl: string
  /** Whose rights these are at the host. */
  account: string
  /** When the question began. */
  at: Date
  /** Our ids of what was asked for, and of what may be read. */
  asked: readonly string[]
  readable: ReadonlySet<string>
  /** Every repository of the server that the organisation has. */
  isWhole: boolean
}

/**
 * What the host said. Only what changed is written, and what was asked for later stays as it is. False: the person is no member any more, or has linked
 * another account meanwhile.
 */
export async function writeAnswer(tx: OrgTx, { userId, baseUrl, account, at, asked, readable, isWhole }: Answer): Promise<boolean> {
  const [member] = await tx.named('repository_rights.member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId} for key share`
  if (!member) return false
  const [before] = await tx.named('repository_rights.look_lock')<{ account: string | null }>`
    select account from repository_rights_looks where org_id = ${tx.orgId} and user_id = ${userId} and base_url = ${baseUrl} for update`
  // the rights of another account are none of this one's
  if (before && before.account !== account) await forgetRights(tx, userId, baseUrl)
  await tx.named('repository_rights.look_answered')`
    insert into repository_rights_looks as l (org_id, user_id, base_url, account, asked_at, tried_at, problem) values (${tx.orgId}, ${userId}, ${baseUrl}, ${account}, ${isWhole ? at : null}, ${at}, null)
    on conflict (org_id, user_id, base_url) do update set account = excluded.account, tried_at = greatest(l.tried_at, excluded.tried_at), problem = null, asked_at = greatest(l.asked_at, excluded.asked_at)`
  const open = asked.filter((id) => readable.has(id))
  await tx.named('repository_rights.readable')`
    insert into repository_rights as x (org_id, user_id, repository_id, base_url, can_read, asked_at)
    select ${tx.orgId}, ${userId}, r.id, ${baseUrl}, true, ${at} from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidList(open)}::uuid[])
    on conflict (org_id, user_id, repository_id) do update set can_read = true, asked_at = excluded.asked_at, base_url = excluded.base_url
    where x.asked_at <= excluded.asked_at and (${!isWhole} or not x.can_read or x.base_url <> excluded.base_url)`
  if (isWhole) {
    await tx.named('repository_rights.not_in_list')`
      update repository_rights set can_read = false, asked_at = ${at}
      where org_id = ${tx.orgId} and user_id = ${userId} and base_url = ${baseUrl} and can_read and asked_at <= ${at} and repository_id <> all(${uuidList(open)}::uuid[])`
  } else {
    const closed = asked.filter((id) => !readable.has(id))
    await tx.named('repository_rights.not_readable')`
      insert into repository_rights as x (org_id, user_id, repository_id, base_url, can_read, asked_at)
      select ${tx.orgId}, ${userId}, r.id, ${baseUrl}, false, ${at} from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidList(closed)}::uuid[])
      on conflict (org_id, user_id, repository_id) do update set can_read = false, asked_at = excluded.asked_at, base_url = excluded.base_url where x.asked_at <= excluded.asked_at`
  }
  return true
}

/** The host gave no answer. While it is only away, what it said before holds; else nothing of it does. */
export async function writeProblem(tx: OrgTx, userId: string, baseUrl: string, problem: RepositoryRightsProblem, at: Date): Promise<void> {
  if (problem !== 'away') await forgetRights(tx, userId, baseUrl)
  await tx.named('repository_rights.look_failed')`
    insert into repository_rights_looks as l (org_id, user_id, base_url, tried_at, problem)
    select ${tx.orgId}, m.user_id, ${baseUrl}, ${at}, ${problem} from memberships m where m.org_id = ${tx.orgId} and m.user_id = ${userId}
    on conflict (org_id, user_id, base_url) do update set tried_at = greatest(l.tried_at, excluded.tried_at), problem = excluded.problem`
}

/** Nothing is known of them any more: at this server, or (`baseUrl` null) at any. `userId` null: of nobody. */
export async function forgetRights(tx: OrgTx, userId: string | null, baseUrl: string | null): Promise<void> {
  const which = tx.fragment`org_id = ${tx.orgId} and (${userId}::uuid is null or user_id = ${userId}::uuid) and (${baseUrl}::text is null or base_url = ${baseUrl}::text)`
  await tx.named('repository_rights.forget')`delete from repository_rights where ${which}`
  await tx.named('repository_rights.forget_looks')`delete from repository_rights_looks where ${which}`
}
