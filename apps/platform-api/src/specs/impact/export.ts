/**
 * Impact reports in the export of an organisation (QAL-4, #2107). What a report found could be worked out again, but not the report that an
 * approval was given with, and a mark ("not affected, because …") names its entry by a digest only: without the report nobody can read of
 * what somebody said it.
 *
 * No way around a lock: as on the page (read.ts), of each group only the entries are there that whoever asked for the export may open, and
 * `hidden` says how many are not. Where the organisation lets people read only the repositories that they can open on their Git host,
 * nothing of the code is there: an export does not ask the host.
 */
import type { OrgTx } from '@nexgile/db'
import { IMPACT_CODE_GROUPS } from '@nexgile/platform-client'
import { orgGitSettings } from '../../modules/git/git-settings.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { StoredGroup, StoredStart } from './join.ts'

type Row = Record<string, unknown>
interface ReportRow extends Row {
  id: string
  project_id: string
  /** Null until the report is done. */
  starts: StoredStart[] | null
  groups: Record<string, StoredGroup> | null
}

const isOfCode = (group: string): boolean => (IMPACT_CODE_GROUPS as readonly string[]).includes(group)

export async function exportedReports(tx: OrgTx, after: string | null, limit: number): Promise<Row[]> {
  const rows = await tx.named('privacy.export_t_spec_impact_reports')<ReportRow>`
    select t.id, t.org_id, t.project_id, t.spec_id, t.status, t.asked_by, t.asked_at, t.finished_at, t.names, t.starts, t.groups, t.counts, t.missing, t.replaced_at
    from spec_impact_reports t
    where t.org_id = ${tx.orgId} and exists (select 1 from spec_projects p where p.org_id = t.org_id and p.id = t.project_id)
      and (${after}::uuid is null or t.id > ${after}::uuid)
    order by t.id limit ${limit}`
  const { agentReadsPersonAccess } = await orgGitSettings(tx)
  const named = rows.flatMap((r) => Object.entries(r.groups ?? {}).flatMap(([name, g]) => (isOfCode(name) ? [] : Object.keys(g.by))))
  const seen = await tx.named('privacy.export_t_spec_impact_reports.projects')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and id = any(${uuidArray([...new Set(named)])}::uuid[])`
  const projects = new Set(seen.map((p) => p.id))

  const groupOf = (name: string, group: StoredGroup, own: string) => {
    const opens = (ownerId: string) => (isOfCode(name) ? !agentReadsPersonAccess : ownerId === own || projects.has(ownerId))
    const by = Object.entries(group.by)
    return {
      total: group.total,
      hidden: by.reduce((n, [id, count]) => n + (opens(id) ? 0 : count), 0),
      by: Object.fromEntries(by.filter(([id]) => opens(id))),
      entries: group.entries.filter((e) => opens(e.projectId ?? own)),
    }
  }
  return rows.map((r) => ({
    ...r,
    starts: r.starts && r.starts.map((s) => (agentReadsPersonAccess && s.gitRepositoryId ? { ...s, things: [] } : s)),
    groups: r.groups && Object.fromEntries(Object.entries(r.groups).map(([name, group]) => [name, groupOf(name, group, r.project_id)])),
  }))
}
