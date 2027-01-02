/** The rows of who calls an API (IMP-4, migration `api_callers`): looks in code, imported logs, callers added by hand and plans. */
import type { OrgTx } from '@nexgile/db'
import type { ApiCallWay, ApiLogColumns, ApiLookMissing } from '@nexgile/platform-client'
import { API_CALLER_LIMITS } from '@nexgile/platform-client'
import type { LoggedCaller } from './log-rows.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** The kill switch. Here, where nothing else is loaded with it: the approvals ask for it too. */
export const API_CALLERS_FLAG = 'specs.api_callers'

const L = API_CALLER_LIMITS

/** A contract as the project's API: contracts with the same file name are of one API. */
export interface ApiContract {
  documentId: string
  specId: string
  projectId: string
  name: string
}

export async function apiContract(tx: OrgTx, documentId: string): Promise<ApiContract | null> {
  const [row] = await tx.named('specs.api_callers.contract')<ApiContract>`
    select d.id as "documentId", d.spec_id as "specId", d.project_id as "projectId", d.name from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null`
  return row ?? null
}

export async function findApi(tx: OrgTx, contract: Pick<ApiContract, 'projectId' | 'name'>): Promise<string | null> {
  const [row] = await tx.named('specs.api_callers.api')<{ id: string }>`
    select id from spec_apis where org_id = ${tx.orgId} and project_id = ${contract.projectId} and name = lower(${contract.name})`
  return row?.id ?? null
}

/** The API of a contract, with its row held, so that changes of one API wait for one another. */
export async function holdApi(tx: OrgTx, contract: Pick<ApiContract, 'projectId' | 'name'>, at: Date): Promise<string> {
  const [row] = await tx.named('specs.api_callers.hold_api')<{ id: string }>`
    insert into spec_apis (id, org_id, project_id, name, created_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${contract.projectId}, lower(${contract.name}), ${at})
    on conflict (org_id, project_id, name) do update set name = excluded.name returning id`
  return row!.id
}

/** A contract has another file name now: what is known of its callers goes with it, unless another contract still has the old one. */
export async function apiRenamed(tx: OrgTx, projectId: string, from: string, to: string): Promise<void> {
  if (from.toLowerCase() === to.toLowerCase()) return
  await tx.named('specs.api_callers.rename_api')`
    update spec_apis a set name = lower(${to}) where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.name = lower(${from})
      and not exists (select 1 from spec_documents d where d.org_id = a.org_id and d.project_id = a.project_id and d.kind = 'contract' and d.deleted_at is null and lower(d.name) = a.name)
      and not exists (select 1 from spec_apis b where b.org_id = a.org_id and b.project_id = a.project_id and b.name = lower(${to}))`
}

/** What is known of an API goes when no contract has its name any more, also none that was deleted and not yet removed. */
export async function forgetApis(tx: OrgTx): Promise<number> {
  const gone = await tx.named('specs.api_callers.forget')`
    delete from spec_apis a where a.org_id = ${tx.orgId}
      and not exists (select 1 from spec_documents d where d.org_id = a.org_id and d.project_id = a.project_id and d.kind = 'contract' and lower(d.name) = a.name) returning a.id`
  return gone.length
}

// ---- looks in code ----

export interface StoredCall {
  /** `GET /orders/{}`. */
  route: string
  file: string
  line: number
  routine: string | null
  how: ApiCallWay
  isSure: boolean
  through: { key: string; file: string | null; line: number | null } | null
  isTest: boolean
  /** Places in `readers`. */
  readers: number[]
}
export interface StoredReader {
  file: string
  names: Array<{ name: string; line: number }>
}
export type LookMissing = Array<{ reason: ApiLookMissing; repository: string | null }>
export interface LookRow {
  id: string
  apiId: string
  status: 'queued' | 'waiting' | 'done' | 'failed'
  askedBy: string | null
  askedByName: string | null
  askedAt: Date
  finishedAt: Date | null
  wake: boolean
  surfaceKey: string | null
  missing: LookMissing
}
export interface LookRepository {
  gitRepositoryId: string
  fullName: string
  commit: string
  readAt: Date
  files: number
  isCut: boolean
  calls: StoredCall[]
  readers: StoredReader[]
  more: number
  /** The keys of the routes that its code was searched for; null for a search of before this was kept. */
  asked: string[] | null
}

const LOOK = (tx: OrgTx) => tx.fragment`
  l.id, l.api_id as "apiId", l.status, l.asked_by as "askedBy", (select left(u.display_name, 200) from users u where u.id = l.asked_by) as "askedByName", l.asked_at as "askedAt",
  l.finished_at as "finishedAt", l.wake, l.surface_key as "surfaceKey", l.missing`

/** The newest look that is done, the one under way, and when the last one failed if nothing came after it. */
export async function looksOf(tx: OrgTx, apiId: string): Promise<{ done: LookRow | null; open: LookRow | null; failedAt: Date | null }> {
  const rows = await tx.named('specs.api_callers.looks')<LookRow>`select ${LOOK(tx)} from spec_api_looks l where l.org_id = ${tx.orgId} and l.api_id = ${apiId} order by l.asked_at desc, l.id desc`
  return {
    done: rows.find((r) => r.status === 'done') ?? null,
    open: rows.find((r) => r.status === 'queued' || r.status === 'waiting') ?? null,
    failedAt: rows[0]?.status === 'failed' ? rows[0].finishedAt : null,
  }
}

export async function repositoriesOf(tx: OrgTx, lookId: string): Promise<LookRepository[]> {
  return tx.named('specs.api_callers.look_repositories')<LookRepository>`
    select git_repository_id as "gitRepositoryId", full_name as "fullName", commit_sha as commit, read_at as "readAt", files, is_cut as "isCut", calls, readers, more, asked
    from spec_api_look_repositories where org_id = ${tx.orgId} and look_id = ${lookId} order by ${nameOrder(tx, tx.fragment`full_name`)}, git_repository_id`
}

export async function insertLook(tx: OrgTx, l: { id: string; apiId: string; askedBy: string; at: Date; wake: boolean }): Promise<void> {
  await tx.named('specs.api_callers.ask')`
    insert into spec_api_looks (id, org_id, api_id, status, asked_by, asked_at, wake) values (${l.id}, ${tx.orgId}, ${l.apiId}, 'queued', ${l.askedBy}, ${l.at}, ${l.wake})`
}

/** The look that a job works on, held; null when nobody waits for it any more. */
export async function openLook(tx: OrgTx, id: string): Promise<(LookRow & { projectId: string; name: string }) | null> {
  const [row] = await tx.named('specs.api_callers.open_look')<LookRow & { projectId: string; name: string }>`
    select ${LOOK(tx)}, a.project_id as "projectId", a.name from spec_api_looks l join spec_apis a on a.org_id = l.org_id and a.id = l.api_id
    where l.org_id = ${tx.orgId} and l.id = ${id} and l.status in ('queued', 'waiting') for no key update of l`
  return row ?? null
}

export async function setLookStatus(tx: OrgTx, id: string, status: 'waiting' | 'failed', at: Date): Promise<void> {
  await tx.named('specs.api_callers.set_status')`
    update spec_api_looks set status = ${status}, finished_at = case when ${status} = 'failed' then ${at}::timestamptz end where org_id = ${tx.orgId} and id = ${id} and status in ('queued', 'waiting')`
}

/** Keeps what a look found. A repository that could not be read this time has what the last look found in it. */
export async function writeLook(tx: OrgTx, look: Pick<LookRow, 'id' | 'apiId'>, done: { at: Date; surfaceKey: string | null; missing: LookMissing; repositories: readonly Omit<LookRepository, 'readAt'>[]; unread: readonly string[] }): Promise<void> {
  await tx.named('specs.api_callers.write_look')`
    update spec_api_looks set status = 'done', finished_at = ${done.at}, surface_key = ${done.surfaceKey}, missing = (${{ missing: done.missing }}::jsonb) -> 'missing' where org_id = ${tx.orgId} and id = ${look.id}`
  for (const r of done.repositories) {
    await tx.named('specs.api_callers.write_repository')`
      insert into spec_api_look_repositories (org_id, look_id, git_repository_id, full_name, commit_sha, read_at, files, is_cut, calls, readers, more, asked)
      select ${tx.orgId}, ${look.id}, g.id, ${r.fullName}, ${r.commit}, ${done.at}, ${r.files}, ${r.isCut}, (${{ calls: r.calls, readers: r.readers }}::jsonb) -> 'calls', (${{ calls: r.calls, readers: r.readers }}::jsonb) -> 'readers', ${r.more},
             array(select jsonb_array_elements_text((${{ asked: r.asked ?? [] }}::jsonb) -> 'asked'))
      from repositories g where g.org_id = ${tx.orgId} and g.id = ${r.gitRepositoryId}`
  }
  if (done.unread.length > 0) {
    await tx.named('specs.api_callers.keep_repository')`
      insert into spec_api_look_repositories (org_id, look_id, git_repository_id, full_name, commit_sha, read_at, files, is_cut, calls, readers, more, asked)
      select k.org_id, ${look.id}, k.git_repository_id, k.full_name, k.commit_sha, k.read_at, k.files, k.is_cut, k.calls, k.readers, k.more, k.asked from spec_api_look_repositories k
      where k.org_id = ${tx.orgId} and k.git_repository_id in (select jsonb_array_elements_text((${{ ids: done.unread }}::jsonb) -> 'ids')::uuid)
        and k.look_id = (select l.id from spec_api_looks l where l.org_id = k.org_id and l.api_id = ${look.apiId} and l.status = 'done' and l.id <> ${look.id} order by l.finished_at desc, l.id desc limit 1)`
  }
  await tx.named('specs.api_callers.prune')`delete from spec_api_looks where org_id = ${tx.orgId} and api_id = ${look.apiId} and id <> ${look.id} and status in ('done', 'failed')`
}

// ---- logs ----

export interface LogRow {
  id: string
  name: string
  from: string
  to: string
  rows: number
  unmatched: number
  routes: number
  callers: number
  importedAt: Date
  importedByName: string | null
}

/** The newest first. */
export async function logsOf(tx: OrgTx, apiId: string): Promise<LogRow[]> {
  return tx.named('specs.api_callers.logs')<LogRow>`
    select l.id, l.name, l.covers_from::text as "from", l.covers_to::text as "to", l.row_count as rows, l.unmatched, l.imported_at as "importedAt",
      (select left(u.display_name, 200) from users u where u.id = l.imported_by) as "importedByName",
      (select count(distinct c.route_key)::int from spec_api_log_callers c where c.org_id = l.org_id and c.log_id = l.id) as routes,
      (select count(distinct c.caller)::int from spec_api_log_callers c where c.org_id = l.org_id and c.log_id = l.id) as callers
    from spec_api_logs l where l.org_id = ${tx.orgId} and l.api_id = ${apiId} order by l.imported_at desc, l.id desc`
}

export interface NewLog {
  id: string
  name: string
  from: string
  to: string
  rows: number
  unmatched: number
  mapping: ApiLogColumns
  importedBy: string
  at: Date
  callers: readonly LoggedCaller[]
}

/** The earlier imports of a log whose days all lie in these. */
export async function replacedLogs(tx: OrgTx, apiId: string, log: Pick<NewLog, 'name' | 'from' | 'to'>): Promise<string[]> {
  const rows = await tx.named('specs.api_callers.replaced_logs')<{ id: string }>`
    select id from spec_api_logs where org_id = ${tx.orgId} and api_id = ${apiId} and lower(name) = lower(${log.name}) and covers_from >= ${log.from}::date and covers_to <= ${log.to}::date`
  return rows.map((r) => r.id)
}

export async function deleteLogs(tx: OrgTx, apiId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  const gone = await tx.named('specs.api_callers.delete_logs')`
    delete from spec_api_logs where org_id = ${tx.orgId} and api_id = ${apiId} and id in (select jsonb_array_elements_text((${{ ids }}::jsonb) -> 'ids')::uuid) returning id`
  return gone.length
}

export async function insertLog(tx: OrgTx, apiId: string, log: NewLog): Promise<void> {
  await tx.named('specs.api_callers.insert_log')`
    insert into spec_api_logs (id, org_id, api_id, name, covers_from, covers_to, row_count, unmatched, mapping, imported_by, imported_at)
    values (${log.id}, ${tx.orgId}, ${apiId}, ${log.name}, ${log.from}::date, ${log.to}::date, ${log.rows}, ${log.unmatched}, ${log.mapping}::jsonb, ${log.importedBy}, ${log.at})`
  const rows = log.callers.map((c, i) => ({ i, r: c.route, c: c.caller, n: c.calls, d: c.lastSeen }))
  await tx.named('specs.api_callers.insert_log_callers')`
    insert into spec_api_log_callers (org_id, log_id, place, route_key, caller, calls, last_seen)
    select ${tx.orgId}, ${log.id}, v.i, v.r, v.c, v.n, v.d from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as v(i int, r text, c text, n bigint, d date)`
}

export interface LogCaller {
  route: string
  caller: string
  log: string
  calls: number | null
  lastSeen: string
}

/** Each caller of each route once for each log: the number of its newest import, and the last day of all of them. The last called first. */
export async function logCallers(tx: OrgTx, apiId: string): Promise<LogCaller[]> {
  return tx.named('specs.api_callers.log_callers')<LogCaller>`
    select route_key as route, min(caller) as caller, min(name) as log, (array_agg(calls order by covers_to desc, imported_at desc))[1]::float8 as calls, max(last_seen)::text as "lastSeen"
    from (select c.route_key, c.caller, c.calls, c.last_seen, l.name, l.covers_to, l.imported_at from spec_api_log_callers c join spec_api_logs l on l.org_id = c.org_id and l.id = c.log_id
      where l.org_id = ${tx.orgId} and l.api_id = ${apiId}) x
    group by route_key, lower(caller), lower(name) order by max(last_seen) desc, route_key, lower(min(caller)), lower(min(name))`
}

// ---- callers by hand ----

export interface HandCaller {
  id: string
  name: string
  contact: string
  note: string | null
  /** As the person chose them: `GET /orders/{id}`. */
  routes: string[]
  updatedAt: Date
  updatedByName: string | null
}

export async function handCallers(tx: OrgTx, apiId: string): Promise<HandCaller[]> {
  return tx.named('specs.api_callers.by_hand')<HandCaller>`
    select c.id, c.name, c.contact, c.note, c.routes, c.updated_at as "updatedAt", (select left(u.display_name, 200) from users u where u.id = c.updated_by) as "updatedByName"
    from spec_api_callers c where c.org_id = ${tx.orgId} and c.api_id = ${apiId} order by ${nameOrder(tx, tx.fragment`c.name`)}, c.id limit ${L.byHand}`
}

type Written = Pick<HandCaller, 'id' | 'name' | 'contact' | 'note' | 'routes'> & { by: string; at: Date }

/** False when another caller of the API has the name. */
export async function insertHandCaller(tx: OrgTx, apiId: string, c: Written): Promise<boolean> {
  const rows = await tx.named('specs.api_callers.insert_by_hand')`
    insert into spec_api_callers (id, org_id, api_id, name, contact, note, routes, created_by, created_at, updated_by, updated_at)
    values (${c.id}, ${tx.orgId}, ${apiId}, ${c.name}, ${c.contact}, ${c.note}, (${{ routes: c.routes }}::jsonb) -> 'routes', ${c.by}, ${c.at}, ${c.by}, ${c.at}) on conflict do nothing returning id`
  return rows.length > 0
}

/** `changed`: it is not the one of `seenAt` any more. */
export async function updateHandCaller(tx: OrgTx, apiId: string, c: Written, seenAt: string | null): Promise<'done' | 'gone' | 'changed' | 'name_taken'> {
  const [own] = await tx.named('specs.api_callers.lock_by_hand')<{ updatedAt: Date }>`select updated_at as "updatedAt" from spec_api_callers where org_id = ${tx.orgId} and api_id = ${apiId} and id = ${c.id} for update`
  if (!own) return 'gone'
  if (seenAt !== null && own.updatedAt.getTime() !== Date.parse(seenAt)) return 'changed'
  const [taken] = await tx.named('specs.api_callers.name_taken')`select 1 from spec_api_callers where org_id = ${tx.orgId} and api_id = ${apiId} and lower(name) = lower(${c.name}) and id <> ${c.id}`
  if (taken) return 'name_taken'
  await tx.named('specs.api_callers.update_by_hand')`
    update spec_api_callers set name = ${c.name}, contact = ${c.contact}, note = ${c.note}, routes = (${{ routes: c.routes }}::jsonb) -> 'routes', updated_by = ${c.by}, updated_at = ${c.at}
    where org_id = ${tx.orgId} and api_id = ${apiId} and id = ${c.id}`
  return 'done'
}

export async function deleteHandCaller(tx: OrgTx, apiId: string, id: string): Promise<boolean> {
  return (await tx.named('specs.api_callers.delete_by_hand')`delete from spec_api_callers where org_id = ${tx.orgId} and api_id = ${apiId} and id = ${id} returning id`).length > 0
}

// ---- plans ----

export interface PlanRow {
  documentId: string
  version: string
  due: string
  told: string[]
  note: string | null
  changeIds: string[]
  updatedAt: Date
  updatedByName: string | null
}

export async function plansOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, PlanRow>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('specs.api_callers.plans')<PlanRow>`
    select p.document_id as "documentId", p.version, p.due::text as due, p.told, p.note, p.change_ids as "changeIds", p.updated_at as "updatedAt", (select left(u.display_name, 200) from users u where u.id = p.updated_by) as "updatedByName"
    from spec_api_change_plans p where p.org_id = ${tx.orgId} and p.document_id in (select jsonb_array_elements_text((${{ ids: documentIds }}::jsonb) -> 'ids')::uuid)`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** False when the plan is not the one of `over` any more, null for none. Without `over` any plan is written over. */
export async function writePlan(tx: OrgTx, contract: Pick<ApiContract, 'documentId' | 'projectId'>, p: Pick<PlanRow, 'version' | 'due' | 'told' | 'note' | 'changeIds'> & { by: string; at: Date }, over?: Date | null): Promise<boolean> {
  const doc = { told: p.told, changeIds: p.changeIds }
  const rows = await tx.named('specs.api_callers.write_plan')`
    insert into spec_api_change_plans (org_id, document_id, project_id, version, due, told, note, change_ids, updated_by, updated_at)
    select ${tx.orgId}, ${contract.documentId}, ${contract.projectId}, ${p.version}, ${p.due}::date, v.doc -> 'told', ${p.note}, v.doc -> 'changeIds', ${p.by}, ${p.at} from (select ${doc}::jsonb as doc) v
    on conflict (org_id, document_id) do update set version = excluded.version, due = excluded.due, told = excluded.told, note = excluded.note, change_ids = excluded.change_ids, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      where ${over === undefined} or spec_api_change_plans.updated_at = ${over ?? null}::timestamptz
    returning document_id`
  return rows.length > 0
}

export async function deletePlan(tx: OrgTx, documentId: string): Promise<boolean> {
  return (await tx.named('specs.api_callers.delete_plan')`delete from spec_api_change_plans where org_id = ${tx.orgId} and document_id = ${documentId} returning document_id`).length > 0
}
