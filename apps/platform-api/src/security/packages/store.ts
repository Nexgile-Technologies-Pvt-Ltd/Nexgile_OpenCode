/** The rows of the packages of repositories (SCN-4): the places that are read, their files and what stands in them. */
import type { OrgTx } from '@nexgile/db'
import { type LockProblem, type PackageEcosystem } from '@nexgile/shared/lock-packages'
import { packageKey } from '@nexgile/shared/package-versions'
import type { ScannedRepository } from '../findings/code.ts'
import type { Listed } from './listing.ts'

export type RefType = 'branch' | 'tag' | 'commit'
export type PlaceProblem = 'no_access' | 'not_found' | 'host_away' | 'empty'

export interface PlaceRow {
  id: string
  kind: 'main' | 'marked'
  refType: RefType
  /** For the default branch: how it is called now. Empty when the host never said it. */
  refName: string
  repository: ScannedRepository
  commitSha: string | null
  firstReadAt: Date | null
  listing: Listed[] | null
  isCut: boolean
  reader: number
}
export interface KnownFile {
  id: string
  path: string
  signature: string
  owners: string[]
}

/** The place, for whoever reads it now; until when somebody else does; null when it is not there or its repository is gone. */
export async function holdPlace(tx: OrgTx, placeId: string, now: Date, until: Date): Promise<{ place: PlaceRow; files: KnownFile[] } | { heldUntil: Date } | null> {
  const [row] = await tx.named('security.packages_hold')<Omit<PlaceRow, 'repository'> & { repositoryId: string; provider: string; installationId: string; fullName: string; readingUntil: Date | null }>`
    select p.id, p.kind, p.ref_type as "refType", case p.kind when 'main' then coalesce(r.default_branch, '') else p.ref_name end as "refName", p.commit_sha as "commitSha", p.first_read_at as "firstReadAt", p.listing, p.is_cut as "isCut", p.reader,
      p.reading_until as "readingUntil", r.id as "repositoryId", r.provider, r.installation_id as "installationId", r.full_name as "fullName"
    from security_package_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
    where p.org_id = ${tx.orgId} and p.id = ${placeId} for update of p`
  if (!row) return null
  const { repositoryId, provider, installationId, fullName, readingUntil, ...place } = row
  if (readingUntil !== null && readingUntil > now) return { heldUntil: readingUntil }
  await tx.named('security.packages_held')`update security_package_places set reading_until = ${until}, asked_at = null where org_id = ${tx.orgId} and id = ${placeId}`
  const files = await tx.named('security.packages_files')<KnownFile>`select id, path, signature, to_jsonb(owners) as owners from security_package_files where org_id = ${tx.orgId} and place_id = ${placeId}`
  return { place: { ...place, repository: { id: repositoryId, provider, installationId, fullName } }, files }
}

export const releasePlace = (tx: OrgTx, placeId: string): Promise<unknown> => tx.named('security.packages_release')`update security_package_places set reading_until = null where org_id = ${tx.orgId} and id = ${placeId}`

export interface PlaceChange {
  commitSha?: string
  readAt?: Date
  firstReadAt?: Date
  nextReadAt: Date
  problem?: PlaceProblem | null
  problemAt?: Date | null
  isCut?: boolean
  listing?: readonly Listed[]
  reader?: number
  advisoriesAt?: null
}

export async function writePlace(tx: OrgTx, placeId: string, c: PlaceChange): Promise<void> {
  const isSaid = c.problem !== undefined
  await tx.named('security.packages_place')`
    update security_package_places p set
      commit_sha = coalesce(${c.commitSha ?? null}, commit_sha), read_at = coalesce(${c.readAt ?? null}, read_at), first_read_at = coalesce(first_read_at, ${c.firstReadAt ?? null}), next_read_at = ${c.nextReadAt},
      problem = case when ${isSaid} then ${c.problem ?? null} else problem end,
      problem_at = case when not ${isSaid} then problem_at when problem is not distinct from ${c.problem ?? null}::text then problem_at else ${c.problemAt ?? null}::timestamptz end,
      is_cut = coalesce(${c.isCut ?? null}, is_cut), listing = coalesce(${c.listing === undefined ? null : JSON.stringify(c.listing)}::text::jsonb, listing), reader = coalesce(${c.reader ?? null}::integer, reader),
      advisories_at = case when ${c.advisoriesAt === null} then null else advisories_at end,
      ref_name = case when kind = 'main' then coalesce((select r.default_branch from repositories r where r.org_id = p.org_id and r.id = p.repository_id), ref_name) else ref_name end
    where org_id = ${tx.orgId} and id = ${placeId}`
}

export interface PackageRow {
  name: string
  /** Empty for one that is only asked for. */
  version: string
  asks: string | null
  isDirect: boolean | null
  isDev: boolean
  isGit: boolean
  gitCommit: string | null
  through: string[] | null
}
export interface NewFile {
  path: string
  ecosystem: PackageEcosystem
  signature: string
  owners: string[]
  problem: LockProblem | 'too_many' | null
  isWhole: boolean
  packages: PackageRow[]
  needs: number[][] | null
}

/** The order in which `needs` counts them: by name, then by version. Whoever reads the rows again finds the same one. */
export const inOrder = <T extends Pick<PackageRow, 'name' | 'version'>>(rows: readonly T[]): T[] =>
  rows.filter(({ version }) => version !== '').sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1))

/** Rows that one statement writes. */
const AT_ONCE = 5_000
const keyOf = (one: Pick<PackageRow, 'name' | 'version'>): string => `${one.name}\0${one.version}`
const textOf = ({ asks, isDirect, isDev, isGit, gitCommit, through }: PackageRow): string => JSON.stringify([asks, isDirect, isDev, isGit, gitCommit, through])

/**
 * Keeps what a file says now. What stood there before keeps the day on which it came, also when the file moved to another folder of the same place. A file
 * that cannot be read keeps nothing of its earlier packages: nobody knows whether they are still there.
 */
export async function writeFile(tx: OrgTx, placeId: string, file: NewFile, { now, since, isLeast }: { now: Date; since: Date; isLeast: boolean }): Promise<void> {
  const [row] = await tx.named('security.packages_file')<{ id: string }>`
    insert into security_package_files (org_id, id, place_id, path, ecosystem, signature, problem, is_whole, packages, owners, needs, read_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${placeId}, ${file.path}, ${file.ecosystem}, ${file.signature}, ${file.problem}, ${file.isWhole}, ${file.packages.length}, array(select jsonb_array_elements_text(${JSON.stringify(file.owners)}::text::jsonb)),
      ${file.needs === null ? null : JSON.stringify(file.needs)}::text::jsonb, ${now})
    on conflict (org_id, place_id, path) do update set ecosystem = excluded.ecosystem, signature = excluded.signature, problem = excluded.problem, is_whole = excluded.is_whole, packages = excluded.packages, owners = excluded.owners,
      needs = excluded.needs, read_at = excluded.read_at returning id`
  const fileId = row!.id
  const known = await tx.named('security.packages_known')<PackageRow>`
    select name, version, asks, is_direct as "isDirect", is_dev as "isDev", is_git as "isGit", git_commit as "gitCommit", to_jsonb(through) as through from security_packages where org_id = ${tx.orgId} and file_id = ${fileId}`
  const were = new Map(known.map((one) => [keyOf(one), one]))
  const are = new Set(file.packages.map(keyOf))
  const gone = known.filter((one) => !are.has(keyOf(one)))
  const changed = file.packages.filter((one) => {
    const was = were.get(keyOf(one))
    return !was || textOf(was) !== textOf(one)
  })
  const rows = changed.map((one) => ({
    name_key: packageKey(file.ecosystem, one.name), name: one.name, version: one.version, asks: one.asks, is_direct: one.isDirect, is_dev: one.isDev, is_git: one.isGit, git_commit: one.gitCommit, through: one.through,
  }))
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await tx.named('security.packages_write')`
      insert into security_packages (org_id, file_id, ecosystem, name_key, name, version, asks, is_direct, is_dev, is_git, git_commit, through, since_at, is_since_least)
      select ${tx.orgId}::uuid, ${fileId}::uuid, ${file.ecosystem}, n.name_key, n.name, n.version, n.asks, n.is_direct, n.is_dev, n.is_git, n.git_commit, case when n.through is not null then array(select jsonb_array_elements_text(n.through)) end,
        coalesce(b.since_at, ${since}), coalesce(b.is_since_least, ${isLeast})
      from jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + AT_ONCE))}::text::jsonb) as n(name_key text, name text, version text, asks text, is_direct boolean, is_dev boolean, is_git boolean, git_commit text, through jsonb)
        left join lateral (
          select k.since_at, k.is_since_least from security_packages k join security_package_files f on f.org_id = k.org_id and f.id = k.file_id
          where k.org_id = ${tx.orgId} and k.name_key = n.name_key and k.ecosystem = ${file.ecosystem} and k.name = n.name and k.version = n.version and f.place_id = ${placeId} order by k.since_at limit 1) b on true
      on conflict (org_id, file_id, name_key, name, version) do update set asks = excluded.asks, is_direct = excluded.is_direct, is_dev = excluded.is_dev, is_git = excluded.is_git, git_commit = excluded.git_commit, through = excluded.through`
  }
  for (let i = 0; i < gone.length; i += AT_ONCE) {
    const keys = gone.slice(i, i + AT_ONCE).map((one) => ({ name_key: packageKey(file.ecosystem, one.name), name: one.name, version: one.version }))
    await tx.named('security.packages_gone')`
      delete from security_packages k using jsonb_to_recordset(${JSON.stringify(keys)}::text::jsonb) as n(name_key text, name text, version text)
      where k.org_id = ${tx.orgId} and k.file_id = ${fileId} and k.name_key = n.name_key and k.name = n.name and k.version = n.version`
  }
}

/** The files of a place that are not there any more, with their packages. */
export const dropFiles = (tx: OrgTx, placeId: string, paths: readonly string[]): Promise<unknown> =>
  tx.named('security.packages_drop')`delete from security_package_files where org_id = ${tx.orgId} and place_id = ${placeId} and not (path = any(array(select jsonb_array_elements_text(${JSON.stringify(paths)}::text::jsonb))))`

/** Somebody else looks after these files now, as the repository says. */
export async function writeOwners(tx: OrgTx, placeId: string, changes: ReadonlyArray<{ id: string; owners: string[] }>): Promise<void> {
  if (changes.length === 0) return
  await tx.named('security.packages_owners')`
    update security_package_files f set owners = array(select jsonb_array_elements_text(n.owners)) from jsonb_to_recordset(${JSON.stringify(changes)}::text::jsonb) as n(id uuid, owners jsonb)
    where f.org_id = ${tx.orgId} and f.place_id = ${placeId} and f.id = n.id`
}
