/** The findings of all projects for an auditor (EVA-8): also of those that are shut to them, and without a word of any finding, of what is missing and of what somebody wrote. */
import { forNobody, type OrgTx } from '@nexgile/db'
import {
  STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_FINDING_STATES, STUDIO_SEVERITIES, type StudioAuditedFinding, type StudioFindingsAudit, type StudioFindingsAuditQuery, type StudioFindingState,
} from '@nexgile/platform-client'
import { csvFile, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { englishWords, type Words } from '../../../specs/work-items/export-csv.ts'
import { isBehind } from '../findings-store.ts'
import { textList } from '../../lists.ts'
import { person } from '../../projects/store.ts'

interface Row extends Pick<StudioAuditedFinding, 'id' | 'area' | 'agent' | 'kind' | 'severity' | 'cases' | 'runs' | 'until' | 'repairedAt' | 'repairedIn'> {
  state: StudioFindingState
  projectId: string
  projectTitle: string
  runtimeId: string
  runtimeName: string
  openedAt: Date
  firstAt: Date
  lastAt: Date
  givenTo: string | null
  givenToName: string | null
  by: string | null
  byName: string | null
  tokenName: string | null
  total: number
}
/** `after`: the id of the last one of the page before. What was found in a branch stands with its project, as in the list of the findings (BLD-8). */
function rowsOf(tx: OrgTx, { projectId, state, severity, after, limit }: Omit<StudioFindingsAuditQuery, 'limit'> & { limit: number }): Promise<Row[]> {
  return forNobody(tx, () => tx.named('studio.findings.audited')<Row>`
    with all_of as (
      select f.*, row_number() over (order by array_position(array['critical', 'high', 'medium', 'low'], f.severity), f.last_at desc, f.id) as nth, count(*) over () as total
      from studio_findings f join studio_projects m on m.org_id = f.org_id and m.id = f.project_id
      where f.org_id = ${tx.orgId} and f.joined_into is null and (${projectId ?? null}::uuid is null or coalesce(m.branch_of, m.id) = ${projectId ?? null}::uuid)
        and f.state = any(${textList(tx, state ?? STUDIO_FINDING_STATES)}) and f.severity = any(${textList(tx, severity ?? STUDIO_SEVERITIES)}))
    select f.id, f.project_id as "projectId", p.title as "projectTitle", f.runtime_id as "runtimeId", r.name as "runtimeName", f.area, f.agent, f.kind, f.severity, f.state, f.cases, f.total::int as total,
      f.opened_at as "openedAt", f.first_at as "firstAt", f.last_at as "lastAt", f.given_to as "givenTo", g.display_name as "givenToName", to_char(f.until, 'YYYY-MM-DD') as until, f.repaired->>'at' as "repairedAt", (f.repaired->>'version')::int as "repairedIn",
      e.by_user as by, b.display_name as "byName", api_token_name(f.org_id, e.token_id) as "tokenName",
      (select coalesce(sum(n.runs), 0)::int from studio_finding_runs n where n.org_id = f.org_id and n.project_id = f.project_id and n.runtime_id = f.runtime_id and n.area = f.area and n.agent = f.agent
        and n.day >= (f.first_at at time zone 'UTC')::date) as runs
    from all_of f join studio_projects p on p.org_id = f.org_id and p.id = f.project_id join studio_runtimes r on r.org_id = f.org_id and r.id = f.runtime_id left join users g on g.id = f.given_to
    left join lateral (select by_user, token_id from studio_finding_events e where e.org_id = f.org_id and e.finding_id = f.id and f.state in ('repaired', 'dismissed') and e.what in ('state', 'taken', 'arrived') order by e.at desc, e.id desc limit 1) e on true
    left join users b on b.id = e.by_user
    where ${isBehind(tx, after)} order by f.nth limit ${limit}`)
}

const json = (row: Row): StudioAuditedFinding => ({
  id: row.id, project: { id: row.projectId, title: row.projectTitle }, runtime: { id: row.runtimeId, name: row.runtimeName }, area: row.area, agent: row.agent, kind: row.kind, severity: row.severity, state: row.state, cases: row.cases,
  runs: row.runs >= row.cases ? row.runs : 0, openedAt: row.openedAt.toISOString(), firstAt: row.firstAt.toISOString(), lastAt: row.lastAt.toISOString(), givenTo: person(row.givenTo, row.givenToName), until: row.until,
  repairedAt: row.repairedAt && new Date(row.repairedAt).toISOString(), repairedIn: row.repairedIn, by: person(row.by, row.byName, row.tokenName),
})

export async function auditedFindings(tx: OrgTx, { limit, ...query }: StudioFindingsAuditQuery): Promise<StudioFindingsAudit> {
  const rows = await rowsOf(tx, { ...query, limit: limit + 1 })
  // nothing is left behind the last one that the reader has, and there are still as many as there are
  const total = (rows[0] ?? (query.after === undefined ? undefined : (await rowsOf(tx, { ...query, after: undefined, limit: 1 }))[0]))?.total ?? 0
  const projects = await forNobody(tx, () => tx.named('studio.findings.audited_projects')<{ id: string; title: string }>`
    select p.id, p.title from studio_projects p where p.org_id = ${tx.orgId} and p.id in (
      select coalesce(m.branch_of, m.id) from studio_findings f join studio_projects m on m.org_id = f.org_id and m.id = f.project_id where f.org_id = ${tx.orgId} and f.joined_into is null)
    order by p.id is not distinct from ${query.projectId ?? null}::uuid desc, lower(p.title), p.id limit ${L.choices}`)
  return { findings: rows.slice(0, limit).map(json), total, isMore: rows.length > limit, projects }
}

const COLUMNS = ['id', 'project', 'runtime', 'area', 'agent', 'kind', 'severity', 'state', 'cases', 'runs', 'openedAt', 'firstAt', 'lastAt', 'givenTo', 'until', 'repairedAt', 'repairedIn', 'by'] as const
const TIMES: ReadonlyArray<(typeof COLUMNS)[number]> = ['openedAt', 'firstAt', 'lastAt', 'repairedAt']
/** Lines of one file. That there are more is told in its name (`partOfAll`). */
const MOST = 50_000
export async function auditedFile(tx: OrgTx, query: Pick<StudioFindingsAuditQuery, 'projectId' | 'state' | 'severity'>, { separator, timeZone, most = MOST }: { separator?: CsvSeparator; timeZone?: string; most?: number } = {}, words: Words = englishWords): Promise<{ body: string; lines: number; all: number }> {
  const rows = await rowsOf(tx, { ...query, limit: most })
  const findings = rows.map(json)
  const time = csvTimes(timeZone)
  const lines = findings.map((one) => [
    one.id, one.project.title, one.runtime.name, one.area, one.agent ?? '', words(`studio.findings.kind.${one.kind}`), words(`studio.judges.severity.${one.severity}`), words(`studio.findings.state.${one.state}`), String(one.cases), String(one.runs),
    time(one.openedAt), time(one.firstAt), time(one.lastAt), one.givenTo?.name ?? '', one.until ?? '', time(one.repairedAt), one.repairedIn === null ? '' : String(one.repairedIn), one.by?.name ?? '',
  ])
  return { body: csvFile([COLUMNS.map((column) => csvTimeHead(words(`studio.findings.audit.csv.${column}`), TIMES.includes(column) ? timeZone : undefined)), ...lines], separator), lines: lines.length, all: rows[0]?.total ?? 0 }
}
