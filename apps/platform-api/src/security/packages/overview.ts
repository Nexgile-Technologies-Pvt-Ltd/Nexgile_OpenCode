/** What the page "Are we affected?" shows before anybody asks (SCN-4): what was read, what could not be, what became known since yesterday, and the versions that people marked. */
import type { OrgTx } from '@nexgile/db'
import { PACKAGE_ANSWER_LIMITS as L, CODE_FINDING_SEVERITIES, type MarkPackageVersionBody, type PackageNews, type PackageOverview, type PackagePlace, type PackageRepositories, type PackageRepository } from '@nexgile/platform-client'
import { isWeak } from '@nexgile/shared/package-versions'
import { ApiError } from '../../http/errors.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { inOpenRepository } from '../findings/rows.ts'
import { byWhom } from '../findings/take.ts'
import type { FindingActor } from '../findings/types.ts'
import type { PackagesEnv } from './env.ts'
import { ASKED_MS, askForPlace, mainPlaceOf } from './jobs.ts'
import { type RangeRow, weaknessesOf, weakOf } from './look.ts'

const NEWS_MS = 24 * 3_600_000
/** Repositories whose files are read: connected, and not one that Studio took in from a file. */
const connected = (tx: OrgTx) => tx.fragment`r.org_id = ${tx.orgId} and r.removed_at is null and r.provider <> 'import' and r.default_branch <> ''`

/** The repositories that have a place, or will have one. */
export const repositoriesRead = async (tx: OrgTx): Promise<string[]> => (await tx.named('security.packages_repositories')<{ id: string }>`select r.id from repositories r where ${connected(tx)} order by r.id`).map(({ id }) => id)

interface PlaceShown {
  id: string
  repositoryId: string
  fullName: string
  kind: 'main' | 'marked'
  type: PackagePlace['type']
  name: string
  commit: string | null
  readAt: Date | null
  isReading: boolean
  problem: PackagePlace['problem']
  files: number
  packages: number
  isCut: boolean
  unread: PackagePlace['unread']
}
const placesOf = (tx: OrgTx, where: ReturnType<OrgTx['fragment']>, now: Date) => tx.named('security.packages_places')<PlaceShown>`
  select p.id, p.repository_id as "repositoryId", r.full_name as "fullName", p.kind, p.ref_type as type, p.ref_name as name, p.commit_sha as commit, p.read_at as "readAt", coalesce(p.reading_until > ${now} or p.asked_at > ${new Date(now.getTime() - ASKED_MS)}, false) or (p.commit_sha is null and p.problem is null) as "isReading", p.problem, p.is_cut as "isCut",
    f.files, f.packages, f.unread
  from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
    cross join lateral (
      select count(*)::int as files, coalesce(sum(packages), 0)::int as packages, coalesce(jsonb_agg(jsonb_build_object('path', path, 'problem', problem) order by path) filter (where problem is not null), '[]') as unread from security_package_files where org_id = p.org_id and place_id = p.id) f
  where p.org_id = ${tx.orgId} and ${where} order by p.kind, p.ref_type, p.ref_name`
const placeJson = ({ repositoryId: _repositoryId, fullName: _fullName, readAt, unread, ...place }: PlaceShown): PackagePlace => ({ ...place, readAt: readAt?.toISOString() ?? null, unread: unread.slice(0, L.files) })

/** Weaknesses of the last day whose package is used here, and how many open repositories have a version that is affected. */
async function newsOf(tx: OrgTx, open: OpenRepositories, now: Date, isTold: boolean): Promise<PackageNews[]> {
  const rows = await tx.named('security.packages_new_weak')<RangeRow & { newAt: Date }>`
    select r.ecosystem, r.name_key as "nameKey", r.name, r.weak, a.id, to_jsonb(a.aliases) as aliases, a.severity, a.is_malicious as "isMalicious", a.summary, a.published_at as "publishedAt", a.new_at as "newAt"
    from advisories a join advisory_ranges r on r.ecosystem = a.ecosystem and r.advisory_id = a.id
    where a.new_at > ${new Date(now.getTime() - NEWS_MS)} and not a.is_withdrawn and exists (select 1 from security_packages k where k.org_id = ${tx.orgId} and k.name_key = r.name_key and k.ecosystem = r.ecosystem)`
  if (rows.length === 0) return []
  const names = [...new Map(rows.map((one) => [`${one.ecosystem}\0${one.nameKey}`, { ecosystem: one.ecosystem, name_key: one.nameKey }])).values()]
  const used = await tx.named('security.packages_new_used')<{ ecosystem: RangeRow['ecosystem']; name: string; version: string; repositoryId: string }>`
    select distinct k.ecosystem, k.name, k.version, p.repository_id as "repositoryId" from jsonb_to_recordset(${JSON.stringify(names)}::text::jsonb) as n(ecosystem text, name_key text)
      join security_packages k on k.org_id = ${tx.orgId} and k.name_key = n.name_key and k.ecosystem = n.ecosystem join security_package_files f on f.org_id = k.org_id and f.id = k.file_id
      join security_package_places p on p.org_id = f.org_id and p.id = f.place_id join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
    where ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)}`
  const told = isTold ? new Map((await tx.named('security.packages_new_told')<{ id: string; toldAt: Date }>`select advisory_id as id, told_at as "toldAt" from security_package_notices where org_id = ${tx.orgId} and told_at is not null`).map(({ id, toldAt }) => [id, toldAt])) : new Map<string, Date>()
  const newAt = new Map(rows.map((one) => [one.id, one.newAt]))
  const RANK = (severity: PackageNews['severity']) => (severity === null ? 2.5 : CODE_FINDING_SEVERITIES.indexOf(severity))
  return weaknessesOf(rows).flatMap((weakness): PackageNews[] => {
    const near = used.filter((one) => weakOf(weakness, one).length > 0)
    if (near.length === 0) return []
    const hit = near.filter((one) => one.version !== '' && weakOf(weakness, one).some((weak) => isWeak(one.ecosystem, one.version, weak) === true))
    const { ecosystem, name } = hit[0] ?? near[0]!
    return [{
      id: weakness.id, system: ecosystem, name, severity: weakness.severity, isMalicious: weakness.isMalicious, summary: weakness.summary, knownSince: new Date(Math.min(...weakness.ranges.map((one) => newAt.get(one.id)!.getTime()))).toISOString(),
      repositories: new Set(hit.map(({ repositoryId }) => repositoryId)).size, toldAt: told.get(weakness.id)?.toISOString() ?? null,
    }]
  }).sort((a, b) => Number(b.repositories > 0) - Number(a.repositories > 0) || RANK(a.severity) - RANK(b.severity) || b.repositories - a.repositories || (a.id < b.id ? -1 : 1)).slice(0, L.news)
}

export async function overview(tx: OrgTx, open: OpenRepositories, { now, isOn, isManager, mayMark, mayRepair }: { now: Date; isOn: boolean; isManager: boolean; mayMark: boolean; mayRepair: boolean }): Promise<PackageOverview> {
  const all = await tx.named('security.packages_overview')<{ id: string; fullName: string; isRead: boolean; problem: PackagePlace['problem']; entries: number; unread: PackagePlace['unread']; isOpen: boolean }>`
    select r.id, r.full_name as "fullName", coalesce(p.commit_sha is not null, false) as "isRead", p.problem, coalesce(f.entries, 0)::int as entries, coalesce(f.unread, '[]') as unread, ${inOpenRepository(tx, tx.fragment`r.id`, open)} as "isOpen"
    from repositories r left join security_package_places p on p.org_id = r.org_id and p.repository_id = r.id and p.kind = 'main'
      left join lateral (
        select sum(f.packages) as entries, jsonb_agg(jsonb_build_object('path', f.path, 'problem', f.problem) order by f.path) filter (where f.problem is not null) as unread
        from security_package_places a join security_package_files f on f.org_id = a.org_id and f.place_id = a.id where a.org_id = r.org_id and a.repository_id = r.id) f on true
    where ${connected(tx)} order by lower(r.full_name), r.id`
  const mine = all.filter(({ isOpen }) => isOpen)
  const away = mine.filter(({ problem }) => problem !== null && problem !== 'empty')
  const files = mine.flatMap(({ id, fullName, unread }) => unread.map((one) => ({ repository: { id, fullName }, ...one })))
  const [reads] = await tx.named('security.packages_reads')<{ readAt: Date | null; isWhole: boolean; problem: PackageOverview['weaknesses']['problem'] }>`
    select min(a.read_at) as "readAt", bool_and(a.read_at is not null) as "isWhole", min(a.problem) as problem from advisory_reads a where exists (select 1 from security_package_files f where f.org_id = ${tx.orgId} and f.ecosystem = a.ecosystem)`
  return {
    repositories: mine.length, read: mine.filter(({ isRead }) => isRead).length, waiting: mine.filter(({ isRead, problem }) => !isRead && problem === null).length, entries: mine.reduce((n, { entries }) => n + entries, 0),
    unread: {
      files: files.length, repositories: away.length,
      named: [...away.map(({ id, fullName, problem }) => ({ repository: { id, fullName }, path: null, problem: problem! })), ...files].slice(0, L.named),
    },
    weaknesses: { isOn, readAt: reads?.isWhole ? (reads.readAt?.toISOString() ?? null) : null, problem: reads?.problem ?? null }, news: await newsOf(tx, open, now, isManager), problem: open.problem, hasOthers: isManager && mine.length < all.length, mayMark, mayRepair,
  }
}

/** The repositories by name, each with its default branch and the versions that people marked. */
export async function repositories(tx: OrgTx, open: OpenRepositories, now: Date, { q = '', cursor, limit, unread, id }: { q?: string | undefined; cursor?: string | undefined; limit: number; unread?: 'true' | undefined; id?: string }): Promise<PackageRepositories> {
  const after = cursor ? Buffer.from(cursor, 'base64url').toString('utf8') : null
  const wanted = tx.fragment`${connected(tx)} and ${inOpenRepository(tx, tx.fragment`r.id`, open)} and ${holdsWords(tx, tx.fragment`r.full_name`, q)} and ${id === undefined ? tx.fragment`true` : tx.fragment`r.id = ${id}`}
    and ${unread ? tx.fragment`exists (select 1 from security_package_places p where p.org_id = r.org_id and p.repository_id = r.id and (p.problem in ('no_access', 'not_found', 'host_away') or exists (select 1 from security_package_files f where f.org_id = p.org_id and f.place_id = p.id and f.problem is not null)))` : tx.fragment`true`}`
  const [total] = await tx.named('security.packages_repositories_total')<{ n: number }>`select count(*)::int as n from repositories r where ${wanted}`
  const rows = await tx.named('security.packages_repositories_page')<{ id: string; fullName: string; at: string }>`
    select r.id, r.full_name as "fullName", lower(r.full_name) || ' ' || r.id as at from repositories r where ${wanted} and ${after === null ? tx.fragment`true` : tx.fragment`lower(r.full_name) || ' ' || r.id > ${after}`} order by lower(r.full_name) || ' ' || r.id limit ${limit + 1}`
  const page = rows.slice(0, limit)
  const places = await placesOf(tx, tx.fragment`p.repository_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(page.map((row) => row.id))}::text::jsonb)))`, now)
  return {
    items: page.map((row) => ({ repository: { id: row.id, fullName: row.fullName }, places: places.filter((place) => place.repositoryId === row.id).map(placeJson) })),
    nextCursor: rows.length > page.length ? Buffer.from(page.at(-1)!.at, 'utf8').toString('base64url') : null, total: total!.n,
  }
}

export async function repositoryShown(tx: OrgTx, open: OpenRepositories, now: Date, id: string): Promise<PackageRepository> {
  const { items: [one] } = await repositories(tx, open, now, { limit: 1, id })
  if (!one) throw new ApiError('not_found')
  return one
}

/** The repository of a place, for whoever may open it. */
export async function placeFor(tx: OrgTx, open: OpenRepositories, placeId: string): Promise<{ id: string; repositoryId: string; kind: 'main' | 'marked'; type: PackagePlace['type']; name: string }> {
  const [row] = await tx.named('security.packages_place_of')<{ id: string; repositoryId: string; kind: 'main' | 'marked'; type: PackagePlace['type']; name: string }>`
    select p.id, p.repository_id as "repositoryId", p.kind, p.ref_type as type, p.ref_name as name from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
    where p.org_id = ${tx.orgId} and p.id = ${placeId} and ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)}`
  if (!row) throw new ApiError('not_found')
  return row
}

/** A version of a repository that is read as well from now on: what was delivered to a customer, and is not what is on the default branch today. */
export async function markVersion(env: PackagesEnv, tx: OrgTx, actor: FindingActor, { repositoryId, type, name }: MarkPackageVersionBody): Promise<void> {
  const now = new Date(env.now())
  await tx.named('security.packages_mark_hold')`select pg_advisory_xact_lock(hashtextextended(${`security_package_places:${tx.orgId}:${repositoryId}`}, 0))`
  const [repository] = await tx.named('security.packages_mark_repository')<{ defaultBranch: string }>`select r.default_branch as "defaultBranch" from repositories r where ${connected(tx)} and r.id = ${repositoryId}`
  if (!repository) throw new ApiError('not_found')
  if (type === 'branch' && name === repository.defaultBranch) {
    // It is read anyway
    await mainPlaceOf(tx, repositoryId, now)
    return
  }
  const own = await tx.named('security.packages_marked')<{ type: string; name: string }>`select ref_type as type, ref_name as name from security_package_places where org_id = ${tx.orgId} and repository_id = ${repositoryId} and kind = 'marked'`
  if (own.some((one) => one.type === type && one.name === name)) return
  if (own.length >= env.limits.marked) throw new ApiError('limit_reached', `At most ${env.limits.marked} versions of a repository are marked.`, { details: { limit: 'marked_versions', max: env.limits.marked } })
  const id = Bun.randomUUIDv7()
  await tx.named('security.packages_mark')`
    insert into security_package_places (org_id, id, repository_id, kind, ref_type, ref_name, next_read_at, marked_by, created_at) values (${tx.orgId}, ${id}, ${repositoryId}, 'marked', ${type}, ${name}, ${new Date(now.getTime() + 10 * 60_000)}, ${actor.userId}, ${now})`
  await askForPlace(env, tx, id, true)
  await env.findings.audit.record({ action: 'security.version_marked', orgId: tx.orgId, target: { type: 'repository', id: repositoryId }, outcome: 'success', details: { placeId: id, type }, ...byWhom(actor) }, tx)
}

export async function unmarkVersion(env: PackagesEnv, tx: OrgTx, actor: FindingActor, placeId: string): Promise<void> {
  const [row] = await tx.named('security.packages_unmark')<{ repositoryId: string; type: PackagePlace['type'] }>`
    delete from security_package_places where org_id = ${tx.orgId} and id = ${placeId} and kind = 'marked' returning repository_id as "repositoryId", ref_type as type`
  if (row) await env.findings.audit.record({ action: 'security.version_unmarked', orgId: tx.orgId, target: { type: 'repository', id: row.repositoryId }, outcome: 'success', details: { placeId, type: row.type }, ...byWhom(actor) }, tx)
}

/** Somebody does not want to wait for the next push or the next day. */
export async function readNow(env: PackagesEnv, tx: OrgTx, placeId: string): Promise<void> {
  await tx.named('security.packages_read_now')`update security_package_places set next_read_at = ${new Date(env.now() + 10 * 60_000)} where org_id = ${tx.orgId} and id = ${placeId}`
  await askForPlace(env, tx, placeId, true)
}
