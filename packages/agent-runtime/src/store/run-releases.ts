/** Which releases of other packages a run uses (FLW-5). Chosen once, when the run above all others begins. */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface OtherUse {
  package: string
  /** As the package that calls writes it: `^3.2`. */
  range: string
  /** Null: there was none when the run began, and `problem` says why. */
  release: { id: string; digest: string; version: string } | null
  problem: string | null
}

/** A release of a package that others may take now. */
export interface ReleaseToUse {
  package: string
  id: string
  digest: string
  version: string
  /** New runs of the package itself take it. */
  isActive: boolean
}

/** Of each package that has an active release: this one first, then those that were active before, the last one first. One that is retired or whose key nobody trusts is none. */
export async function listReleasesToUse(tx: AreaTx, packages: readonly string[]): Promise<ReleaseToUse[]> {
  return all(await sqlOf(tx)<ReleaseToUse>`
    select r.package, r.id, r.digest, r.version, a.release_id = r.id as "isActive" from active_releases a
      join releases r on r.area_id = a.area_id and r.package = a.package and r.state = 'installed' and not r.is_draft and (r.id = a.release_id or r.last_active_at is not null)
    where a.area_id = ${tx.area} and a.package in (select jsonb_array_elements_text(${JSON.stringify(packages)}::text::jsonb))
    order by r.package, a.release_id = r.id desc, r.last_active_at desc, r.installed_at desc, r.id`)
}

/** Writes them down. What is there already stays: the same run begins once more after a stop of the program. */
export async function addRunReleases(tx: AreaTx, runId: string, uses: readonly OtherUse[]): Promise<void> {
  if (uses.length === 0) return
  const lines = uses.map(({ package: name, range, release, problem }) => ({ package: name, range, release: release?.id ?? null, problem }))
  await sqlOf(tx)`
    insert into run_releases (area_id, run_id, package, range, release_id, problem)
    select ${tx.area}, ${runId}, u.package, u.range, u.release, u.problem from jsonb_to_recordset(${JSON.stringify(lines)}::text::jsonb) as u (package text, range text, release text, problem text)
    on conflict do nothing`
}

/** What the run above all others has chosen for this one and all beside it. */
export async function listRunReleases(tx: AreaTx, runId: string): Promise<OtherUse[]> {
  const rows = await sqlOf(tx)<{ package: string; range: string; problem: string | null; id: string | null; digest: string | null; version: string | null }>`
    select u.package, u.range, u.problem, r.id, r.digest, r.version from run_releases u left join releases r on r.area_id = u.area_id and r.id = u.release_id
    where u.area_id = ${tx.area} and u.run_id = ${runId} order by u.package, u.range`
  return all(rows).map(({ package: name, range, problem, id, digest, version }) => ({ package: name, range, problem, release: id === null ? null : { id, digest: digest!, version: version! } }))
}

/** The packages whose open runs have chosen this release. */
export async function listPackagesUsing(tx: AreaTx, releaseId: string): Promise<Array<{ package: string; openRuns: number }>> {
  return all(await sqlOf(tx)<{ package: string; openRuns: number }>`
    select x.package, count(*)::int as "openRuns" from run_releases u
      join runs x on x.area_id = u.area_id and x.id = u.run_id and x.ended_at is null
    where u.area_id = ${tx.area} and u.release_id = ${releaseId} group by x.package order by x.package`)
}

/** What the active release of a package uses of another one. */
export interface PackageUse {
  /** The one that uses. */
  package: string
  used: string
  range: string
  /** Null: the area has none that fits. */
  releaseId: string | null
}

/** In place of all that stood there. Call it after `lockReleases`, in the transaction that has changed a release. */
export async function writePackageUses(tx: AreaTx, uses: readonly PackageUse[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from package_uses where area_id = ${tx.area}`
  if (uses.length === 0) return
  await sql`
    insert into package_uses (area_id, package, used, range, release_id)
    select ${tx.area}, u.package, u.used, u.range, u."releaseId" from jsonb_to_recordset(${JSON.stringify(uses)}::text::jsonb) as u (package text, used text, range text, "releaseId" text)`
}

/** Everything that is used, or only what one package uses (`by`), or only who uses one release (`of`). */
export async function listPackageUses(tx: AreaTx, { by = null, of = null }: { by?: string | null; of?: string | null } = {}): Promise<Array<PackageUse & { version: string | null }>> {
  return all(await sqlOf(tx)<PackageUse & { version: string | null }>`
    select u.package, u.used, u.range, u.release_id as "releaseId", r.version from package_uses u left join releases r on r.area_id = u.area_id and r.id = u.release_id
    where u.area_id = ${tx.area} and (${by}::text is null or u.package = ${by}) and (${of}::text is null or u.release_id::text = ${of}) order by u.package, u.used, u.range`)
}

/** What a run has to do with other packages. */
export interface OthersOfRun {
  /** What the run above all others has chosen. A run that uses no other package has the list too: it is that of whoever called it. */
  uses: OtherUse[]
  /** The package whose run has started this one. `agent`: the agent there that asked. Null: no run of another package. */
  calledBy: { package: string; release: { digest: string; version: string }; agent: string | null } | null
}

/** Nothing for a run that is not there. */
export async function getOthersOfRun(tx: AreaTx, runId: string): Promise<OthersOfRun> {
  const row = one(await sqlOf(tx)<{ first: string; package: string | null; digest: string; version: string; agent: string | null }>`
    select above.ids[cardinality(above.ids)] as first, by.package, l.digest, l.version, r.asked_by ->> 0 as agent
      from runs r cross join lateral runs_above(r.area_id, r.id) above
      left join runs by on by.area_id = r.area_id and by.id = r.parent_run_id and by.package <> r.package left join releases l on l.area_id = by.area_id and l.id = by.release_id
      where r.area_id = ${tx.area} and r.id = ${runId}`)
  if (!row) return { uses: [], calledBy: null }
  const { first, package: name, digest, version, agent } = row
  return { uses: await listRunReleases(tx, first), calledBy: name === null ? null : { package: name, release: { digest, version }, agent } }
}
