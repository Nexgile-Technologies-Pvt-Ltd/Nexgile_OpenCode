/**
 * The rows of IMP-9 (migration vendor_upgrades): inventories with their components, what files said, risks, upgrades with their
 * notes, and what was found and said of each component.
 *
 * Whoever writes an inventory's or an upgrade's state holds the project's lock first (`lockProject`), or changes one row whose
 * state it names.
 */
import type { OrgTx } from '@nexgile/db'
import { PLATFORM_LIMITS as LIMITS, type Platform, type PlatformObjectsQuery, type PlatformReadNote, type PlatformRisk, type PlatformWay, type UpgradeVerdict } from '@nexgile/platform-client'
import { API_VERSIONS_LEAVING_BELOW, waysOf, wayOf, type FileFacts, type NamedVerdict, type PlatformObject, type ReadRepository } from '@nexgile/shared/platform-inventory'
import type { z } from 'zod'
import { likePattern } from '../../automations/test-runs.ts'
import { ofProject } from '../../knowledge/shared/rule.ts'
import { unbreakTags } from '../../text-search/breaks.ts'
import { readKey, type TextRead } from '../repo-sync/files-once.ts'
import { uuidArray } from '../work-items/rules.ts'

type Json = Record<string, unknown>
const cut = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ''))

export const lockProject = (tx: OrgTx, projectId: string) => tx.named('specs.platform_upgrades.lock')`select pg_advisory_xact_lock(hashtextextended(${`platform-upgrades:${tx.orgId}:${projectId}`}, 0))`

// ── inventories ─────────────────────────────────────────────────────────────

export interface InventoryRepository {
  repositoryId: string
  gitRepositoryId: string
  fullName: string
  commitSha: string | null
  files: number
  others: number
  note: PlatformReadNote | null
  /** All its files were listed: a component that is not there is not there. */
  listed: boolean
}
export const comparable = (repositories: readonly InventoryRepository[]): ReadRepository[] => repositories.map((r) => ({ id: r.gitRepositoryId, name: r.fullName, listed: r.listed }))

/** How many components there are, so that nothing is counted when a page is opened. */
export interface InventorySummary {
  ways: Partial<Record<Platform, Partial<Record<PlatformWay, number>>>>
  /** Of Salesforce, by version: components that call it, and components that were saved with it. */
  calls: Record<string, number>
  saved: Record<string, number>
}

export interface InventoryRow {
  id: string
  state: 'waiting' | 'running' | 'ready' | 'failed'
  askedAt: Date
  takenAt: Date | null
  objects: number
  cut: boolean
  repositories: InventoryRepository[]
  summary: InventorySummary
}
const INVENTORY = (tx: OrgTx) => tx.fragment`i.id, i.state, i.asked_at as "askedAt", i.taken_at as "takenAt", i.object_count as objects, i.is_cut as cut, i.repositories, i.summary`

export async function unfinished(tx: OrgTx, projectId: string): Promise<InventoryRow | null> {
  const [row] = await tx.named('specs.platform_upgrades.unfinished')<InventoryRow>`select ${INVENTORY(tx)} from vendor_inventories i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.state <> 'ready'`
  return row ?? null
}

export async function newestInventory(tx: OrgTx, projectId: string): Promise<InventoryRow | null> {
  const [row] = await tx.named('specs.platform_upgrades.newest')<InventoryRow>`
    select ${INVENTORY(tx)} from vendor_inventories i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.state = 'ready' order by i.taken_at desc, i.id desc limit 1`
  return row ?? null
}

export async function inventoriesById(tx: OrgTx, projectId: string, ids: ReadonlyArray<string | null>): Promise<Map<string, InventoryRow>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  const rows = await tx.named('specs.platform_upgrades.inventories')<InventoryRow>`
    select ${INVENTORY(tx)} from vendor_inventories i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.id = any(${uuidArray(wanted)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/** A new reading in the place of the one that waits, runs or failed. */
export async function insertInventory(tx: OrgTx, projectId: string, by: string, at: Date): Promise<string> {
  await tx.named('specs.platform_upgrades.replace')`delete from vendor_inventories where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'ready'`
  const id = Bun.randomUUIDv7()
  await tx.named('specs.platform_upgrades.ask')`
    insert into vendor_inventories (id, org_id, project_id, state, asked_by, asked_at) values (${id}, ${tx.orgId}, ${projectId}, 'waiting', ${by}, ${at})`
  return id
}

/** Null: another reading took its place, or the project is gone or archived. */
export async function claimInventory(tx: OrgTx, id: string): Promise<{ projectId: string; state: 'running' | 'ready' } | null> {
  const [row] = await tx.named('specs.platform_upgrades.claim')<{ projectId: string; state: 'running' | 'ready' }>`
    update vendor_inventories i set state = case when i.state = 'ready' then 'ready' else 'running' end
    from spec_projects p where i.org_id = ${tx.orgId} and i.id = ${id} and i.state <> 'failed' and p.org_id = i.org_id and p.id = i.project_id and p.archived_at is null
    returning i.project_id as "projectId", i.state`
  return row ?? null
}

export async function setInventoryState(tx: OrgTx, id: string, state: 'waiting' | 'failed'): Promise<void> {
  await tx.named('specs.platform_upgrades.state')`update vendor_inventories set state = ${state} where org_id = ${tx.orgId} and id = ${id} and state in ('waiting', 'running')`
}

/** Components written at a time. */
export const OBJECTS_AT_ONCE = 500

export async function clearObjects(tx: OrgTx, inventoryId: string): Promise<void> {
  await tx.named('specs.platform_upgrades.objects_clear')`delete from vendor_objects where org_id = ${tx.orgId} and inventory_id = ${inventoryId}`
}

const keyOfRow = (key: string) => (key.length <= 1_900 ? key : `${cut(key, 1_800)} ${new Bun.CryptoHasher('sha256').update(key).digest('hex')}`)

/** False when another reading took this one's place. */
export async function insertObjects(tx: OrgTx, projectId: string, inventoryId: string, objects: ReadonlyArray<{ gitRepositoryId: string; object: PlatformObject }>): Promise<boolean> {
  const [there] = await tx.named('specs.platform_upgrades.still_running')`select id from vendor_inventories where org_id = ${tx.orgId} and id = ${inventoryId} and state = 'running' for share`
  if (!there) return false
  const rows = objects.map(({ gitRepositoryId, object: o }) => ({
    id: Bun.randomUUIDv7(), repository: gitRepositoryId, key: keyOfRow(o.key), platform: o.platform, type: cut(o.type, 80), name: cut(o.name, 400), class: o.class, way: o.way, of: o.of && cut(o.of, 400), at: o.at,
    files: o.files, n: o.fileCount, version: o.apiVersion, calls: o.calls, uses: o.uses, print: o.print,
  }))
  await tx.named('specs.platform_upgrades.objects_insert')`
    insert into vendor_objects (id, org_id, project_id, inventory_id, repository_id, key, platform, type, name, class, way, made_of, made_at, files, file_count, api_version, calls, uses, print)
    select o.id, ${tx.orgId}, ${projectId}, ${inventoryId}, o.repository, o.key, o.platform, o.type, o.name, o.class, o.way, o."of", o.at,
           array(select jsonb_array_elements_text(o.files)), o.n, o.version, o.calls, array(select jsonb_array_elements_text(o.uses)), o.print
    from jsonb_to_recordset((${{ v: rows } as unknown as Json}::jsonb) -> 'v') as o(id uuid, repository uuid, key text, platform text, type text, name text, class text, way text, "of" text, at jsonb, files jsonb, n int, version numeric, calls jsonb, uses jsonb, print text)
    on conflict (org_id, project_id, inventory_id, repository_id, key) do nothing`
  return true
}

const counted = (values: Iterable<number | string>): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const v of values) out[v] = (out[v] ?? 0) + 1
  return out
}

export function summaryOf(objects: readonly PlatformObject[]): InventorySummary {
  const of = (platform: Platform) => objects.filter((o) => o.platform === platform)
  return {
    ways: Object.fromEntries((['salesforce', 'sap'] as const).flatMap((p) => (of(p).length > 0 ? [[p, counted(of(p).map((o) => o.way))]] : []))),
    calls: counted(objects.flatMap((o) => [...new Set(o.calls.map((c) => c.version))])),
    saved: counted(objects.flatMap((o) => (o.platform === 'salesforce' && o.apiVersion !== null ? [o.apiVersion] : []))),
  }
}

/** Deletes the inventories that nobody needs any more, and what was kept of files that are not there any more. */
export async function finishInventory(tx: OrgTx, projectId: string, id: string, f: { at: Date; repositories: InventoryRepository[]; objects: PlatformObject[]; cut: boolean; texts: ReadonlyMap<string, readonly TextRead[]> }): Promise<boolean> {
  const [done] = await tx.named('specs.platform_upgrades.ready')`
    update vendor_inventories set state = 'ready', taken_at = ${f.at}, object_count = ${f.objects.length}, is_cut = ${f.cut},
      repositories = (${{ v: f.repositories } as unknown as Json}::jsonb) -> 'v', summary = ${summaryOf(f.objects) as unknown as Json}::jsonb
    where org_id = ${tx.orgId} and id = ${id} and state = 'running' returning id`
  if (!done) return false
  await tx.named('specs.platform_upgrades.old')`
    delete from vendor_inventories i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.state = 'ready' and i.id <> ${id}
      and not exists (select 1 from vendor_upgrades u where u.org_id = i.org_id and u.project_id = i.project_id and u.inventory_id = i.id)`
  await tx.named('specs.platform_upgrades.files_left')`
    delete from vendor_files where org_id = ${tx.orgId} and project_id = ${projectId} and repository_id <> all (${uuidArray(f.repositories.map((r) => r.gitRepositoryId))}::uuid[])`
  for (const [repositoryId, texts] of f.texts) {
    await tx.named('specs.platform_upgrades.files_old')`
      delete from vendor_files k where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.repository_id = ${repositoryId}
        and not exists (select 1 from jsonb_to_recordset((${{ v: texts } as unknown as Json}::jsonb) -> 'v') as t(sha text, kind text) where t.sha = k.blob_sha and t.kind = k.kind)`
  }
  return true
}

// ── what files said ─────────────────────────────────────────────────────────

export async function keptFacts(tx: OrgTx, projectId: string, repositoryId: string, version: number, texts: readonly TextRead[]): Promise<Map<string, FileFacts>> {
  const rows = await tx.named('specs.platform_upgrades.kept')<TextRead & { facts: FileFacts }>`
    select k.blob_sha as sha, k.kind, k.facts from vendor_files k
    where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.repository_id = ${repositoryId} and k.version = ${version} and k.blob_sha = any(${`{${texts.map((t) => t.sha).join(',')}}`}::text[])`
  return new Map(rows.map((r) => [readKey(r), r.facts]))
}

export async function keepFacts(tx: OrgTx, projectId: string, repositoryId: string, version: number, read: ReadonlyArray<TextRead & { value: FileFacts }>): Promise<void> {
  // the project may be gone meanwhile: there is nothing to keep it for
  await tx.named('specs.platform_upgrades.keep')`
    insert into vendor_files (org_id, project_id, repository_id, blob_sha, kind, version, facts)
    select p.org_id, p.id, ${repositoryId}, f.sha, f.kind, ${version}, f.value from spec_projects p, jsonb_to_recordset((${{ v: read } as unknown as Json}::jsonb) -> 'v') as f(sha text, kind text, value jsonb)
    where p.org_id = ${tx.orgId} and p.id = ${projectId}
    on conflict (org_id, project_id, repository_id, blob_sha, kind) do update set version = excluded.version, facts = excluded.facts`
}

// ── risks ───────────────────────────────────────────────────────────────────

export interface RiskRow {
  platform: Platform
  way: string
  risk: PlatformRisk
  reason: string
  by: string | null
  at: Date
}

export const risksOf = (tx: OrgTx, projectId: string): Promise<RiskRow[]> =>
  tx.named('specs.platform_upgrades.risks')<RiskRow>`select platform, way, risk, reason, changed_by as by, changed_at as at from vendor_risks where org_id = ${tx.orgId} and project_id = ${projectId}`

export async function setRisk(tx: OrgTx, projectId: string, r: { platform: Platform; way: string; change: { risk: PlatformRisk; reason: string } | null; by: string; at: Date }): Promise<void> {
  if (!r.change) await tx.named('specs.platform_upgrades.risk_usual')`delete from vendor_risks where org_id = ${tx.orgId} and project_id = ${projectId} and platform = ${r.platform} and way = ${r.way}`
  else
    await tx.named('specs.platform_upgrades.risk_set')`
      insert into vendor_risks (org_id, project_id, platform, way, risk, reason, changed_by, changed_at) values (${tx.orgId}, ${projectId}, ${r.platform}, ${r.way}, ${r.change.risk}, ${r.change.reason}, ${r.by}, ${r.at})
      on conflict (org_id, project_id, platform, way) do update set risk = excluded.risk, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

/** What counts in the project: `salesforce apex` → `medium`. */
export function riskTable(risks: readonly RiskRow[]): Map<string, PlatformRisk> {
  const table = new Map<string, PlatformRisk>()
  for (const platform of ['salesforce', 'sap'] as const) for (const way of waysOf(platform)) table.set(`${platform} ${way}`, wayOf(platform, way)!.risk)
  for (const r of risks) if (wayOf(r.platform, r.way)) table.set(`${r.platform} ${r.way}`, r.risk)
  return table
}

// ── upgrades ────────────────────────────────────────────────────────────────

export interface UpgradeRow {
  id: string
  platform: Platform
  name: string
  plannedOn: string | null
  state: 'waiting' | 'running' | 'ready' | 'failed'
  inventoryId: string | null
  askedBy: string | null
  comparedAt: Date | null
  createdBy: string | null
  createdAt: Date
  /** No later upgrade of the platform is there. */
  open: boolean
  /** The upgrade before, of the platform, that was compared. */
  beforeId: string | null
}
const UPGRADE = (tx: OrgTx) => tx.fragment`
  u.id, u.platform, u.name, to_char(u.planned_on, 'YYYY-MM-DD') as "plannedOn", u.state, u.inventory_id as "inventoryId", u.asked_by as "askedBy", u.compared_at as "comparedAt", u.created_by as "createdBy", u.created_at as "createdAt",
  not exists (select 1 from vendor_upgrades n where n.org_id = u.org_id and n.project_id = u.project_id and n.platform = u.platform and (n.created_at, n.id) > (u.created_at, u.id)) as open,
  (select b.id from vendor_upgrades b where b.org_id = u.org_id and b.project_id = u.project_id and b.platform = u.platform and b.inventory_id is not null and (b.created_at, b.id) < (u.created_at, u.id)
    order by b.created_at desc, b.id desc limit 1) as "beforeId"`

export const upgradesOf = (tx: OrgTx, projectId: string): Promise<UpgradeRow[]> =>
  tx.named('specs.platform_upgrades.list')<UpgradeRow>`select ${UPGRADE(tx)} from vendor_upgrades u where u.org_id = ${tx.orgId} and u.project_id = ${projectId} order by u.created_at desc, u.id desc limit ${LIMITS.upgrades}`

export async function findUpgrade(tx: OrgTx, projectId: string, id: string): Promise<UpgradeRow | null> {
  const [row] = await tx.named('specs.platform_upgrades.get')<UpgradeRow>`select ${UPGRADE(tx)} from vendor_upgrades u where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.id = ${id}`
  return row ?? null
}

export async function countUpgrades(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.platform_upgrades.count')<{ n: number }>`select count(*)::int as n from vendor_upgrades where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.n
}

export async function insertUpgrade(tx: OrgTx, projectId: string, u: { platform: Platform; name: string; plannedOn: string | null; by: string; at: Date }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.platform_upgrades.insert')`
    insert into vendor_upgrades (id, org_id, project_id, platform, name, planned_on, state, asked_by, asked_at, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${u.platform}, ${u.name}, ${u.plannedOn}::date, 'waiting', ${u.by}, ${u.at}, ${u.by}, ${u.at}, ${u.at})`
  return id
}

export async function updateUpgrade(tx: OrgTx, id: string, u: { name: string; plannedOn: string | null; at: Date }): Promise<void> {
  await tx.named('specs.platform_upgrades.update')`update vendor_upgrades set name = ${u.name}, planned_on = ${u.plannedOn}::date, updated_at = ${u.at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function waitForInventory(tx: OrgTx, id: string, by: string, at: Date): Promise<void> {
  await tx.named('specs.platform_upgrades.ask_again')`update vendor_upgrades set state = 'waiting', asked_by = ${by}, asked_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteUpgrade(tx: OrgTx, projectId: string, id: string): Promise<void> {
  await tx.named('specs.platform_upgrades.delete')`delete from vendor_upgrades where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id}`
  await tx.named('specs.platform_upgrades.delete_inventories')`
    delete from vendor_inventories i where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.state = 'ready'
      and i.id <> (select n.id from vendor_inventories n where n.org_id = i.org_id and n.project_id = i.project_id and n.state = 'ready' order by n.taken_at desc, n.id desc limit 1)
      and not exists (select 1 from vendor_upgrades u where u.org_id = i.org_id and u.project_id = i.project_id and u.inventory_id = i.id)`
}

/** The upgrades that wait for an inventory, each held until the transaction ends. */
export const waitingUpgrades = (tx: OrgTx, projectId: string): Promise<Array<{ id: string; platform: Platform; askedBy: string | null }>> =>
  tx.named('specs.platform_upgrades.waiting')<{ id: string; platform: Platform; askedBy: string | null }>`
    select id, platform, asked_by as "askedBy" from vendor_upgrades where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('waiting', 'running') order by created_at, id`

export async function failUpgrades(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.platform_upgrades.fail')`update vendor_upgrades set state = 'failed' where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('waiting', 'running')`
}

// ── notes ───────────────────────────────────────────────────────────────────

export interface NoteRow {
  fileId: string
  state: 'waiting' | 'read' | 'not_read'
  version: number | null
  passages: number
}
export const notesOf = (tx: OrgTx, upgradeId: string): Promise<NoteRow[]> =>
  tx.named('specs.platform_upgrades.notes')<NoteRow>`select file_id as "fileId", state, version, passages from vendor_upgrade_notes where org_id = ${tx.orgId} and upgrade_id = ${upgradeId} order by place, file_id`

export async function setNotes(tx: OrgTx, projectId: string, upgradeId: string, fileIds: readonly string[]): Promise<void> {
  await tx.named('specs.platform_upgrades.notes_left')`delete from vendor_upgrade_notes where org_id = ${tx.orgId} and upgrade_id = ${upgradeId} and file_id <> all (${uuidArray([...fileIds])}::uuid[])`
  await tx.named('specs.platform_upgrades.notes_set')`
    insert into vendor_upgrade_notes (org_id, project_id, upgrade_id, file_id, place)
    select ${tx.orgId}, ${projectId}, ${upgradeId}, f.id, f.place - 1 from unnest(${uuidArray([...fileIds])}::uuid[]) with ordinality as f(id, place)
    on conflict (org_id, project_id, upgrade_id, file_id) do update set place = excluded.place`
}

export interface Passage {
  file: string
  version: number
  ordinal: number
  heading: string
  text: string
}
/** The text of these files' current versions, as far as they count in the project, for the reader the transaction has now. */
export async function passagesOf(tx: OrgTx, projectId: string, fileIds: readonly string[]): Promise<Passage[]> {
  const rows = await tx.named('specs.platform_upgrades.passages')<Passage>`
    select f.id as file, f.current_version as version, c.ordinal, c.heading_text as heading, c.text from knowledge_files f
    join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${uuidArray([...fileIds])}::uuid[]) and f.status = 'ready' and ${ofProject(tx, projectId)}
    order by f.id, c.ordinal`
  // as the file has it: a stored name such as `ConnectApi.ChatterFeeds` has a break after its point, and would not be found
  return rows.map((r) => ({ ...r, heading: unbreakTags(r.heading), text: unbreakTags(r.text) }))
}

/** The numbers by which a page opens these passages, by file and place: only of files that are as they were compared, since another reading has other passages. */
export async function passageNumbers(tx: OrgTx, upgradeId: string, at: ReadonlyArray<{ file: string; passage: number }>): Promise<Map<string, string>> {
  if (at.length === 0) return new Map()
  const rows = await tx.named('specs.platform_upgrades.passage_numbers')<{ file: string; ordinal: number; number: string }>`
    select c.file_id as file, c.ordinal, c.id::text as number from (select distinct file, passage from jsonb_to_recordset((${{ v: at.map(({ file, passage }) => ({ file, passage })) }}::jsonb) -> 'v') as x(file uuid, passage int)) w
    join vendor_upgrade_notes n on n.org_id = ${tx.orgId} and n.upgrade_id = ${upgradeId} and n.file_id = w.file
    join knowledge_files f on f.org_id = n.org_id and f.id = n.file_id and f.current_version = n.version
    join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = n.version and c.ordinal = w.passage`
  return new Map(rows.map((r) => [`${r.file} ${r.ordinal}`, r.number]))
}

export async function setNoteStates(tx: OrgTx, upgradeId: string, read: ReadonlyMap<string, { version: number; passages: number }>): Promise<void> {
  await tx.named('specs.platform_upgrades.note_states')`
    update vendor_upgrade_notes n set state = case when r.id is null then 'not_read' else 'read' end, version = r.version, passages = coalesce(r.passages, 0)
    from vendor_upgrade_notes m left join jsonb_to_recordset((${{ v: [...read].map(([id, r]) => ({ id, ...r })) } as unknown as Json}::jsonb) -> 'v') as r(id uuid, version int, passages int) on r.id = m.file_id
    where n.org_id = ${tx.orgId} and n.upgrade_id = ${upgradeId} and m.org_id = n.org_id and m.upgrade_id = n.upgrade_id and m.file_id = n.file_id`
}

// ── findings ────────────────────────────────────────────────────────────────

/** A name of the notes that a component uses: as the notes write it, and the passage. */
export interface KeptName {
  name: string
  goes: boolean
  /** Null once the file was removed (SRC-19): the name is gone with it. */
  file: string | null
  passage: number
}

export interface FindingRow {
  repositoryId: string
  key: string
  verdict: UpgradeVerdict | null
  found: NamedVerdict | null
  names: KeptName[]
  said: UpgradeVerdict | null
  reason: string | null
  saidBy: string | null
  agent: boolean
  saidAt: Date | null
  saidAbout: string | null
  /** The passage of the notes that the agent says it from. */
  saidFile: string | null
  saidPassage: number | null
  outdated: boolean
  /** The upgrade's inventory has the component: then it is in the lists and the numbers. */
  isThere: boolean
}
const FINDING = (tx: OrgTx) => tx.fragment`
  f.repository_id as "repositoryId", f.object_key as key, f.verdict, f.found, f.names, f.said, f.reason, f.said_by as "saidBy", f.said_by_agent as agent, f.said_at as "saidAt", f.said_about as "saidAbout", f.said_file as "saidFile", f.said_passage as "saidPassage", f.outdated, f.is_there as "isThere"`

export const findingsOf = (tx: OrgTx, upgradeId: string): Promise<FindingRow[]> =>
  tx.named('specs.platform_upgrades.findings')<FindingRow>`select ${FINDING(tx)} from vendor_upgrade_findings f where f.org_id = ${tx.orgId} and f.upgrade_id = ${upgradeId}`

export async function findingOf(tx: OrgTx, upgradeId: string, object: { repositoryId: string; key: string }): Promise<FindingRow | null> {
  const [row] = await tx.named('specs.platform_upgrades.finding')<FindingRow>`
    select ${FINDING(tx)} from vendor_upgrade_findings f where f.org_id = ${tx.orgId} and f.upgrade_id = ${upgradeId} and f.repository_id = ${object.repositoryId} and f.object_key = ${object.key}`
  return row ?? null
}

/** Holds the upgrade's row, so that what is said and what is compared do not cross; null when it is gone. */
export async function lockUpgrade(tx: OrgTx, projectId: string, id: string): Promise<{ inventoryId: string | null; state: string } | null> {
  const [row] = await tx.named('specs.platform_upgrades.hold')<{ inventoryId: string | null; state: string }>`
    select inventory_id as "inventoryId", state from vendor_upgrades where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} for update`
  return row ?? null
}

export async function finishUpgrade(tx: OrgTx, id: string, inventoryId: string, at: Date): Promise<void> {
  await tx.named('specs.platform_upgrades.compared')`update vendor_upgrades set state = 'ready', inventory_id = ${inventoryId}, compared_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** Rows without a finding and a word of somebody are deleted. */
export async function writeFindings(tx: OrgTx, projectId: string, upgradeId: string, rows: readonly FindingRow[]): Promise<void> {
  const empty = rows.filter((r) => r.found === null && r.said === null)
  if (empty.length > 0)
    await tx.named('specs.platform_upgrades.findings_empty')`
      delete from vendor_upgrade_findings f using jsonb_to_recordset((${{ v: empty.map((r) => ({ r: r.repositoryId, k: r.key })) } as unknown as Json}::jsonb) -> 'v') as e(r uuid, k text)
      where f.org_id = ${tx.orgId} and f.upgrade_id = ${upgradeId} and f.repository_id = e.r and f.object_key = e.k`
  const full = rows.filter((r) => r.found !== null || r.said !== null)
  for (let at = 0; at < full.length; at += OBJECTS_AT_ONCE) {
    const part = full.slice(at, at + OBJECTS_AT_ONCE).map((r) => ({
      r: r.repositoryId, k: r.key, verdict: r.verdict, found: r.found, names: r.names, said: r.said, reason: r.reason, by: r.saidBy, agent: r.agent, at: r.saidAt?.toISOString() ?? null, about: r.saidAbout, sf: r.saidFile, sp: r.saidPassage, outdated: r.outdated, there: r.isThere,
    }))
    await tx.named('specs.platform_upgrades.findings_write')`
      insert into vendor_upgrade_findings (org_id, project_id, upgrade_id, repository_id, object_key, verdict, found, names, said, reason, said_by, said_by_agent, said_at, said_about, said_file, said_passage, outdated, is_there)
      select ${tx.orgId}, ${projectId}, ${upgradeId}, f.r, f.k, f.verdict, f.found, f.names, f.said, f.reason, f."by", f.agent, f."at", f.about, f.sf, f.sp, f.outdated, f.there
      from jsonb_to_recordset((${{ v: part } as unknown as Json}::jsonb) -> 'v') as f(r uuid, k text, verdict text, found text, names jsonb, said text, reason text, "by" uuid, agent boolean, "at" timestamptz, about text, sf uuid, sp int, outdated boolean, there boolean)
      on conflict (org_id, project_id, upgrade_id, repository_id, object_key) do update set verdict = excluded.verdict, found = excluded.found, names = excluded.names, said = excluded.said, reason = excluded.reason,
        said_by = excluded.said_by, said_by_agent = excluded.said_by_agent, said_at = excluded.said_at, said_about = excluded.said_about, said_file = excluded.said_file, said_passage = excluded.said_passage, outdated = excluded.outdated, is_there = excluded.is_there`
  }
}

export interface Named {
  id: string
  repositoryId: string
  key: string
  print: string
  uses: string[]
  calls: Array<{ version: number }>
}
/** A page of an inventory's components with what they use, after `after`. */
export const usesOf = (tx: OrgTx, inventoryId: string, platform: Platform, after: string | null, limit: number): Promise<Named[]> =>
  tx.named('specs.platform_upgrades.uses')<Named>`
    select o.id, o.repository_id as "repositoryId", o.key, o.print, to_jsonb(o.uses) as uses, o.calls from vendor_objects o
    where o.org_id = ${tx.orgId} and o.inventory_id = ${inventoryId} and o.platform = ${platform} and (${after}::uuid is null or o.id > ${after}::uuid) order by o.id limit ${limit}`

/** Whether the agent can look at an upgrade of the project. */
export async function hasComparedUpgrade(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.platform_upgrades.any_compared')<{ there: boolean }>`select exists (select 1 from vendor_upgrades where org_id = ${tx.orgId} and project_id = ${projectId} and compared_at is not null) as there`
  return row!.there
}

/** What some components use, for the agent. */
export const usesOfObjects = async (tx: OrgTx, ids: readonly string[]): Promise<Map<string, string[]>> =>
  new Map((await tx.named('specs.platform_upgrades.uses_of')<{ id: string; uses: string[] }>`select id, to_jsonb(uses) as uses from vendor_objects where org_id = ${tx.orgId} and id = any(${uuidArray([...ids])}::uuid[])`).map((r) => [r.id, r.uses]))

/** By upgrade: how many components have each verdict, and how many were spoken of before they changed. */
export async function verdictCounts(tx: OrgTx, projectId: string, upgradeIds: readonly string[]): Promise<Map<string, { touched: number; maybe: number; nothingToDo: number; outdated: number }>> {
  if (upgradeIds.length === 0) return new Map()
  const rows = await tx.named('specs.platform_upgrades.verdicts')<{ id: string; touched: number; maybe: number; nothingToDo: number; outdated: number }>`
    select f.upgrade_id as id, count(*) filter (where f.verdict = 'touched')::int as touched, count(*) filter (where f.verdict = 'maybe')::int as maybe, count(*) filter (where f.verdict = 'nothing_to_do')::int as "nothingToDo",
           count(*) filter (where f.outdated)::int as outdated
    from vendor_upgrade_findings f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.upgrade_id = any(${uuidArray([...upgradeIds])}::uuid[]) and f.is_there group by f.upgrade_id`
  return new Map(rows.map((r) => [r.id, r]))
}

// ── components ──────────────────────────────────────────────────────────────

export interface ObjectRow {
  id: string
  repositoryId: string
  key: string
  platform: Platform
  type: string
  name: string
  class: 'standard' | 'configured' | 'custom'
  way: PlatformWay
  of: string | null
  at: { path: string; line: number } | null
  files: string[]
  fileCount: number
  apiVersion: number | null
  calls: Array<{ version: number; path: string; line: number }>
  print: string
  rank: number
  since: 'new' | 'changed' | 'gone' | null
  finding: FindingRow | null
}

/** Which components are asked for: of one inventory, and of an upgrade with its findings and the inventory before. */
export interface ObjectsOf {
  inventoryId: string
  platform: Platform | null
  upgradeId: string | null
  before: { inventoryId: string; newIn: readonly string[]; goneIn: readonly string[] } | null
}
export type ObjectFilters = Pick<z.output<typeof PlatformObjectsQuery>, 'platform' | 'class' | 'way' | 'risk' | 'api' | 'query' | 'list' | 'since' | 'outdated'> & {
  ids?: readonly string[]
  /** For the agent: a part of its name, its type or of a name that it uses. */
  about?: string
}

export interface ObjectCursor {
  rank: number
  name: string
  id: string
}

const RANKS: readonly PlatformRisk[] = ['high', 'medium', 'low']

/**
 * Runs `work` without joins that look through one side again for each row of the other. An inventory of 20,000 components was
 * just written when its page is opened: the statistics of the tables do not know it yet, so the planner expects one row, and the
 * lists took 2 to 15 seconds instead of 0.2.
 */
async function withHashJoins<T>(tx: OrgTx, work: () => Promise<T>): Promise<T> {
  await tx.named('specs.platform_upgrades.hash_joins')`select set_config('enable_nestloop', 'off', true)`
  const done = await work()
  // after an error the setting ends with the transaction
  await tx.named('specs.platform_upgrades.any_joins')`select set_config('enable_nestloop', 'on', true)`
  return done
}

/** The components in the order of the lists: the greatest risk first, then by name. With `after` null also how many there are. */
export async function readObjects(tx: OrgTx, of: ObjectsOf, risks: ReadonlyMap<string, PlatformRisk>, f: ObjectFilters, page: { limit: number; after: ObjectCursor | null }): Promise<{ rows: ObjectRow[]; total: number }> {
  return withHashJoins(tx, () => objectsPage(tx, of, risks, f, page))
}

async function objectsPage(tx: OrgTx, of: ObjectsOf, risks: ReadonlyMap<string, PlatformRisk>, f: ObjectFilters, page: { limit: number; after: ObjectCursor | null }): Promise<{ rows: ObjectRow[]; total: number }> {
  const isGone = f.since === 'gone'
  if (isGone && !of.before) return { rows: [], total: 0 }
  // what is gone is read from the inventory before
  const [here, there] = isGone ? [of.before!.inventoryId, of.inventoryId] : [of.inventoryId, of.before?.inventoryId ?? null]
  const known = isGone ? of.before!.goneIn : (of.before?.newIn ?? [])
  const pattern = f.query === undefined ? null : likePattern(f.query)
  const about = f.about === undefined ? null : likePattern(f.about)
  const table = [...risks].map(([id, risk]) => ({ p: id.split(' ')[0]!, w: id.split(' ')[1]!, rank: RANKS.indexOf(risk) }))
  const from = tx.fragment`
    from vendor_objects o
    join jsonb_to_recordset((${{ v: table } as unknown as Json}::jsonb) -> 'v') as r(p text, w text, rank int) on r.p = o.platform and r.w = o.way
    left join vendor_upgrade_findings f on f.org_id = o.org_id and f.project_id = o.project_id and f.upgrade_id = ${isGone ? null : of.upgradeId}::uuid and f.repository_id = o.repository_id and f.object_key = o.key
    left join vendor_objects b on b.org_id = o.org_id and b.project_id = o.project_id and b.inventory_id = ${there}::uuid and b.repository_id = o.repository_id and b.key = o.key
    cross join lateral (select case when ${there}::uuid is null then null when b.id is not null then case when b.print <> o.print and not ${isGone} then 'changed' end
      when o.repository_id = any(${uuidArray([...known])}::uuid[]) then ${isGone ? 'gone' : 'new'} end as since) s
    where o.org_id = ${tx.orgId} and o.inventory_id = ${here}
      and (${of.platform}::text is null or o.platform = ${of.platform})
      and (${f.platform ?? null}::text is null or o.platform = ${f.platform ?? null})
      and (${f.class ?? null}::text is null or o.class = ${f.class ?? null})
      and (${f.way ?? null}::text is null or o.way = ${f.way ?? null})
      and (${f.risk === undefined ? null : RANKS.indexOf(f.risk)}::int is null or r.rank = ${f.risk === undefined ? null : RANKS.indexOf(f.risk)}::int)
      and (${f.api !== 'saved'} or (o.platform = 'salesforce' and o.api_version < ${API_VERSIONS_LEAVING_BELOW}))
      and (${f.api !== 'calls'} or exists (select 1 from jsonb_array_elements(o.calls) c where (c ->> 'version')::numeric < ${API_VERSIONS_LEAVING_BELOW}))
      and (${pattern}::text is null or o.name ilike ${pattern} or o.type ilike ${pattern})
      and (${about}::text is null or o.name ilike ${about} or o.type ilike ${about} or exists (select 1 from unnest(o.uses) n where n ilike ${about}))
      and (${f.list ?? null}::text is null or coalesce(f.verdict, 'not_named') = ${f.list ?? null})
      and (${f.since ?? null}::text is null or s.since = ${f.since ?? null})
      and (${f.outdated === undefined} or f.outdated)
      and (${f.ids === undefined} or o.id = any(${uuidArray([...(f.ids ?? [])])}::uuid[]))`
  const total = page.after ? [{ n: 0 }] : await tx.named('specs.platform_upgrades.objects_count')<{ n: number }>`select count(*)::int as n ${from}`
  const { after } = page
  const rows = await tx.named('specs.platform_upgrades.objects')<Omit<ObjectRow, 'finding'> & { finding: (Omit<FindingRow, 'saidAt'> & { saidAt: string | null }) | null }>`
    select o.id, o.repository_id as "repositoryId", o.key, o.platform, o.type, o.name, o.class, o.way, o.made_of as "of", o.made_at as "at", to_jsonb(o.files) as files, o.file_count as "fileCount",
           o.api_version::float8 as "apiVersion", o.calls, o.print, r.rank, s.since,
           case when f.object_key is not null then jsonb_build_object('repositoryId', f.repository_id, 'key', f.object_key, 'verdict', f.verdict, 'found', f.found, 'names', f.names, 'said', f.said, 'reason', f.reason,
             'saidBy', f.said_by, 'agent', f.said_by_agent, 'saidAt', f.said_at, 'saidAbout', f.said_about, 'saidFile', f.said_file, 'saidPassage', f.said_passage, 'outdated', f.outdated, 'isThere', f.is_there) end as finding
    ${from}
      and (${after?.id ?? null}::uuid is null or (r.rank, lower(o.name) collate "C", o.id) > (${after?.rank ?? 0}::int, ${after?.name ?? ''}::text collate "C", ${after?.id ?? null}::uuid))
    order by r.rank, lower(o.name) collate "C", o.id limit ${page.limit}`
  return { rows: rows.map((r) => ({ ...r, finding: r.finding && { ...r.finding, saidAt: r.finding.saidAt === null ? null : new Date(r.finding.saidAt) } })), total: total[0]!.n }
}
