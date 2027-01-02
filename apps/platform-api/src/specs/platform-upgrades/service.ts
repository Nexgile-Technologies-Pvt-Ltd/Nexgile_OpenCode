/**
 * IMP-9: what a project has on SAP or Salesforce, and its upgrades, as the routes and the agent's tools give and change them
 * (docs/specs/platform-upgrades.md).
 *
 * - An upgrade is open while no later one of its platform is there. Only an open one is compared again and spoken of; the others
 *   stay as they were, for the next one is held against the last.
 * - A name of the notes is shown with its file, to those who may open that file. Others see how many names there are.
 * - Audit entries and activity hold ids and counts, never a name or a reason.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  PLATFORM_LIMITS as LIMITS,
  type CreatePlatformUpgradeBody,
  type NotedName,
  type Platform,
  type PlatformApiVersions,
  type PlatformObjectJson,
  type PlatformObjects,
  type PlatformOverview,
  type PlatformUpgrade,
  type PlatformUpgradeSummary,
  type SetPlatformFindingBody,
  type SetPlatformRiskBody,
  type UpdatePlatformUpgradeBody,
} from '@nexgile/platform-client'
import { apiVersionState, comparableIn, SALESFORCE_API_VERSIONS, verdictOf, wayOf, waysOf } from '@nexgile/shared/platform-inventory'
import { ApiError } from '../../http/errors.ts'
import { idsOfBoth, refuseOverwriting } from '../../http/meanwhile.ts'
import { readableKnowledgeFiles, type ReadableKnowledgeFile } from '../../knowledge/authz.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { refuseChangedSince } from '../changed-since.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { peopleOf } from '../parity/reads.ts'
import { mayReadKnowledge, type SourceReader } from '../requirement-sources.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { aboutOf } from './compare.ts'
import { askForInventory } from './read.ts'
import * as store from './store.ts'

export const PLATFORM_UPGRADES_FLAG = 'specs.platform_upgrades'

/** Who reads, and whether they may change something here. */
export interface Viewer {
  reader: SourceReader
  enabled: boolean
  mayEdit: boolean
}

export interface UpgradesEnv {
  db: Db
  specs: SpecsContext
}

const repositoriesJson = (rows: readonly store.InventoryRepository[]) => rows.map(({ gitRepositoryId: _, listed: __, ...r }) => r)

// ── the inventory ───────────────────────────────────────────────────────────

const versionCounts = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([version, count]) => ({ version: Number(version), ...apiVersionState(Number(version)), count }))
    .sort((a, b) => a.version - b.version)
    .slice(0, 200)

function apiVersions(summary: store.InventorySummary): PlatformApiVersions | null {
  if (!summary.ways.salesforce && Object.keys(summary.calls).length === 0) return null
  const { source, codeSource, checkedOn, newest } = SALESFORCE_API_VERSIONS
  return { source, codeSource, checkedOn, newest, calls: versionCounts(summary.calls), saved: versionCounts(summary.saved) }
}

export async function overviewOf(tx: OrgTx, projectId: string, v: Viewer): Promise<PlatformOverview> {
  const [newest, open, risks, upgrades] = [await store.newestInventory(tx, projectId), await store.unfinished(tx, projectId), await store.risksOf(tx, projectId), await store.upgradesOf(tx, projectId)]
  const person = await peopleOf(tx, [...risks.map((r) => r.by), ...upgrades.map((u) => u.createdBy)])
  const table = store.riskTable(risks)
  const platforms = (['salesforce', 'sap'] as const).flatMap((platform) => {
    const ways = newest?.summary.ways[platform]
    if (!ways) return []
    const rows = waysOf(platform).flatMap((way) => {
      const count = ways[way] ?? 0
      const known = wayOf(platform, way)!
      const said = risks.find((r) => r.platform === platform && r.way === way)
      return count === 0 && !said ? [] : [{ way, class: known.class, count, risk: table.get(`${platform} ${way}`)!, usualRisk: known.risk, changed: said ? { reason: said.reason, by: person(said.by), at: said.at.toISOString() } : null }]
    })
    return [{ platform, objects: rows.reduce((n, r) => n + r.count, 0), ways: rows }]
  })
  return {
    enabled: v.enabled,
    mayEdit: v.mayEdit,
    state: open?.state ?? newest?.state ?? 'none',
    inventory: newest && { takenAt: newest.takenAt!.toISOString(), objects: newest.objects, cut: newest.cut, repositories: repositoriesJson(newest.repositories), platforms, apiVersions: apiVersions(newest.summary) },
    upgrades: await summaries(tx, projectId, upgrades, person),
  }
}

async function summaries(tx: OrgTx, projectId: string, rows: readonly store.UpgradeRow[], person: Awaited<ReturnType<typeof peopleOf>>): Promise<PlatformUpgradeSummary[]> {
  const counts = await store.verdictCounts(tx, projectId, rows.map((r) => r.id))
  const inventories = await store.inventoriesById(tx, projectId, rows.map((r) => r.inventoryId))
  return rows.map((u) => {
    const inventory = u.inventoryId === null ? undefined : inventories.get(u.inventoryId)
    const { touched = 0, maybe = 0, nothingToDo = 0 } = counts.get(u.id) ?? {}
    const all = Object.values(inventory?.summary.ways[u.platform] ?? {}).reduce((a, b) => a + b, 0)
    return {
      id: u.id, platform: u.platform, name: u.name, plannedOn: u.plannedOn, state: u.state, open: u.open, createdAt: u.createdAt.toISOString(), createdBy: person(u.createdBy),
      counts: inventory ? { touched, maybe, nothingToDo, notNamed: all - touched - maybe - nothingToDo } : null,
    }
  })
}

export async function readAgain(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string): Promise<void> {
  const isNew = await askForInventory(tx, env.db, projectId, actor.userId, new Date(env.specs.now()), { anew: false })
  if (isNew) await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_inventory.asked', objectType: 'spec_project', objectId: projectId, data: {} })
}

export async function changeRisk(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, body: SetPlatformRiskBody): Promise<void> {
  const way = wayOf(body.platform, body.way)
  if (!way) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.way', message: 'is not a way of this platform' }] })
  if (body.expectedUpdatedAt !== undefined) {
    await store.lockProject(tx, projectId)
    const now = (await store.risksOf(tx, projectId)).find((r) => r.platform === body.platform && r.way === body.way)
    refuseChangedSince(body.expectedUpdatedAt, now?.at)
  }
  // the usual risk again is no change: then the reason of before goes too
  await store.setRisk(tx, projectId, { platform: body.platform, way: body.way, change: body.change, by: actor.userId, at: new Date(env.specs.now()) })
  await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_risk.changed', objectType: 'spec_project', objectId: projectId, data: { platform: body.platform, way: body.way, risk: body.change?.risk ?? 'usual' } })
}

// ── upgrades ────────────────────────────────────────────────────────────────

/** 404 for one of another project. */
async function requireUpgrade(tx: OrgTx, projectId: string, id: string): Promise<store.UpgradeRow> {
  const row = await store.findUpgrade(tx, projectId, id)
  if (!row) throw new ApiError('not_found')
  return row
}

async function requireOpen(tx: OrgTx, projectId: string, id: string): Promise<store.UpgradeRow> {
  await store.lockProject(tx, projectId)
  const row = await requireUpgrade(tx, projectId, id)
  if (!row.open) throw new ApiError('conflict', 'A later upgrade is there: this one stays as it was.', { details: { reason: 'upgrade_closed' } })
  return row
}

/** The files must be the project's or the organisation's, open to this person, and have their text. */
async function checkNotes(tx: OrgTx, userId: string, projectId: string, fileIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(fileIds)]
  const readable = await readableKnowledgeFiles(tx, userId, ids, { inProject: projectId, whenUnchecked: 'refuse' })
  const refused = (reason: 'file_not_found' | 'file_not_ready', files: string[]) => new ApiError('validation_failed', undefined, { details: { reason, files } })
  const missing = ids.filter((id) => !readable.has(id))
  if (missing.length > 0) throw refused('file_not_found', missing)
  const ready = await tx.named('specs.platform_upgrades.files_ready')<{ id: string }>`select id from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and status = 'ready'`
  const without = ids.filter((id) => !ready.some((r) => r.id === id))
  if (without.length > 0) throw refused('file_not_ready', without)
  return ids
}

export async function createUpgrade(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, body: CreatePlatformUpgradeBody): Promise<string> {
  await store.lockProject(tx, projectId)
  if ((await store.countUpgrades(tx, projectId)) >= LIMITS.upgrades) throw limitReached(env.specs, 'platform_upgrades', LIMITS.upgrades)
  const files = await checkNotes(tx, actor.userId, projectId, body.fileIds)
  const at = new Date(env.specs.now())
  const id = await store.insertUpgrade(tx, projectId, { platform: body.platform, name: body.name, plannedOn: body.plannedOn ?? null, by: actor.userId, at })
  await store.setNotes(tx, projectId, id, files)
  await askForInventory(tx, env.db, projectId, actor.userId, at, { anew: true })
  await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_upgrade.created', objectType: 'platform_upgrade', objectId: id, data: { platform: body.platform, files: files.length } })
  return id
}

export async function updateUpgrade(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, id: string, body: UpdatePlatformUpgradeBody): Promise<void> {
  const row = await requireOpen(tx, projectId, id)
  refuseOverwriting({ name: row.name, plannedOn: row.plannedOn }, { name: body.name, plannedOn: body.plannedOn }, body.was && { name: body.was.name, plannedOn: body.was.plannedOn })
  const at = new Date(env.specs.now())
  await store.updateUpgrade(tx, id, { name: body.name ?? row.name, plannedOn: body.plannedOn === undefined ? row.plannedOn : body.plannedOn, at })
  let files: string[] | null = null
  if (body.fileIds) {
    const there = (await store.notesOf(tx, id)).map((n) => n.fileId)
    files = idsOfBoth('fileIds', there, body.fileIds, body.was?.fileIds, { min: 1, max: LIMITS.notes })
    // what somebody else put in meanwhile was looked at when they did
    await checkNotes(tx, actor.userId, projectId, body.fileIds.filter((one) => files!.includes(one.toLowerCase())))
    await store.setNotes(tx, projectId, id, files)
    await store.waitForInventory(tx, id, actor.userId, at)
    await askForInventory(tx, env.db, projectId, actor.userId, at, { anew: true })
  }
  await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_upgrade.changed', objectType: 'platform_upgrade', objectId: id, data: { platform: row.platform, ...(files ? { files: files.length } : {}) } })
}

export async function compareAgain(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  const row = await requireOpen(tx, projectId, id)
  if (row.state === 'waiting' || row.state === 'running') return
  const at = new Date(env.specs.now())
  await store.waitForInventory(tx, id, actor.userId, at)
  await askForInventory(tx, env.db, projectId, actor.userId, at, { anew: true })
  await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_inventory.asked', objectType: 'spec_project', objectId: projectId, data: { platform: row.platform } })
}

export async function removeUpgrade(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  await store.lockProject(tx, projectId)
  const row = await requireUpgrade(tx, projectId, id)
  await store.deleteUpgrade(tx, projectId, id)
  await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_upgrade.deleted', objectType: 'platform_upgrade', objectId: id, data: { platform: row.platform } })
}

/** The upgrade before, as far as the two inventories can be held against each other. */
async function beforeOf(tx: OrgTx, projectId: string, row: store.UpgradeRow): Promise<{ upgrade: store.UpgradeRow; inventory: store.InventoryRow; in: ReturnType<typeof comparableIn> } | null> {
  if (row.beforeId === null || row.inventoryId === null) return null
  const upgrade = await requireUpgrade(tx, projectId, row.beforeId)
  const inventories = await store.inventoriesById(tx, projectId, [upgrade.inventoryId, row.inventoryId])
  const [then, now] = [inventories.get(upgrade.inventoryId!), inventories.get(row.inventoryId)]
  return then && now ? { upgrade, inventory: then, in: comparableIn(store.comparable(now.repositories), store.comparable(then.repositories)) } : null
}

export async function objectsOfUpgrade(tx: OrgTx, projectId: string, row: store.UpgradeRow): Promise<store.ObjectsOf | null> {
  if (row.inventoryId === null) return null
  const before = await beforeOf(tx, projectId, row)
  return { inventoryId: row.inventoryId, platform: row.platform, upgradeId: row.id, before: before && { inventoryId: before.inventory.id, newIn: before.in.newIn, goneIn: before.in.goneIn } }
}

export async function upgradeOf(tx: OrgTx, projectId: string, id: string, v: Viewer): Promise<PlatformUpgrade> {
  const row = await requireUpgrade(tx, projectId, id)
  const person = await peopleOf(tx, [row.createdBy])
  const [summary] = await summaries(tx, projectId, [row], person)
  const notes = await store.notesOf(tx, id)
  const files = await openFiles(tx, v.reader, projectId, notes.map((n) => n.fileId))
  const inventory = row.inventoryId === null ? undefined : (await store.inventoriesById(tx, projectId, [row.inventoryId])).get(row.inventoryId)
  const before = await beforeOf(tx, projectId, row)
  const since = { new: 0, changed: 0, gone: 0 }
  const of = await objectsOfUpgrade(tx, projectId, row)
  if (before && of) for (const s of ['new', 'changed', 'gone'] as const) since[s] = (await store.readObjects(tx, of, store.riskTable([]), { since: s }, { limit: 0, after: null })).total
  return {
    ...summary!,
    enabled: v.enabled,
    mayEdit: v.mayEdit && row.open,
    notes: notes.map((n) => {
      const file = files.get(n.fileId)
      return { fileId: n.fileId, name: file?.name ?? null, state: n.state === 'read' && file && file.currentVersion !== n.version ? 'changed' : n.state, passages: n.passages }
    }),
    comparedAt: row.comparedAt?.toISOString() ?? null,
    repositories: repositoriesJson(inventory?.repositories ?? []),
    before: before && { id: before.upgrade.id, name: before.upgrade.name, takenAt: before.inventory.takenAt!.toISOString(), ...since, unknown: before.in.unknown.slice(0, 50) },
    outdated: (await store.verdictCounts(tx, projectId, [id])).get(id)?.outdated ?? 0,
  }
}

// ── components ──────────────────────────────────────────────────────────────

/** Of a file whose source is not shared with this project any more (SRC-8), nothing is said here, also to somebody who reads it in another project. */
const openFiles = async (tx: OrgTx, reader: SourceReader, projectId: string, ids: readonly string[]): Promise<Map<string, ReadableKnowledgeFile>> =>
  mayReadKnowledge(reader) ? readableKnowledgeFiles(tx, reader.userId, ids, { countingIn: projectId }) : new Map()

async function objectsJson(tx: OrgTx, projectId: string, upgradeId: string | null, rows: readonly store.ObjectRow[], risks: ReadonlyMap<string, PlatformObjectJson['risk']>, repositories: readonly store.InventoryRepository[], v: Pick<Viewer, 'reader'>): Promise<PlatformObjectJson[]> {
  const person = await peopleOf(tx, rows.map((r) => r.finding?.saidBy))
  const files = await openFiles(tx, v.reader, projectId, rows.flatMap((r) => [...(r.finding?.names.map((n) => n.file) ?? []), r.finding?.saidFile ?? null].filter((id) => id !== null)))
  const places = rows.flatMap((r) => [...(r.finding?.names ?? []), { file: r.finding?.saidFile ?? null, passage: r.finding?.saidPassage ?? null }]).flatMap(({ file, passage }) => (file !== null && passage !== null && files.has(file) ? [{ file, passage }] : []))
  const numbers = upgradeId === null ? new Map<string, string>() : await store.passageNumbers(tx, upgradeId, places)
  const numberOf = (file: string, passage: number) => numbers.get(`${file} ${passage}`) ?? null
  const hosts = new Map(
    (
      await tx.named('specs.platform_upgrades.hosts')<{ id: string; provider: string; htmlUrl: string; connection: string | null }>`
        select r.id, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl", (select c.id from spec_project_repositories c where c.org_id = r.org_id and c.project_id = ${projectId} and c.git_repository_id = r.id limit 1) as connection
        from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and r.id = any(${uuidArray([...new Set(rows.map((r) => r.repositoryId))])}::uuid[])`
    ).map((h) => [h.id, h]),
  )
  const read = new Map(repositories.map((r) => [r.gitRepositoryId, r]))
  return rows.map((o) => {
    const host = hosts.get(o.repositoryId) ?? { provider: null, htmlUrl: null, connection: null }
    const commit = read.get(o.repositoryId)?.commitSha ?? null
    // the first line stands for a file: a component is not a place in it
    const url = (path: string, line = 1) => codeLinesUrl(host, { path, lineFrom: line, lineTo: line, commit })
    const f = o.finding
    const names = (f?.names ?? []).flatMap((n): NotedName[] => (n.file !== null && files.has(n.file) ? [{ name: n.name, goes: n.goes, fileId: n.file, passage: numberOf(n.file, n.passage) }] : []))
    return {
      id: o.id, platform: o.platform, type: o.type, name: o.name, class: o.class, way: o.way, risk: risks.get(`${o.platform} ${o.way}`) ?? 'medium', of: o.of, at: o.at,
      repositoryId: host.connection, repository: read.get(o.repositoryId)?.fullName ?? '',
      files: o.files.map((path) => ({ path, url: url(path) })), fileCount: o.fileCount,
      apiVersion: o.platform === 'salesforce' && o.apiVersion !== null ? { version: o.apiVersion, ...apiVersionState(o.apiVersion) } : null,
      calls: o.calls.map((c) => ({ ...c, ...apiVersionState(c.version), url: url(c.path, c.line) })),
      since: o.since,
      finding: f && {
        verdict: f.verdict, found: f.found, names, hiddenNames: f.names.length - names.length,
        said: f.said && f.saidAt && f.reason !== null ? { verdict: f.said, reason: f.reason, by: person(f.saidBy), agent: f.agent, from: f.saidFile !== null && f.saidPassage !== null && files.has(f.saidFile) ? { fileId: f.saidFile, passage: numberOf(f.saidFile, f.saidPassage) } : null, at: f.saidAt.toISOString(), outdated: f.outdated } : null,
      },
    }
  })
}

const cursorOf = (r: store.ObjectRow): string => Buffer.from(JSON.stringify([r.rank, r.name, r.id]), 'utf8').toString('base64url')
function readCursor(cursor: string | undefined): store.ObjectCursor | null {
  if (cursor === undefined) return null
  try {
    const [rank, name, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof rank === 'number' && Number.isInteger(rank) && Math.abs(rank) < 100 && typeof name === 'string' && !name.includes('\0') && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return { rank, name, id }
  } catch {
    // said below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export async function objectsOf(tx: OrgTx, projectId: string, q: store.ObjectFilters & { upgradeId?: string | undefined; limit: number; cursor?: string | undefined }, v: Pick<Viewer, 'reader'>): Promise<PlatformObjects> {
  const { upgradeId, limit, cursor, ...filters } = q
  const after = readCursor(cursor)
  if (upgradeId === undefined && (filters.list || filters.since || filters.outdated)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.upgradeId', message: 'is needed for these filters' }] })
  const upgrade = upgradeId === undefined ? null : await requireUpgrade(tx, projectId, upgradeId)
  const newest = upgrade ? null : await store.newestInventory(tx, projectId)
  const of: store.ObjectsOf | null = upgrade ? await objectsOfUpgrade(tx, projectId, upgrade) : newest && { inventoryId: newest.id, platform: null, upgradeId: null, before: null }
  if (!of) return { items: [], total: 0, nextCursor: null }
  const risks = store.riskTable(await store.risksOf(tx, projectId))
  const { rows, total } = await store.readObjects(tx, of, risks, filters, { limit: limit + 1, after })
  const counted = after ? (await store.readObjects(tx, of, risks, filters, { limit: 0, after: null })).total : total
  const page = rows.slice(0, limit)
  const shown = filters.since === 'gone' && of.before ? of.before.inventoryId : of.inventoryId
  const inventory = newest ?? (await store.inventoriesById(tx, projectId, [shown])).get(shown)
  return { items: await objectsJson(tx, projectId, upgrade?.id ?? null, page, risks, inventory?.repositories ?? [], v), total: counted, nextCursor: rows.length > limit ? cursorOf(page.at(-1)!) : null }
}

/** One component of an upgrade, after somebody spoke of it. */
async function objectOf(tx: OrgTx, projectId: string, upgradeId: string, objectId: string, v: Pick<Viewer, 'reader'>): Promise<PlatformObjectJson | null> {
  const { items } = await objectsOf(tx, projectId, { upgradeId, ids: [objectId], limit: 1 }, v)
  return items[0] ?? null
}

/**
 * What somebody says of components. The agent says it for a person, and only `touched` or `maybe`; it does not say anything of a
 * component that a person spoke of, unless that is outdated. Answers which it left alone.
 */
export async function sayOf(
  tx: OrgTx,
  env: UpgradesEnv,
  actor: SpecsChangeActor,
  projectId: string,
  upgradeId: string,
  says: ReadonlyArray<SetPlatformFindingBody & { from?: { fileId: string; passage: number } }>,
  agent: boolean,
): Promise<{ left: string[] }> {
  const row = await requireOpen(tx, projectId, upgradeId)
  await store.lockUpgrade(tx, projectId, upgradeId)
  if (row.inventoryId === null) throw new ApiError('conflict', undefined, { details: { reason: 'not_compared' } })
  const of: store.ObjectsOf = { inventoryId: row.inventoryId, platform: row.platform, upgradeId, before: null }
  const { rows } = await store.readObjects(tx, of, store.riskTable([]), { ids: says.map((s) => s.objectId) }, { limit: says.length, after: null })
  const byId = new Map(rows.map((r) => [r.id, r]))
  // the inventory was made again since the page was opened: its components have other ids
  const gone = says.filter((s) => !byId.has(s.objectId))
  if (gone.length > 0) throw new ApiError('conflict', undefined, { details: { reason: 'inventory_changed', objects: gone.map((s) => s.objectId) } })
  const at = new Date(env.specs.now())
  const left: string[] = []
  const written: store.FindingRow[] = []
  for (const { objectId, say, was, from } of says) {
    const o = byId.get(objectId)!
    const f = o.finding ?? { repositoryId: o.repositoryId, key: o.key, verdict: null, found: null, names: [], said: null, reason: null, saidBy: null, agent: false, saidAt: null, saidAbout: null, saidFile: null, saidPassage: null, outdated: false, isThere: true }
    if (agent && f.said && !f.agent && !f.outdated) {
      left.push(objectId)
      continue
    }
    // what the agent said gives way to a person, who need not have seen it
    if (f.said && !f.agent) refuseOverwriting<{ say: { verdict: string; reason: string | null } | null }>({ say: { verdict: f.said, reason: f.reason } }, { say }, was === undefined ? undefined : { say: was })
    const said = say
      ? { said: say.verdict, reason: say.reason, saidBy: actor.userId, agent, saidAt: at, saidAbout: aboutOf(o.print, f.names), saidFile: from?.fileId ?? null, saidPassage: from?.passage ?? null }
      : { said: null, reason: null, saidBy: null, agent: false, saidAt: null, saidAbout: null, saidFile: null, saidPassage: null }
    written.push({ ...f, ...said, outdated: false, isThere: true, verdict: verdictOf(f.found, say ? { verdict: say.verdict, agent, outdated: false } : null) })
  }
  await store.writeFindings(tx, projectId, upgradeId, written)
  if (written.length > 0) await record(tx, env.specs, actor, projectId, { verb: 'specs.platform_upgrade.checked', objectType: 'platform_upgrade', objectId: upgradeId, data: { platform: row.platform, components: written.length } })
  return { left }
}

export async function sayOfOne(tx: OrgTx, env: UpgradesEnv, actor: SpecsChangeActor, projectId: string, upgradeId: string, body: SetPlatformFindingBody, v: Pick<Viewer, 'reader'>): Promise<PlatformObjectJson> {
  await sayOf(tx, env, actor, projectId, upgradeId, [body], false)
  const object = await objectOf(tx, projectId, upgradeId, body.objectId, v)
  if (!object) throw new ApiError('not_found')
  return object
}

// ── what is written down ────────────────────────────────────────────────────

/** That something is read is written down when it is asked for: other pages read then, and wait for the job by themselves. */
type PlatformVerb = 'specs.platform_inventory.asked' | 'specs.platform_upgrade.created' | 'specs.platform_upgrade.changed' | 'specs.platform_upgrade.deleted' | 'specs.platform_upgrade.checked' | 'specs.platform_risk.changed'

async function record(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  projectId: string,
  e: { verb: PlatformVerb; objectType: 'platform_upgrade' | 'spec_project'; objectId: string; data: { platform?: Platform; way?: string; risk?: string; files?: number; components?: number } },
): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId, ...e, eventType: 'platform_upgrades.changed', ...eventActor(actor), data: { project_id: projectId, ...e.data }, meta: actor.meta } as Parameters<typeof recordSpecsEvent>[2])
}
