/**
 * Whether a project gets better over its versions (QUA-6, docs/agents/test-report.md, "Over all versions"): the numbers of all its test
 * reports, which tests began to fail or to pass with which version, and the same as a file.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpreadsheetSeparator, StudioTrend, StudioTrendDetails, StudioTrendFormat, StudioTrendReport } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { runRelease } from '../releases/run.ts'
import { shownReport } from '../releases/service.ts'
import { findReport } from '../releases/store.ts'
import { trendCsv } from './csv.ts'
import { insertNumbers, listNumbers, testsOf, withoutNumbers } from './store.ts'

/** Reports of before that one look reads. The next look reads others. */
const AT_ONCE = 50

/** Fills in the reports that were added before Studio kept numbers. Whoever looks at the same moment waits, and then finds them. */
async function fillIn(tx: OrgTx, projectId: string): Promise<void> {
  if ((await withoutNumbers(tx, projectId, 1)).length === 0) return
  await holdProject(tx, projectId)
  for (const report of await withoutNumbers(tx, projectId, AT_ONCE)) {
    const row = await findReport(tx, projectId, report.id)
    if (row) await insertNumbers(tx, projectId, report, await runRelease({ task: 'numbers', report: row.report }))
  }
}

async function reportsOf(tx: OrgTx, projectId: string): Promise<StudioTrendReport[]> {
  await openProject(tx, projectId)
  await fillIn(tx, projectId)
  return listNumbers(tx, projectId)
}

export const trendOf = async (tx: OrgTx, projectId: string): Promise<StudioTrend> => ({ reports: await reportsOf(tx, projectId) })

export async function trendReport(env: StudioEnv, tx: OrgTx, projectId: string, id: string): Promise<StudioTrendDetails> {
  await openProject(tx, projectId)
  await fillIn(tx, projectId)
  const [report] = await listNumbers(tx, projectId, id)
  if (!report) throw new ApiError('not_found', 'This project has no such test report.')
  return { ...report, ...(await testsOf(tx, projectId, id)), report: await shownReport(env, tx, projectId, id) }
}

/** All of them as a file, the first version first, as a spreadsheet draws them. */
export async function trendFile(env: StudioEnv, tx: OrgTx, actor: StudioActor, projectId: string, { format, separator, timeZone }: { format: StudioTrendFormat; separator: SpreadsheetSeparator; timeZone?: string }): Promise<{ title: string; content: string }> {
  const { title } = await openProject(tx, projectId)
  const reports = (await reportsOf(tx, projectId)).reverse()
  await env.audit.record({
    orgId: tx.orgId, actor: actor.audit, action: 'studio.test_reports.exported', target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details: { reports: reports.length, format },
  }, tx)
  return { title, content: format === 'csv' ? trendCsv(reports, { separator, timeZone }) : `${JSON.stringify({ project: { id: projectId, title }, reports }, null, 2)}\n` }
}
