/** What an organisation set for Docker in its workspaces, and what those said of it (MCH-5; migration 0687_containers.sql says what the rows mean). */
import type { OrgTx } from '@nexgile/db'
import { ORG_CONTAINERS_LIMITS, USAGE_CONTAINERS_MAX, type ContainersPlaces, type OrgContainers, type SetOrgContainersBody, type UsageContainers } from '@nexgile/platform-client'
import type { RunnerContainers, RunnerEventData } from '@nexgile/platform-client/internal'

const DAY = 86_400_000
/** What a workspace said of its machine counts for this long: it may have got another machine, or never comes back. */
const TOLD_COUNTS_MS = 30 * DAY
/** An event that waited longer than this in a workspace, or that is from the future, counts to the day on which it arrived. */
const LATE_MS = 7 * DAY

export type Settings = Omit<OrgContainers, 'places'>

const USUAL: Settings = { isOn: true, memoryMb: ORG_CONTAINERS_LIMITS.memoryMb.usual, diskGb: ORG_CONTAINERS_LIMITS.diskGb.usual, version: 0 }

export async function settingsOf(tx: OrgTx): Promise<Settings> {
  const [row] = await tx.named('containers.org')<Settings>`select is_on as "isOn", memory_mb as "memoryMb", disk_gb as "diskGb", version from org_containers where org_id = ${tx.orgId}`
  return row ?? USUAL
}

export async function offerOf(tx: OrgTx): Promise<RunnerContainers> {
  const { isOn, memoryMb, diskGb } = await settingsOf(tx)
  return { isOn, memoryMb, diskGb }
}

/** False when somebody changed them since `body.version`. */
export async function saveSettings(tx: OrgTx, { isOn, memoryMb, diskGb, version }: SetOrgContainersBody, by: string, at: Date): Promise<boolean> {
  const rows = await tx.named('containers.org_set')`
    insert into org_containers as o (org_id, is_on, memory_mb, disk_gb, version, updated_by, updated_at) values (${tx.orgId}, ${isOn}, ${memoryMb}, ${diskGb}, 1, ${by}, ${at})
    on conflict (org_id) do update set is_on = excluded.is_on, memory_mb = excluded.memory_mb, disk_gb = excluded.disk_gb, version = o.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where o.version = ${version} returning 1`
  return rows.length > 0
}

export async function placesOf(tx: OrgTx, now: Date): Promise<ContainersPlaces> {
  const [row] = await tx.named('containers.places')<ContainersPlaces>`
    select count(*) filter (where c.can)::int as works, count(*) filter (where not c.can)::int as cannot, (array_agg(c.reason order by c.told_at desc) filter (where not c.can))[1] as reason
    from workspace_containers c join workspaces w on w.id = c.workspace_id
    where c.org_id = ${tx.orgId} and c.told_at > ${new Date(now.getTime() - TOLD_COUNTS_MS)} and w.state <> 'deleted'`
  return row!
}

/** One `containers.used` of a workspace; the caller has made sure that it is a new one. */
export async function addUse(tx: OrgTx, workspaceId: string, used: RunnerEventData<'containers.used'>, at: Date, now: Date): Promise<void> {
  const age = now.getTime() - at.getTime()
  const when = age > LATE_MS || age < 0 ? now : at
  await tx.named('containers.told')`
    insert into workspace_containers as c (workspace_id, org_id, can, reason, told_at) values (${workspaceId}, ${tx.orgId}, ${used.can}, ${used.can ? null : (used.reason ?? 'The machine cannot have Docker.')}, ${when})
    on conflict (workspace_id) do update set can = excluded.can, reason = excluded.reason, told_at = excluded.told_at where c.told_at <= excluded.told_at`
  if (used.seconds + used.diskBytes + used.packages === 0) return
  await tx.named('containers.used')`
    insert into workspace_container_days as d (org_id, workspace_id, day, seconds, memory_bytes, disk_bytes, packages, packages_bytes)
    values (${tx.orgId}, ${workspaceId}, ${when.toISOString().slice(0, 10)}::date, ${used.seconds}, ${used.memoryBytes}, ${used.diskBytes}, ${used.packages}, ${used.packagesBytes})
    on conflict (org_id, workspace_id, day) do update set seconds = d.seconds + excluded.seconds, memory_bytes = greatest(d.memory_bytes, excluded.memory_bytes), disk_bytes = greatest(d.disk_bytes, excluded.disk_bytes),
      packages = greatest(d.packages, excluded.packages), packages_bytes = greatest(d.packages_bytes, excluded.packages_bytes)`
}

/** Of the days from `from` until before `to` (YYYY-MM-DD). */
export async function useOf(tx: OrgTx, from: string, to: string): Promise<Omit<UsageContainers, 'period'>> {
  const rows = await tx.named('containers.usage')<UsageContainers['items'][number] & { workspaces: number; allSeconds: number }>`
    select d.workspace_id as "workspaceId", left(w.name, 200) as "workspaceName", w.state = 'deleted' as "isGone", sum(d.seconds)::float8 as seconds, max(d.memory_bytes)::float8 as "memoryBytes",
      max(d.disk_bytes)::float8 as "diskBytes", max(d.packages) as packages, max(d.packages_bytes)::float8 as "packagesBytes", (count(*) over ())::int as workspaces, (sum(sum(d.seconds)) over ())::float8 as "allSeconds"
    from workspace_container_days d join workspaces w on w.id = d.workspace_id
    where d.org_id = ${tx.orgId} and d.day >= ${from}::date and d.day < ${to}::date
    group by d.workspace_id, w.name, w.state order by sum(d.seconds) desc, max(d.disk_bytes) desc, d.workspace_id limit ${USAGE_CONTAINERS_MAX}`
  const [first] = rows
  return {
    items: rows.map(({ workspaces: _workspaces, allSeconds: _allSeconds, ...item }) => item),
    more: (first?.workspaces ?? 0) - rows.length,
    total: { workspaces: first?.workspaces ?? 0, seconds: first?.allSeconds ?? 0 },
  }
}
