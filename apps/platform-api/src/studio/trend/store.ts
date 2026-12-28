/** The numbers of all test reports in the database (QUA-6; migration 0510_studio_test_numbers.sql says what a row means). Every function runs in the caller's organisation transaction. */
import { changesOf, type TestName, type TestOutcomes } from '@nexgile/agent-spec/test-report'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_TREND_LIMITS as L, type StudioReportSource, type StudioTrendNumbers, type StudioTrendReport } from '@nexgile/platform-client'
import type { KeptChanges, KeptNumbers } from './numbers.ts'

/** A report, as far as its numbers need it. */
export interface NumberedReport {
  id: string
  projectVersion: number
  digest: string
  source: StudioReportSource
  addedAt: Date
}

interface TrendRow {
  id: string
  version: number
  source: StudioReportSource
  addedAt: Date
  counts: boolean
  isKept: boolean
  release: string | null
  takenBack: boolean | null
  testedAt: Date | null
  result: KeptNumbers['result'] | null
  numbers: StudioTrendNumbers | null
  since: number | null
  testsChanged: boolean | null
  fell: number | null
  rose: number | null
  fellNames: TestName[] | null
  roseNames: TestName[] | null
}

const reportJson = (r: TrendRow): StudioTrendReport => ({
  id: r.id,
  version: r.version,
  source: r.source,
  addedAt: r.addedAt.toISOString(),
  counts: r.counts,
  isKept: r.isKept,
  release: r.release === null ? null : { version: r.release, takenBack: r.takenBack! },
  read: r.numbers && {
    testedAt: r.testedAt!.toISOString(),
    result: r.result!,
    numbers: r.numbers,
    changes: r.since === null ? null : { since: r.since, testsChanged: r.testsChanged!, fell: r.fell, rose: r.rose, fellNames: r.fellNames ?? [], roseNames: r.roseNames ?? [] },
  },
})

const firstOf = (what: 'fell' | 'rose'): string => `$.tests.${what}[0 to ${L.named - 1}]`

/** The newest version first. `only`: one report. */
export async function listNumbers(tx: OrgTx, projectId: string, only: string | null = null): Promise<StudioTrendReport[]> {
  const rows = await tx.named('studio.test_numbers.list')<TrendRow>`
    with released as (
      select distinct on (project_version) project_version, version, state = 'taken_back' as taken_back from studio_releases
      where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('published', 'taken_back') order by project_version, state = 'published' desc, id desc
    ), newest as (
      select distinct on (project_version) id from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${projectId} order by project_version, id desc
    )
    select n.id, n.project_version as version, n.source, n.added_at as "addedAt", n.id in (select id from newest) as counts, r.version as release, r.taken_back as "takenBack",
      exists (select 1 from studio_test_reports t where t.org_id = n.org_id and t.id = n.id) as "isKept", n.tested_at as "testedAt", n.result, n.numbers,
      (n.changes->>'since')::int as since, (n.changes->>'testsChanged')::boolean as "testsChanged",
      jsonb_array_length(n.changes #> '{tests,fell}') as fell, jsonb_array_length(n.changes #> '{tests,rose}') as rose,
      jsonb_path_query_array(n.changes, ${firstOf('fell')}::jsonpath) as "fellNames", jsonb_path_query_array(n.changes, ${firstOf('rose')}::jsonpath) as "roseNames"
    from studio_test_numbers n left join released r on r.project_version = n.project_version
    where n.org_id = ${tx.orgId} and n.project_id = ${projectId} and (${only}::uuid is null or n.id = ${only}::uuid)
    order by n.project_version desc, n.id desc`
  return rows.map(reportJson)
}

/** What only the page of one report says. */
export async function testsOf(tx: OrgTx, projectId: string, id: string): Promise<{ tests: KeptChanges['tests']; wrong: TestName[] | null }> {
  const [row] = await tx.named('studio.test_numbers.tests')<{ tests: KeptChanges['tests']; wrong: TestName[] | null }>`
    select nullif(changes->'tests', 'null'::jsonb) as tests, outcomes->'wrong' as wrong from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id}`
  return { tests: row?.tests ?? null, wrong: row?.wrong ?? null }
}

/** The reports of before this table, the newest first, without the reports themselves. */
export const withoutNumbers = (tx: OrgTx, projectId: string, limit: number): Promise<NumberedReport[]> =>
  tx.named('studio.test_numbers.missing')<NumberedReport>`
    select r.id, r.project_version as "projectVersion", r.digest, r.source, r.added_at as "addedAt" from studio_test_reports r
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.project_version is not null
      and not exists (select 1 from studio_test_numbers n where n.org_id = r.org_id and n.id = r.id)
    order by r.id desc limit ${limit}`

/** Keeps the numbers of a report, and says what is different from the version before. `kept` null: nobody can read the report. The caller holds the project. */
export async function insertNumbers(tx: OrgTx, projectId: string, r: NumberedReport, kept: KeptNumbers | null): Promise<void> {
  await tx.named('studio.test_numbers.insert')`
    insert into studio_test_numbers (org_id, id, project_id, project_version, digest, source, added_at, problem, test_set, result, tested_at, numbers, outcomes)
    values (${tx.orgId}, ${r.id}, ${projectId}, ${r.projectVersion}, ${r.digest}, ${r.source}, ${r.addedAt}, ${kept ? null : 'not_a_report'}, ${kept?.testSet ?? null}, ${kept?.result ?? null},
      ${kept ? new Date(kept.testedAt) : null}, ${kept ? JSON.stringify(kept.numbers) : null}::text::jsonb, ${kept?.outcomes ? JSON.stringify(kept.outcomes) : null}::text::jsonb)
    on conflict (org_id, id) do nothing`
  await compareWithBefore(tx, projectId, r.projectVersion)
  const [next] = await tx.named('studio.test_numbers.next')<{ version: number | null }>`
    select min(project_version) as version from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${projectId} and project_version > ${r.projectVersion} and problem is null`
  if (next?.version) await compareWithBefore(tx, projectId, next.version)
  await tx.named('studio.test_numbers.trim')`
    delete from studio_test_numbers n where n.org_id = ${tx.orgId} and n.project_id = ${projectId}
      and not exists (select 1 from studio_releases r where r.org_id = n.org_id and r.project_id = n.project_id and r.report_id = n.id)
      and n.id not in (select id from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${projectId} order by id desc limit ${L.reports})`
}

interface Compared {
  id: string
  version: number
  testSet: string
  outcomes: TestOutcomes | null
}

/** The newest report that can be read of the version, or of the last one before it. */
async function newestOf(tx: OrgTx, projectId: string, version: number, at: 'at' | 'before'): Promise<Compared | null> {
  const [row] = await tx.named('studio.test_numbers.newest')<Compared>`
    select id, project_version as version, test_set as "testSet", outcomes from studio_test_numbers
    where org_id = ${tx.orgId} and project_id = ${projectId} and problem is null and ${at === 'at' ? tx.fragment`project_version = ${version}` : tx.fragment`project_version < ${version}`}
    order by project_version desc, id desc limit 1`
  return row ?? null
}

async function compareWithBefore(tx: OrgTx, projectId: string, version: number): Promise<void> {
  const after = await newestOf(tx, projectId, version, 'at')
  const before = after && (await newestOf(tx, projectId, version, 'before'))
  if (!after || !before) return
  const isSame = before.testSet === after.testSet
  const changes: KeptChanges = { since: before.version, testsChanged: !isSame, tests: before.outcomes && after.outcomes && changesOf(before.outcomes, after.outcomes, isSame) }
  await tx.named('studio.test_numbers.compare')`update studio_test_numbers set changes = ${JSON.stringify(changes)}::text::jsonb where org_id = ${tx.orgId} and id = ${after.id}`
}
