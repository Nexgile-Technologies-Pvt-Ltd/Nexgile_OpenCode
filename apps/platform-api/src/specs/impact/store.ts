/** The rows of `spec_impact_reports` and `spec_impact_repositories` (IMP-1, migrations 0246 and 0247), and which one an approval was given with. */
import type { OrgTx } from '@nexgile/db'
import type { ImpactCounts, ImpactMissingReason, ImpactName, ImpactOld, SpecPhase } from '@nexgile/platform-client'
import type { StoredGroup, StoredStart, TouchedFiles } from './join.ts'
import type { NexgileGroups } from './nexgile.ts'
import { deciderName } from '../decider-names.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export type StoredGroups = Record<'routes' | 'jobs' | 'code' | 'tests', StoredGroup> & NexgileGroups
export type Missing = Array<{ reason: ImpactMissingReason; repository: string | null }>

export interface AskedReport {
  id: string
  projectId: string
  specId: string
  status: 'queued' | 'waiting' | 'done' | 'failed'
  askedAt: Date
  askedBy: string | null
  askedByName: string | null
  finishedAt: Date | null
  wake: boolean
  names: ImpactName[]
}
export interface DoneReport extends AskedReport {
  finishedAt: Date
  starts: StoredStart[]
  groups: StoredGroups
  /** A report of before IMP-2 has no `rulesTestUnknown`. */
  counts: Omit<ImpactCounts, 'rulesWithoutTest' | 'rulesTestUnknown'> & { rulesWithoutTest: number; rulesTestUnknown?: number }
  missing: Missing
  startsKey: string
  designSha: string | null
}
export interface ReportRepository {
  gitRepositoryId: string
  fullName: string
  commit: string | null
  builtAt: Date
  commits: number
  changedFiles: number
  isRewritten: boolean
}

const ASKED = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.spec_id as "specId", r.status, r.asked_at as "askedAt", r.asked_by as "askedBy",
  (select left(u.display_name, 200) from users u where u.id = r.asked_by) as "askedByName", r.finished_at as "finishedAt", r.wake, r.names`

/** The newest report that is done, the one under way, and when the last one failed, if nothing came after it. */
export async function reportsOf(tx: OrgTx, specId: string): Promise<{ done: DoneReport | null; open: AskedReport | null; failedAt: Date | null }> {
  const rows = await tx.named('specs.impact.reports')<AskedReport>`
    select ${ASKED(tx)} from spec_impact_reports r where r.org_id = ${tx.orgId} and r.spec_id = ${specId} and (r.status in ('queued', 'waiting')
      or r.id in (select distinct on (l.status) l.id from spec_impact_reports l where l.org_id = ${tx.orgId} and l.spec_id = ${specId} and l.status in ('done', 'failed') and l.replaced_at is null order by l.status, l.asked_at desc, l.id desc))
    order by r.asked_at desc, r.id desc`
  const last = rows.find((r) => r.status === 'done')
  const failed = rows[0]?.status === 'failed' ? rows[0].finishedAt : null
  return { done: last ? await doneReport(tx, last.id) : null, open: rows.find((r) => r.status === 'queued' || r.status === 'waiting') ?? null, failedAt: failed }
}

export async function doneReport(tx: OrgTx, id: string): Promise<DoneReport | null> {
  const [row] = await tx.named('specs.impact.report')<DoneReport>`
    select ${ASKED(tx)}, r.starts, r.groups, r.counts, r.missing, r.starts_key as "startsKey", r.design_sha256 as "designSha"
    from spec_impact_reports r where r.org_id = ${tx.orgId} and r.id = ${id} and r.status = 'done'`
  // a report of before IMP-7 has no oddities
  return row ? { ...row, groups: { ...row.groups, oddities: row.groups.oddities ?? { total: 0, by: {}, entries: [] } } } : null
}

export async function repositoriesOf(tx: OrgTx, reportId: string): Promise<ReportRepository[]> {
  return tx.named('specs.impact.report_repositories')<ReportRepository>`
    select git_repository_id as "gitRepositoryId", full_name as "fullName", commit_sha as commit, built_at as "builtAt", commits, changed_files as "changedFiles", is_rewritten as "isRewritten"
    from spec_impact_repositories where org_id = ${tx.orgId} and report_id = ${reportId} order by ${nameOrder(tx, tx.fragment`full_name`)}, git_repository_id`
}

/** The report an approval was given with (`spec_impact_approvals`). */
export interface KeptReport {
  approvalId: string
  reportId: string
  phase: SpecPhase
  at: Date
  byName: string | null
  /** Entries that were open then, of those whoever gave it may open. */
  open: number
  old: ImpactOld | null
}

export async function keptWith(tx: OrgTx, specId: string, approvalId: string): Promise<KeptReport | null> {
  const [row] = await tx.named('specs.impact.kept')<KeptReport>`
    select a.id as "approvalId", k.report_id as "reportId", a.phase, a.created_at as at, ${deciderName(tx, tx.fragment`coalesce(a.signed_name, u.display_name)`, tx.fragment`a.user_id`)} as "byName", k.open_entries as open, k.old
    from spec_impact_approvals k join spec_phase_approvals a on a.id = k.approval_id and a.org_id = k.org_id left join users u on u.id = a.user_id
    where k.org_id = ${tx.orgId} and k.approval_id = ${approvalId} and a.spec_id = ${specId}`
  return row ?? null
}

/**
 * The spec of a report, locked when its design was never read: reading it writes that down there (`readDesignFiles`). Before the report, as whoever asks for
 * another one takes the two: the other way round each waits for the other.
 */
export async function holdUnreadSpecOf(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.impact.unread_spec')`
    select 1 from specs where org_id = ${tx.orgId} and id = (select spec_id from spec_impact_reports where org_id = ${tx.orgId} and id = ${id}) and design_files_at is null for no key update`
}

/** The report a job works on, locked; null when it is no longer asked for. */
export async function openReport(tx: OrgTx, id: string): Promise<AskedReport | null> {
  const [row] = await tx.named('specs.impact.open_report')<AskedReport>`
    select ${ASKED(tx)} from spec_impact_reports r where r.org_id = ${tx.orgId} and r.id = ${id} and r.status in ('queued', 'waiting') for no key update of r`
  return row ?? null
}

export async function insertReport(tx: OrgTx, r: { id: string; projectId: string; specId: string; askedBy: string; at: Date; wake: boolean; names: readonly ImpactName[] }): Promise<void> {
  await tx.named('specs.impact.ask')`
    insert into spec_impact_reports (id, org_id, project_id, spec_id, status, asked_by, asked_at, wake, names)
    values (${r.id}, ${tx.orgId}, ${r.projectId}, ${r.specId}, 'queued', ${r.askedBy}, ${r.at}, ${r.wake}, (${{ names: r.names }}::jsonb) -> 'names')`
}

export async function setStatus(tx: OrgTx, id: string, status: 'waiting' | 'failed', at: Date): Promise<void> {
  await tx.named('specs.impact.set_status')`
    update spec_impact_reports set status = ${status}, finished_at = case when ${status} = 'failed' then ${at}::timestamptz end where org_id = ${tx.orgId} and id = ${id} and status in ('queued', 'waiting')`
}

/** Files of one repository that are kept to be compared with a push. */
const FILES = 5_000

export async function writeReport(
  tx: OrgTx,
  report: Pick<AskedReport, 'id' | 'specId'>,
  done: Pick<DoneReport, 'starts' | 'groups' | 'counts' | 'missing' | 'startsKey' | 'designSha'> & { at: Date; repositories: ReadonlyArray<Pick<ReportRepository, 'gitRepositoryId' | 'fullName' | 'commit' | 'builtAt'>>; touched: TouchedFiles },
): Promise<void> {
  const { starts, groups, counts, missing } = done
  await tx.named('specs.impact.write')`
    update spec_impact_reports r set status = 'done', finished_at = ${done.at}, starts = v.doc -> 'starts', groups = v.doc -> 'groups', counts = v.doc -> 'counts', missing = v.doc -> 'missing',
      starts_key = ${done.startsKey}, design_sha256 = ${done.designSha}
    from (select ${{ starts, groups, counts, missing }}::jsonb as doc) v where r.org_id = ${tx.orgId} and r.id = ${report.id}`
  const rows = done.repositories.map((r) => ({ id: r.gitRepositoryId, name: r.fullName, commit: r.commit, at: r.builtAt.toISOString(), files: [...(done.touched.get(r.gitRepositoryId)?.keys() ?? [])].sort().slice(0, FILES) }))
  if (rows.length > 0) {
    await tx.named('specs.impact.write_repositories')`
      insert into spec_impact_repositories (org_id, report_id, git_repository_id, full_name, commit_sha, built_at, files)
      select ${tx.orgId}, ${report.id}, v.id, v.name, v.commit, v.at, array(select jsonb_array_elements_text(v.files))
      from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as v(id uuid, name text, commit text, at timestamptz, files jsonb)
      where exists (select 1 from repositories g where g.org_id = ${tx.orgId} and g.id = v.id)`
  }
  // the newest one is kept, with what is under way and what approvals were given with
  await tx.named('specs.impact.prune')`
    delete from spec_impact_reports r where r.org_id = ${tx.orgId} and r.spec_id = ${report.specId} and r.id <> ${report.id} and r.status in ('done', 'failed')
      and not exists (select 1 from spec_impact_approvals a where a.org_id = r.org_id and a.report_id = r.id)`
  await tx.named('specs.impact.replace')`
    update spec_impact_reports set replaced_at = ${done.at} where org_id = ${tx.orgId} and spec_id = ${report.specId} and id <> ${report.id} and status = 'done' and replaced_at is null`
}

/** The text of the spec's design, by its digest: a report is older than another text. */
export async function designSha(tx: OrgTx, specId: string): Promise<string | null> {
  const [row] = await tx.named('specs.impact.design')<{ sha: string }>`select markdown_sha256 as sha from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'design' and deleted_at is null`
  return row?.sha ?? null
}

/** Why a report is to be made again; null while nothing changed that it rests on. */
export function oldOf(report: Pick<DoneReport, 'startsKey' | 'designSha'>, now: { startsKey: string; designSha: string | null }, repositories: readonly ReportRepository[], limit: number): ImpactOld | null {
  const files = repositories.reduce((n, r) => n + r.changedFiles, 0)
  const commits = repositories.reduce((n, r) => Math.max(n, r.commits), 0)
  const why = [
    ...(now.startsKey !== report.startsKey ? (['starts'] as const) : []),
    ...(now.designSha !== report.designSha ? (['design'] as const) : []),
    ...(files > 0 || repositories.some((r) => r.isRewritten) ? (['files'] as const) : []),
    ...(commits > limit ? (['commits'] as const) : []),
  ]
  return why.length > 0 ? { why, files, commits } : null
}
