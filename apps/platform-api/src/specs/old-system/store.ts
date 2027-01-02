/**
 * OLD-1: the rows of `old_systems` and `old_system_repositories`, and the counts of a system's steps that no other module
 * has a query for. Whoever changes a system, or starts one of its steps by itself, holds its row.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { OldSystemAutoError, OldSystemNumbers, RecoveryRunKind } from '@nexgile/platform-client'
import { HOLDS } from '../rule-certainty.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface SystemRow {
  id: string
  projectId: string
  name: string
  handbookId: string | null
  /** What the steps that start by themselves may cost since `autoAt`; null: none starts by itself. */
  autoBudgetUsd: number | null
  /** What all steps had cost when that was looked at last, and what they cost since `autoAt`. */
  autoTotalUsd: number
  autoSpentUsd: number
  autoBy: string | null
  autoAt: Date | null
  autoError: OldSystemAutoError | null
  createdBy: string | null
  createdAt: Date
}

/**
 * What the paid steps cost since somebody allowed them, looked at again: `paidUsd` is what they cost in all (`spentOn`). What a
 * sorting that is deleted later had cost stays in it.
 */
export const spentSince = ({ autoTotalUsd, autoSpentUsd }: Pick<SystemRow, 'autoTotalUsd' | 'autoSpentUsd'>, paidUsd: number): Pick<SystemRow, 'autoTotalUsd' | 'autoSpentUsd'> => ({
  autoTotalUsd: paidUsd,
  autoSpentUsd: Math.round((autoSpentUsd + Math.max(0, paidUsd - autoTotalUsd)) * 1e6) / 1e6,
})

const SYSTEM = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", name, handbook_id as "handbookId", auto_budget_usd::float8 as "autoBudgetUsd", auto_total_usd::float8 as "autoTotalUsd", auto_spent_usd::float8 as "autoSpentUsd",
  auto_by as "autoBy", auto_at as "autoAt", auto_error as "autoError", created_by as "createdBy", created_at as "createdAt"`

/** By name. */
export async function listSystems(tx: OrgTx, projectId: string): Promise<SystemRow[]> {
  return tx.named('specs.old_system.list')<SystemRow>`
    select ${SYSTEM(tx)} from old_systems where org_id = ${tx.orgId} and project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`name`)}, created_at, id`
}

/** A system by its id; `projectId` absent: of any project (a job). */
export async function readSystem(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<SystemRow | null> {
  const [row] = await tx.named('specs.old_system.read')<SystemRow>`
    select ${SYSTEM(tx)} from old_systems where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** The systems of a project whose steps start by themselves. */
export async function systemsOnTheirOwn(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('specs.old_system.on_their_own')<{ id: string }>`
    select id from old_systems where org_id = ${tx.orgId} and project_id = ${projectId} and auto_budget_usd is not null order by id`
  return rows.map((r) => r.id)
}

/** The systems of all organisations whose steps start by themselves and could, by id; none of an archived project. System transactions only. */
export async function allOnTheirOwn(tx: Tx, after: string | null, most: number): Promise<Array<{ orgId: string; id: string }>> {
  return tx.named('specs.old_system.all_on_their_own')<{ orgId: string; id: string }>`
    select s.org_id::text as "orgId", s.id::text as id from old_systems s join spec_projects p on p.org_id = s.org_id and p.id = s.project_id and p.archived_at is null
    where s.auto_budget_usd is not null and s.auto_error is null and (${after}::uuid is null or s.id > ${after}::uuid) order by s.id limit ${most}`
}

/** Somebody writes in a feature of the project now, or did a moment ago: what it says is not said yet. */
export async function isWriting(tx: OrgTx, projectId: string, since: Date): Promise<boolean> {
  const rows = await tx.named('specs.old_system.is_writing')`
    select 1 from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null and text_changed_at > ${since} limit 1`
  return rows.length > 0
}

/** One change of the systems of a project at a time: two people at once would make one more than a project has. */
export async function lockSystems(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.old_system.lock')`select pg_advisory_xact_lock(hashtextextended(${`old-systems:${projectId}`}, 0))`
}

export async function insertSystem(tx: OrgTx, s: Pick<SystemRow, 'id' | 'projectId' | 'name'> & { createdBy: string; at: Date }): Promise<void> {
  await tx.named('specs.old_system.insert')`
    insert into old_systems (id, org_id, project_id, name, created_by, created_at, updated_at) values (${s.id}, ${tx.orgId}, ${s.projectId}, ${s.name}, ${s.createdBy}, ${s.at}, ${s.at})`
}

export async function writeSystem(tx: OrgTx, s: SystemRow, at: Date): Promise<void> {
  await tx.named('specs.old_system.update')`
    update old_systems set name = ${s.name}, handbook_id = ${s.handbookId}, auto_budget_usd = ${s.autoBudgetUsd}, auto_total_usd = ${s.autoTotalUsd}, auto_spent_usd = ${s.autoSpentUsd},
      auto_by = ${s.autoBy}, auto_at = ${s.autoAt}, auto_error = ${s.autoError}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${s.id}`
}

export async function deleteSystemRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.old_system.delete')`delete from old_systems where org_id = ${tx.orgId} and id = ${id}`
}

// ---- its repositories ----

export interface SystemRepository {
  /** The project's connection. */
  id: string
  fullName: string
}

export async function repositoriesOf(tx: OrgTx, systemId: string): Promise<SystemRepository[]> {
  return tx.named('specs.old_system.repositories')<SystemRepository>`
    select c.id, r.full_name as "fullName" from old_system_repositories x join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where x.org_id = ${tx.orgId} and x.system_id = ${systemId} order by ${nameOrder(tx, tx.fragment`r.full_name`)}, c.id`
}

/** Connected repositories in no system, without the project's forks: those are described by the documents of what they were made from (RPO-15). */
export async function freeRepositories(tx: OrgTx, projectId: string): Promise<SystemRepository[]> {
  return tx.named('specs.old_system.free_repositories')<SystemRepository>`
    select c.id, r.full_name as "fullName" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null
      and not exists (select 1 from old_system_repositories x where x.org_id = c.org_id and x.repository_id = c.id)
      and not exists (select 1 from project_forks f where f.org_id = c.org_id and f.repository_id = c.id)
    order by ${nameOrder(tx, tx.fragment`r.full_name`)}, c.id`
}

/** WHL-6: the old system that a connected repository of the project is one of. */
export async function systemsByRepository(tx: OrgTx, projectId: string): Promise<Map<string, { id: string; name: string }>> {
  const rows = await tx.named('specs.old_system.by_repository')<{ repositoryId: string; id: string; name: string }>`
    select x.repository_id as "repositoryId", s.id, s.name from old_systems s join old_system_repositories x on x.org_id = s.org_id and x.system_id = s.id
    where s.org_id = ${tx.orgId} and s.project_id = ${projectId}`
  return new Map(rows.map(({ repositoryId, id, name }) => [repositoryId, { id, name }]))
}

/** Which of these are connected to the project. */
export async function connectedAmong(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Set<string>> {
  const rows = await tx.named('specs.old_system.connected')<{ id: string }>`
    select c.id from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and r.removed_at is null and c.id = any(${uuidArray(ids)}::uuid[])`
  return new Set(rows.map((r) => r.id))
}

/** Another system that already has one of these. */
export async function systemWithRepository(tx: OrgTx, ids: readonly string[], except: string | null): Promise<string | null> {
  const [row] = await tx.named('specs.old_system.of_repository')<{ id: string }>`
    select system_id as id from old_system_repositories where org_id = ${tx.orgId} and repository_id = any(${uuidArray(ids)}::uuid[]) and system_id is distinct from ${except}::uuid order by created_at, id limit 1`
  return row?.id ?? null
}

/** The system has these repositories and no others. */
export async function setRepositories(tx: OrgTx, system: Pick<SystemRow, 'id' | 'projectId'>, ids: readonly string[], at: Date): Promise<void> {
  await tx.named('specs.old_system.repositories_remove')`
    delete from old_system_repositories where org_id = ${tx.orgId} and system_id = ${system.id} and repository_id <> all(${uuidArray(ids)}::uuid[])`
  await tx.named('specs.old_system.repositories_add')`
    insert into old_system_repositories (id, org_id, project_id, system_id, repository_id, created_at)
    select w.id, ${tx.orgId}, ${system.projectId}, ${system.id}, w.repository, ${at} from jsonb_to_recordset((${{ v: ids.map((repository) => ({ id: Bun.randomUUIDv7(), repository })) }}::jsonb) -> 'v') as w(id uuid, repository uuid)
    on conflict (org_id, repository_id) do nothing`
}

// ---- what its steps made ----

/**
 * The features of a system: the live ones that a rule or a recovery run took from its code. `all`: the system is the whole
 * project, and every live feature is one of its own, also one that names no code.
 */
export async function featuresOf(tx: OrgTx, projectId: string, repositoryIds: readonly string[], all: boolean): Promise<string[]> {
  const rows = await tx.named('specs.old_system.features')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
      and (${all} or d.id in (
        select s.document_id from requirement_source_code x join requirement_sources s on s.org_id = x.org_id and s.id = x.source_id and s.kind = 'code' and s.removed_at is null and s.activated_at is not null
          where x.org_id = ${tx.orgId} and x.repository_id = any(${uuidArray(repositoryIds)}::uuid[])
        union
        select r.document_id from recovery_documents r join recovery_areas a on a.org_id = r.org_id and a.id = r.area_id
          where r.org_id = ${tx.orgId} and r.document_id is not null and a.repository_id = any(${uuidArray(repositoryIds)}::uuid[])
      ))`
  return rows.map((r) => r.id)
}

/** How many rules are in the text of these features (read up to it by the caller), and which of them have some. */
export async function countRulesOf(tx: OrgTx, documentIds: readonly string[]): Promise<{ rules: number; withRules: string[] }> {
  const rows = await tx.named('specs.old_system.rules')<{ id: string; rules: number }>`
    select document_id as id, count(*)::int as rules from feature_rules
    where org_id = ${tx.orgId} and document_id = any(${uuidArray(documentIds)}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} group by document_id`
  return { rules: rows.reduce((n, r) => n + r.rules, 0), withRules: rows.map((r) => r.id) }
}

/** What the code of these repositories is made of, by language, as it was cut into pieces (OLD-2). */
export async function filesByLanguage(tx: OrgTx, repositoryIds: readonly string[]): Promise<Array<{ language: string; files: number; lines: number; programs: number; jobs: number }>> {
  return tx.named('specs.old_system.languages')<{ language: string; files: number; lines: number; programs: number; jobs: number }>`
    select coalesce(f.language, '') as language, count(*)::int as files, coalesce(sum(f.code_lines), 0)::int as lines,
      count(*) filter (where f.unit = 'program')::int as programs, count(*) filter (where f.unit = 'job')::int as jobs
    from code_sort_repositories x join code_sort_files f on f.org_id = x.org_id and f.sort_repository_id = x.id
    where x.org_id = ${tx.orgId} and x.repository_id = any(${uuidArray(repositoryIds)}::uuid[]) and f.reason is null
    group by 1 order by 3 desc, 1`
}

/** What the newest second look at each of these features said, added up, and how many of them have one or are being read. */
export async function secondLooks(tx: OrgTx, documentIds: readonly string[]): Promise<{ looked: number; running: number; same: number; different: number; onlyDocument: number; onlyCode: number; costUsd: number }> {
  const [row] = await tx.named('specs.old_system.second_looks')<{ looked: number; running: number; same: number; different: number; onlyDocument: number; onlyCode: number; costUsd: number }>`
    with looks as materialized (
      select j.id, j.document_id, j.status, j.created_at, j.cost_usd, j.result -> 'counts' as counts, j.status = 'succeeded' and j.result ? 'pairs' as has_result
      from agent_jobs j where j.org_id = ${tx.orgId} and j.kind = 'feature_second_look' and j.document_id = any(${uuidArray(documentIds)}::uuid[])
    ), newest as (
      select distinct on (document_id) document_id, counts from looks where has_result order by document_id, created_at desc, id desc
    )
    select (select count(*) from newest)::int as looked,
      (select count(distinct document_id) from looks where status not in ('succeeded', 'failed', 'canceled', 'refused'))::int as running,
      (select coalesce(sum((counts ->> 'same')::int), 0) from newest)::int as same, (select coalesce(sum((counts ->> 'different')::int), 0) from newest)::int as different,
      (select coalesce(sum((counts ->> 'onlyFirst')::int), 0) from newest)::int as "onlyDocument", (select coalesce(sum((counts ->> 'onlySecond')::int), 0) from newest)::int as "onlyCode",
      (select coalesce(sum(cost_usd), 0) from looks)::float8 as "costUsd"`
  return row!
}

/** What the sortings and recovery runs of these repositories, and the comparison, cost until now, those that ended included. */
export async function spentOn(tx: OrgTx, projectId: string, repositoryIds: readonly string[], handbookId: string | null): Promise<number> {
  const [row] = await tx.named('specs.old_system.spent')<{ usd: number }>`
    select ((select coalesce(sum(s.spent_usd), 0) from code_sorts s where s.org_id = ${tx.orgId} and s.id in (select x.sort_id from code_sort_repositories x where x.org_id = ${tx.orgId} and x.repository_id = any(${uuidArray(repositoryIds)}::uuid[])))
      + (select coalesce(sum(r.spent_usd), 0) from recovery_runs r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and (r.repository_ids is null or r.repository_ids && ${uuidArray(repositoryIds)}::uuid[]))
      + (select coalesce(sum(p.spent_usd), 0) from old_spec_plans p where p.org_id = ${tx.orgId} and p.id = ${handbookId}::uuid))::float8 as usd`
  return row!.usd
}

/** The newest recovery run that writes the documents of one of these repositories, or (OLD-3) that checks rules: these are of the whole project. */
export async function newestRunId(tx: OrgTx, projectId: string, repositoryIds: readonly string[], kind: RecoveryRunKind = 'write'): Promise<string | null> {
  const [row] = await tx.named('specs.old_system.newest_run')<{ id: string }>`
    select id from recovery_runs where org_id = ${tx.orgId} and project_id = ${projectId} and kind = ${kind} and (repository_ids is null or repository_ids && ${uuidArray(repositoryIds)}::uuid[]) order by created_at desc, id desc limit 1`
  return row?.id ?? null
}

/**
 * Whether another run wrote documents of these repositories before this one, or was discarded. The steps plan only the first one, so
 * a person planned this one. One whose files could not be put into areas counts for nothing: another one takes its place.
 */
export async function hasEarlierRun(tx: OrgTx, projectId: string, repositoryIds: readonly string[], run: { id: string }): Promise<boolean> {
  const [row] = await tx.named('specs.old_system.earlier_run')<{ id: string }>`
    select r.id from recovery_runs r join recovery_runs t on t.org_id = r.org_id and t.id = ${run.id}
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.kind = 'write' and r.state <> 'failed' and (r.repository_ids is null or r.repository_ids && ${uuidArray(repositoryIds)}::uuid[])
      and (r.created_at, r.id) < (t.created_at, t.id) limit 1`
  return row !== undefined
}

/** What a document of a run still holds as suggestions, of the answer that it was created from. */
const NOT_ACCEPTED = (tx: OrgTx) => tx.fragment`
  exists (select 1 from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.document_id and s.status = 'pending' and s.source = 'agent' and s.source_ref->>'agentChatMessageId' = d.message_id::text)`

/** The names of features, by their id. */
export async function namesOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, { name: string; title: string }>> {
  if (documentIds.length === 0) return new Map()
  const features = await tx.named('specs.old_system.places')<{ id: string; name: string; title: string }>`
    select id, name, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(documentIds)])}::uuid[])`
  return new Map(features.map((f) => [f.id, f]))
}

/** Rules by the feature in which a page finds them. */
export async function placesOf(tx: OrgTx, rules: ReadonlyArray<{ documentId: string; anchor: string }>): Promise<Array<{ name: string; title: string; anchor: string }>> {
  const of = await namesOf(tx, rules.map((r) => r.documentId))
  return rules.flatMap(({ documentId, anchor }) => (of.has(documentId) ? [{ name: of.get(documentId)!.name, title: of.get(documentId)!.title, anchor }] : []))
}

/** The documents that people created of a run, and that still hold the agent's text as suggestions: how many, and the first in the order of the review bar. */
export async function textsToAccept(tx: OrgTx, runId: string | null): Promise<Pick<OldSystemNumbers<'write'>, 'toAccept' | 'firstToAccept'>> {
  const [row] = await tx.named('specs.old_system.to_accept')<{ kind: 'feature' | 'system_design'; name: string; documents: number }>`
    select d.kind, own.name, count(*) over ()::int as documents
    from recovery_documents d join spec_documents own on own.org_id = d.org_id and own.id = d.document_id and own.deleted_at is null and own.retired_at is null
    where d.org_id = ${tx.orgId} and d.run_id = ${runId}::uuid and d.kind <> 'product' and ${NOT_ACCEPTED(tx)}
    order by case d.kind when 'feature' then 0 else 1 end, own.name collate "C", own.id limit 1`
  return { toAccept: row?.documents ?? 0, firstToAccept: row ? { kind: row.kind, name: row.name } : null }
}

/**
 * The rules in documents of a run that nobody created yet, or whose text still waits to be accepted: they are not among the rules of the
 * features. A run has them counted when its rules are checked beside their code (OLD-3); without that nobody knows them.
 */
export async function rulesWaiting(tx: OrgTx, runId: string | null): Promise<number> {
  const [row] = await tx.named('specs.old_system.rules_waiting')<{ rules: number }>`
    select coalesce(sum(greatest(0, n.proposed - n.accepted)), 0)::int as rules
    from recovery_documents d left join spec_documents own on own.org_id = d.org_id and own.id = d.document_id and own.deleted_at is null and own.retired_at is null
      cross join lateral (
        select (select count(*) from rule_verdicts v where v.recovery_document_id = d.id) as proposed,
          (select count(*) from feature_rules r where r.org_id = d.org_id and r.document_id = own.id and r.gone_at is null and ${HOLDS(tx, tx.fragment`r`)}) as accepted) n
    where d.org_id = ${tx.orgId} and d.run_id = ${runId}::uuid and (d.document_id is null or (own.id is not null and ${NOT_ACCEPTED(tx)}))`
  return row!.rules
}

/** Whether somebody still has to accept text in a document of a recovery run of the project, or the words that a check found for a rule (OLD-3). */
export async function hasTextToAccept(tx: OrgTx, projectId: string): Promise<boolean> {
  const rows = await tx.named('specs.old_system.has_to_accept')`
    select 1 from recovery_documents d join recovery_runs r on r.org_id = d.org_id and r.id = d.run_id
    where d.org_id = ${tx.orgId} and r.project_id = ${projectId} and d.document_id is not null and ${NOT_ACCEPTED(tx)}
    union all
    select 1 from rule_verdicts v join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and s.status = 'pending' where v.org_id = ${tx.orgId} and v.project_id = ${projectId}
    limit 1`
  return rows.length > 0
}

/** The sortings that have these repositories. */
export async function sortsWith(tx: OrgTx, repositoryIds: readonly string[]): Promise<string[]> {
  const rows = await tx.named('specs.old_system.sorts')<{ id: string }>`
    select distinct sort_id as id from code_sort_repositories where org_id = ${tx.orgId} and repository_id = any(${uuidArray(repositoryIds)}::uuid[]) order by 1`
  return rows.map((r) => r.id)
}
