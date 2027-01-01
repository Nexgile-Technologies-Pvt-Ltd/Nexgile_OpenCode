/** Installed releases, and which one new runs take in an area (RTM-6). */
import type { Json } from '../contracts/json.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'

export type ReleaseState = 'installed' | 'retired' | 'revoked'

export interface NewRelease {
  id: string
  package: string
  version: string
  /** SHA-256 of the package's files, as signed. */
  digest: string
  /** Such as `nexgile.agents/v1`. */
  format: string
  /** The name of the trusted key that signed it. */
  signer: string
  signedAt: Date
  /** What was signed. */
  statement: Json
  /** The archive's bytes in the object store. */
  archive: { digest: string; size: number }
  needsConnections: readonly string[]
  /** The SHA-256 of each public key that signed it and that is trusted here. */
  keyIds: readonly string[]
  installedBy: string
  installedAt: Date
  /** For so many days after the end of a case the package wants its files to be kept (`keep_files`). Left out: it says nothing. */
  keepFilesDays?: number | null
  /** The files of a draft that somebody tries (`../tries`): nobody signed them, and no start takes them. */
  isDraft?: boolean
  /** What a schedule calls by itself (`../schedules/call-release.ts`): the program has made it, its files stand in the statement, and it is a draft for every list. */
  isCall?: boolean
}

export interface ReleaseRow extends Omit<NewRelease, 'keepFilesDays'> {
  isDraft: boolean
  isCall: boolean
  state: ReleaseState
  stateReason: string | null
}

interface RawRelease {
  id: string
  package: string
  version: string
  digest: string
  format: string
  signer: string
  signed_at: Date
  statement: string
  archive_digest: string
  archive_size: string
  needs_connections: string
  key_ids: string
  state: ReleaseState
  state_reason: string | null
  installed_by: string
  installed_at: Date
  is_draft: boolean
  is_call: boolean
}

const toRelease = (row: RawRelease): ReleaseRow => ({
  id: row.id,
  package: row.package,
  version: row.version,
  digest: row.digest,
  format: row.format,
  signer: row.signer,
  signedAt: row.signed_at,
  statement: JSON.parse(row.statement) as Json,
  archive: { digest: row.archive_digest, size: Number(row.archive_size) },
  needsConnections: JSON.parse(row.needs_connections) as string[],
  keyIds: JSON.parse(row.key_ids) as string[],
  state: row.state,
  stateReason: row.state_reason,
  installedBy: row.installed_by,
  installedAt: row.installed_at,
  isDraft: row.is_draft,
  isCall: row.is_call,
})

/**
 * Whoever changes a release of this area at the same moment waits for the end of this transaction: what is read about releases after it stays true
 * until then. Call it first. A run that starts or goes on does not take it; it holds the row of its release.
 */
export async function lockReleases(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`releases:${tx.area}`}, 0))`
}

/** Installs a release. The version that is there already is answered instead: with another digest it is another package. */
export async function addRelease(tx: AreaTx, release: NewRelease): Promise<{ isAdded: true } | { isAdded: false; there: ReleaseRow }> {
  const rows = await sqlOf(tx)`
    insert into releases (area_id, id, package, version, digest, format, signer, signed_at, statement, archive_digest, archive_size, needs_connections, key_ids, installed_by, installed_at, is_draft, is_call, keep_files_days)
    values (${tx.area}, ${release.id}, ${release.package}, ${release.version}, ${release.digest}, ${release.format}, ${release.signer}, ${release.signedAt}, ${JSON.stringify(release.statement)}::text::jsonb,
      ${release.archive.digest}, ${release.archive.size}, array(select jsonb_array_elements_text(${JSON.stringify(release.needsConnections)}::text::jsonb)), array(select jsonb_array_elements_text(${JSON.stringify(release.keyIds)}::text::jsonb)), ${release.installedBy}, ${release.installedAt}, ${release.isDraft ?? false}, ${release.isCall ?? false}, ${release.keepFilesDays ?? null})
    on conflict (area_id, package, version) do nothing returning id`
  if (rows.length > 0) return { isAdded: true }
  return { isAdded: false, there: (await findRelease(tx, release.package, release.version))! }
}

export async function getRelease(tx: AreaTx, releaseId: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, to_jsonb(key_ids)::text as key_ids, state, state_reason, installed_by, installed_at, is_draft, is_call
      from releases where area_id = ${tx.area} and id = ${releaseId}`,
  )
  return row && toRelease(row)
}

export async function findRelease(tx: AreaTx, packageName: string, version: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, to_jsonb(key_ids)::text as key_ids, state, state_reason, installed_by, installed_at, is_draft, is_call
      from releases where area_id = ${tx.area} and package = ${packageName} and version = ${version}`,
  )
  return row && toRelease(row)
}

/** The release that a run names. A digest holds the version, so there is at most one. */
export async function findReleaseByDigest(tx: AreaTx, digest: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, to_jsonb(key_ids)::text as key_ids, state, state_reason, installed_by, installed_at, is_draft, is_call
      from releases where area_id = ${tx.area} and digest = ${digest}`,
  )
  return row && toRelease(row)
}

/** Which releases with these digests the area has. */
export async function findReleasesOf(tx: AreaTx, digests: readonly string[]): Promise<Array<{ id: string; digest: string; state: ReleaseState; isActive: boolean; signedAt: Date }>> {
  return all(await sqlOf(tx)<{ id: string; digest: string; state: ReleaseState; isActive: boolean; signedAt: Date }>`
    select r.id, r.digest, r.state, r.signed_at as "signedAt", a.release_id is not null as "isActive" from releases r left join active_releases a on a.area_id = r.area_id and a.release_id = r.id
    where r.area_id = ${tx.area} and r.digest in (select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb))`)
}

/**
 * The release that a new run of this package takes, and holds it until the transaction ends. `revoked`: one is active, but nobody trusts its key
 * any more. While another transaction activates a release, this waits for its end. Then PostgreSQL looks at the changed row again, and only at
 * that one: joined with its release, no row fits any more, as if nothing were active. So the release is read after it.
 */
export async function releaseForNewRun(tx: AreaTx, packageName: string): Promise<{ kind: 'ready' | 'revoked'; release: ReleaseRow } | { kind: 'none' }> {
  const active = one(await sqlOf(tx)<{ id: string }>`select release_id as id from active_releases where area_id = ${tx.area} and package = ${packageName} for share`)
  const release = active && (await holdRelease(tx, active.id))
  if (!release) return { kind: 'none' }
  return { kind: release.state === 'installed' ? 'ready' : 'revoked', release }
}

/** A release whose state stays as it is until the transaction ends: whoever changes it afterwards sees what was written here. */
export async function holdRelease(tx: AreaTx, releaseId: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, to_jsonb(key_ids)::text as key_ids, state, state_reason, installed_by, installed_at, is_draft, is_call
      from releases where area_id = ${tx.area} and id = ${releaseId} for share`,
  )
  return row && toRelease(row)
}

/** The keys of the release that was signed last, of each package that has an active one. */
export async function lastSigners(tx: AreaTx): Promise<Array<{ package: string; keyIds: string[] }>> {
  const rows = await sqlOf(tx)<{ package: string; keyIds: string }>`
    select distinct on (r.package) r.package, to_jsonb(r.key_ids)::text as "keyIds"
    from releases r join active_releases a on a.area_id = r.area_id and a.package = r.package
    where r.area_id = ${tx.area} and not r.is_draft order by r.package, r.signed_at desc, r.installed_at desc, r.id desc`
  return all(rows).map((row) => ({ ...row, keyIds: JSON.parse(row.keyIds) as string[] }))
}

/** How many releases an area keeps, the space of their archives, and the names of their packages. Drafts are none. */
export async function releaseSpace(tx: AreaTx): Promise<{ releases: number; bytes: number; packages: string[] }> {
  const [row] = await sqlOf(tx)<{ releases: number; bytes: string; packages: string }>`
    select count(*)::int as releases, coalesce(sum(archive_size), 0)::text as bytes, coalesce(jsonb_agg(distinct package), '[]')::text as packages from releases where area_id = ${tx.area} and not is_draft`
  return { releases: row!.releases, bytes: Number(row!.bytes), packages: (JSON.parse(row!.packages) as string[]).sort() }
}

/** The newest first, with the number of open runs on each. Drafts are in no list: whoever tries one knows its run. */
export async function listReleases(tx: AreaTx, filter: { package?: string; /** Only those that new runs take. */ isActive?: boolean; before?: { installedAt: Date; id: string }; limit?: number } = {}): Promise<Array<ReleaseRow & { openRuns: number }>> {
  const at = filter.before?.installedAt ?? null
  const rows = await sqlOf(tx)<RawRelease & { open_runs: number }>`
    select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, to_jsonb(key_ids)::text as key_ids, state, state_reason, installed_by, installed_at, is_draft, is_call,
      (select count(*)::int from runs r where r.area_id = releases.area_id and r.release_id = releases.id and r.ended_at is null) as open_runs
    from releases
    where area_id = ${tx.area} and not is_draft and (${filter.package ?? null}::text is null or package = ${filter.package ?? null})
      and (not ${filter.isActive ?? false}::boolean or exists (select 1 from active_releases a where a.area_id = releases.area_id and a.release_id = releases.id))
      and (${at}::timestamptz is null or (installed_at, id) < (${at}::timestamptz, ${filter.before?.id ?? ''}))
    order by installed_at desc, id desc limit ${pageSize(filter.limit)}`
  return rows.map((row) => ({ ...toRelease(row), openRuns: row.open_runs }))
}

/** The packages of which somebody has retired a release, and that have none for new runs now. Not those whose key nobody trusts any more: that is said by itself. */
export async function listRetiredPackages(tx: AreaTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ package: string }>`
    select distinct r.package from releases r where r.area_id = ${tx.area} and r.state = 'retired' and not r.is_draft
      and not exists (select 1 from active_releases a where a.area_id = r.area_id and a.package = r.package) order by r.package`
  return rows.map((row) => row.package)
}

export type ReleaseInUse = Pick<ReleaseRow, 'id' | 'package' | 'version' | 'digest' | 'needsConnections'> & { isActive: boolean }
/** The releases that runs use now: the active ones first, then those that active ones of other packages use, and those of runs that are still open. The drafts that somebody tries are left out, unless `drafts` asks for them. */
export async function listReleasesInUse(tx: AreaTx, { drafts = false }: { drafts?: boolean } = {}): Promise<ReleaseInUse[]> {
  const rows = await sqlOf(tx)<Omit<ReleaseInUse, 'needsConnections'> & { needs: string }>`
    select r.id, r.package, r.version, r.digest, to_jsonb(r.needs_connections)::text as needs, a.release_id is not null as "isActive" from releases r left join active_releases a on a.area_id = r.area_id and a.release_id = r.id
    where r.area_id = ${tx.area} and (${drafts} or not r.is_draft)
      and (a.release_id is not null or exists (select 1 from runs x where x.area_id = r.area_id and x.release_id = r.id and x.ended_at is null) or exists (select 1 from package_uses u where u.area_id = r.area_id and u.release_id = r.id))
    order by a.release_id is null, r.package, r.installed_at desc, r.id`
  return all(rows).map(({ needs, ...row }) => ({ ...row, needsConnections: JSON.parse(needs) as string[] }))
}

/** Of each package of the area the release that came last, of those that somebody can activate or has activated. */
export async function listNewestReleases(tx: AreaTx): Promise<Array<Pick<ReleaseRow, 'package' | 'digest'>>> {
  return all(await sqlOf(tx)<Pick<ReleaseRow, 'package' | 'digest'>>`
    select distinct on (package) package, digest from releases where area_id = ${tx.area} and not is_draft and state = 'installed' order by package, installed_at desc, id desc`)
}

/**
 * False: there is no such release, or this is its state already, or `from` is not. A person says from which state they lead it to another one:
 * at that very moment its key may be revoked, and what they do must not take that away.
 */
export async function setReleaseState(tx: AreaTx, releaseId: string, state: ReleaseState, reason: string | null, from: ReleaseState | null = null): Promise<boolean> {
  return (await sqlOf(tx)`
    update releases set state = ${state}, state_reason = ${reason}
    where area_id = ${tx.area} and id = ${releaseId} and state <> ${state} and (${from}::text is null or state = ${from}) returning id`).length > 0
}

/** The same files with another signature. Its state is another question. */
export async function signReleaseAgain(tx: AreaTx, releaseId: string, signed: Pick<NewRelease, 'signer' | 'signedAt' | 'statement' | 'archive' | 'keyIds'>): Promise<void> {
  await sqlOf(tx)`
    update releases set signer = ${signed.signer}, signed_at = ${signed.signedAt}, statement = ${JSON.stringify(signed.statement)}::text::jsonb, archive_digest = ${signed.archive.digest}, archive_size = ${signed.archive.size},
      key_ids = array(select jsonb_array_elements_text(${JSON.stringify(signed.keyIds)}::text::jsonb))
    where area_id = ${tx.area} and id = ${releaseId}`
}

/** Deletes a release that no run ever used, that is not active and that no active one of another package uses. False: it is needed, or not there. */
export async function deleteRelease(tx: AreaTx, releaseId: string): Promise<boolean> {
  const rows = await sqlOf(tx)`
    delete from releases where area_id = ${tx.area} and id = ${releaseId}
      and not exists (select 1 from runs where area_id = ${tx.area} and release_id = ${releaseId})
      and not exists (select 1 from run_releases where area_id = ${tx.area} and release_id = ${releaseId})
      and not exists (select 1 from package_uses where area_id = ${tx.area} and release_id = ${releaseId})
      and not exists (select 1 from active_releases where area_id = ${tx.area} and release_id = ${releaseId}) returning id`
  return rows.length > 0
}

export interface ActiveRelease {
  package: string
  releaseId: string
  activatedBy: string
  activatedAt: Date
  reason: string
}

export async function getActiveRelease(tx: AreaTx, packageName: string): Promise<ActiveRelease | null> {
  return one(
    await sqlOf(tx)<ActiveRelease>`
      select package, release_id as "releaseId", activated_by as "activatedBy", activated_at as "activatedAt", reason from active_releases where area_id = ${tx.area} and package = ${packageName}`,
  )
}

/** Whether a release of this package was ever active here, also one that is deleted by now. */
export async function wasPackageActive(tx: AreaTx, packageName: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from area_events where area_id = ${tx.area} and type = 'release.activated' and details ->> 'package' = ${packageName} limit 1`).length > 0
}

/** The digest of the release that new runs of this package take. */
export async function findActiveDigest(tx: AreaTx, packageName: string): Promise<string | null> {
  const [row] = await sqlOf(tx)<{ digest: string }>`
    select r.digest from active_releases a join releases r on r.area_id = a.area_id and r.id = a.release_id where a.area_id = ${tx.area} and a.package = ${packageName}`
  return row?.digest ?? null
}

/** Whether this release was active here at any time: the record of the area says so. */
export async function wasReleaseActive(tx: AreaTx, releaseId: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from area_events where area_id = ${tx.area} and type = 'release.activated' and details ->> 'releaseId' = ${releaseId} limit 1`).length > 0
}

/** Why this release was retired, or null when nobody has retired it since it was installed or activated: for one whose state says something else. */
export async function whyRetired(tx: AreaTx, releaseId: string): Promise<string | null> {
  const [last] = await sqlOf(tx)<{ type: string; reason: string | null }>`
    select type, details ->> 'reason' as reason from area_events
    where area_id = ${tx.area} and type in ('release.activated', 'release.retired') and details ->> 'releaseId' = ${releaseId} order by number desc limit 1`
  return last?.type === 'release.retired' ? (last.reason ?? '') : null
}

/** When this release was taken back the last time, or null. */
export async function releaseRevokedAt(tx: AreaTx, releaseId: string): Promise<Date | null> {
  const [row] = await sqlOf(tx)<{ at: Date | null }>`select max(at) as at from area_events where area_id = ${tx.area} and type = 'release.revoked' and details ->> 'releaseId' = ${releaseId}`
  return row!.at
}

export async function listActiveReleases(tx: AreaTx): Promise<ActiveRelease[]> {
  return all(await sqlOf(tx)<ActiveRelease>`
    select package, release_id as "releaseId", activated_by as "activatedBy", activated_at as "activatedAt", reason from active_releases where area_id = ${tx.area} order by package`)
}

/**
 * What an area has in which nothing is at work yet: how many packages are installed here, and whether somebody has the role that installs and activates one.
 * Null as soon as a release is active.
 */
export async function findFirstSteps(tx: AreaTx): Promise<{ installed: number; hasOperator: boolean } | null> {
  const [row] = await sqlOf(tx)<{ installed: number; hasOperator: boolean }>`
    select (select count(distinct package)::int from releases where area_id = ${tx.area} and state = 'installed' and not is_draft and not is_call) as installed,
      exists (select 1 from area_roles r join people p on p.id = r.person_id where r.area_id = ${tx.area} and r.role = 'operator' and p.deactivated_at is null) as "hasOperator"
    where not exists (select 1 from active_releases where area_id = ${tx.area})`
  return row ?? null
}

/** Of each package the newest release that waits for somebody to activate it: it is installed, and came after the active one. */
export async function listReleasesToActivate(tx: AreaTx): Promise<string[]> {
  const rows = await sqlOf(tx)<{ digest: string }>`
    select distinct on (r.package) r.digest from releases r
      left join active_releases a on a.area_id = r.area_id and a.package = r.package left join releases now on now.area_id = a.area_id and now.id = a.release_id
    where r.area_id = ${tx.area} and r.state = 'installed' and not r.is_draft and not r.is_call and (now.id is null or (r.installed_at, r.id) > (now.installed_at, now.id))
    order by r.package, r.installed_at desc, r.id desc`
  return rows.map(({ digest }) => digest)
}

/** Of each package with an active release: the release that this one replaced, if it is still installed. */
export async function listReleasesBefore(tx: AreaTx): Promise<Array<{ package: string } & Pick<ReleaseRow, 'id' | 'version' | 'state'>>> {
  return all(await sqlOf(tx)<{ package: string } & Pick<ReleaseRow, 'id' | 'version' | 'state'>>`
    select r.package, r.id, r.version, r.state from active_releases a
      join (
        select distinct on (details ->> 'releaseId') details ->> 'releaseId' as release_id, details #>> '{before,releaseId}' as before_id
        from area_events where area_id = ${tx.area} and type = 'release.activated' order by details ->> 'releaseId', number desc
      ) last on last.release_id = a.release_id
      join releases r on r.area_id = a.area_id and r.id = last.before_id
    where a.area_id = ${tx.area} order by r.package`)
}

/**
 * Makes an installed release the active one of its package, in place of `instead` (null: none was active). When another one is
 * active by now, nothing changes and the answer names it: of two operators at the same moment one wins, and the other sees which.
 */
export async function activateRelease(tx: AreaTx, input: { releaseId: string; instead: string | null; by: string; reason: string; at: Date }): Promise<{ isActive: true } | { isActive: false; activeReleaseId: string | null }> {
  const sql = sqlOf(tx)
  const release = one(await sql<{ package: string }>`select package from releases where area_id = ${tx.area} and id = ${input.releaseId} and state = 'installed' and not is_draft for share`)
  if (!release) return { isActive: false, activeReleaseId: null }
  const rows =
    input.instead === null
      ? await sql`
          insert into active_releases (area_id, package, release_id, activated_by, activated_at, reason) values (${tx.area}, ${release.package}, ${input.releaseId}, ${input.by}, ${input.at}, ${input.reason})
          on conflict (area_id, package) do nothing returning package`
      : await sql`
          update active_releases set release_id = ${input.releaseId}, activated_by = ${input.by}, activated_at = ${input.at}, reason = ${input.reason}
          where area_id = ${tx.area} and package = ${release.package} and release_id = ${input.instead} returning package`
  if (rows.length > 0) return { isActive: true }
  return { isActive: false, activeReleaseId: (await getActiveRelease(tx, release.package))?.releaseId ?? null }
}

/** From now on no release of this package is active, if it was this one. */
export async function deactivateRelease(tx: AreaTx, releaseId: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from active_releases where area_id = ${tx.area} and release_id = ${releaseId} returning package`).length > 0
}
