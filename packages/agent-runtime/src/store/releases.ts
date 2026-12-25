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
  installedBy: string
  installedAt: Date
}

export interface ReleaseRow extends NewRelease {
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
  state: ReleaseState
  state_reason: string | null
  installed_by: string
  installed_at: Date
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
  state: row.state,
  stateReason: row.state_reason,
  installedBy: row.installed_by,
  installedAt: row.installed_at,
})

/** Installs a release. The version that is there already is answered instead: with another digest it is another package. */
export async function addRelease(tx: AreaTx, release: NewRelease): Promise<{ isAdded: true } | { isAdded: false; there: ReleaseRow }> {
  const rows = await sqlOf(tx)`
    insert into releases (area_id, id, package, version, digest, format, signer, signed_at, statement, archive_digest, archive_size, needs_connections, installed_by, installed_at)
    values (${tx.area}, ${release.id}, ${release.package}, ${release.version}, ${release.digest}, ${release.format}, ${release.signer}, ${release.signedAt}, ${JSON.stringify(release.statement)}::text::jsonb,
      ${release.archive.digest}, ${release.archive.size}, array(select jsonb_array_elements_text(${JSON.stringify(release.needsConnections)}::text::jsonb)), ${release.installedBy}, ${release.installedAt})
    on conflict (area_id, package, version) do nothing returning id`
  if (rows.length > 0) return { isAdded: true }
  return { isAdded: false, there: (await findRelease(tx, release.package, release.version))! }
}

export async function getRelease(tx: AreaTx, releaseId: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, state, state_reason, installed_by, installed_at
      from releases where area_id = ${tx.area} and id = ${releaseId}`,
  )
  return row && toRelease(row)
}

export async function findRelease(tx: AreaTx, packageName: string, version: string): Promise<ReleaseRow | null> {
  const row = one(
    await sqlOf(tx)<RawRelease>`
      select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, state, state_reason, installed_by, installed_at
      from releases where area_id = ${tx.area} and package = ${packageName} and version = ${version}`,
  )
  return row && toRelease(row)
}

/** The newest first, with the number of open runs on each. */
export async function listReleases(tx: AreaTx, filter: { package?: string; before?: { installedAt: Date; id: string }; limit?: number } = {}): Promise<Array<ReleaseRow & { openRuns: number }>> {
  const at = filter.before?.installedAt ?? null
  const rows = await sqlOf(tx)<RawRelease & { open_runs: number }>`
    select id, package, version, digest, format, signer, signed_at, statement::text as statement, archive_digest, archive_size, to_jsonb(needs_connections)::text as needs_connections, state, state_reason, installed_by, installed_at,
      (select count(*)::int from runs r where r.area_id = releases.area_id and r.release_id = releases.id and r.ended_at is null) as open_runs
    from releases
    where area_id = ${tx.area} and (${filter.package ?? null}::text is null or package = ${filter.package ?? null})
      and (${at}::timestamptz is null or (installed_at, id) < (${at}::timestamptz, ${filter.before?.id ?? ''}))
    order by installed_at desc, id desc limit ${pageSize(filter.limit)}`
  return rows.map((row) => ({ ...toRelease(row), openRuns: row.open_runs }))
}

export async function setReleaseState(tx: AreaTx, releaseId: string, state: ReleaseState, reason: string): Promise<boolean> {
  return (await sqlOf(tx)`update releases set state = ${state}, state_reason = ${reason} where area_id = ${tx.area} and id = ${releaseId} returning id`).length > 0
}

/** Deletes a release that no run ever used and that is not active. False: it is needed, or not there. */
export async function deleteRelease(tx: AreaTx, releaseId: string): Promise<boolean> {
  const rows = await sqlOf(tx)`
    delete from releases where area_id = ${tx.area} and id = ${releaseId}
      and not exists (select 1 from runs where area_id = ${tx.area} and release_id = ${releaseId})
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

export async function listActiveReleases(tx: AreaTx): Promise<ActiveRelease[]> {
  return all(await sqlOf(tx)<ActiveRelease>`
    select package, release_id as "releaseId", activated_by as "activatedBy", activated_at as "activatedAt", reason from active_releases where area_id = ${tx.area} order by package`)
}

/**
 * Makes an installed release the active one of its package, in place of `instead` (null: none was active). When another one is
 * active by now, nothing changes and the answer names it: of two operators at the same moment one wins, and the other sees which.
 */
export async function activateRelease(tx: AreaTx, input: { releaseId: string; instead: string | null; by: string; reason: string; at: Date }): Promise<{ isActive: true } | { isActive: false; activeReleaseId: string | null }> {
  const sql = sqlOf(tx)
  const release = one(await sql<{ package: string }>`select package from releases where area_id = ${tx.area} and id = ${input.releaseId} and state = 'installed' for share`)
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
