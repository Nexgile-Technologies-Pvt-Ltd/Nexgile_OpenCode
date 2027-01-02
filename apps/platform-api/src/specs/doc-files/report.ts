/**
 * The report of a long run as a Word file or a PDF (WHL-5), made as any other file (`files.ts`): the report as the person who asked sees it at the
 * moment when the file is made (`recovery/report-document.ts` says what stands in it).
 *
 * A line that rests on a file which they may not open is not in it, as on the page. When somebody closes a file to them after that, the file is
 * not theirs to download any more: `request.closed` says how many lines they did not get when they asked.
 */
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { DOCUMENT_FILE_LIMITS, type RecoveryReport } from '@nexgile/platform-client'
import { reportHead } from '@nexgile/spec-model/run-report-words'
import { DETECT_MAX_CHARS } from '@nexgile/spec-model/text-language'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { ApiError } from '../../http/errors.ts'
import { held, ourLine } from '../../languages/in-place.ts'
import type { SpecsCheck } from '../authz.ts'
import { fullDepthOf } from '../full-depth.ts'
import { reportDocument, type ReportWords } from '../recovery/report-document.ts'
import { hasReport, reportJson, reportLines, reportRefused } from '../recovery/report.ts'
import { readRun, type RunRow } from '../recovery/store.ts'
import { liveProject, textLimit, type Collected, type CollectEnv, type ReportRequest } from './collect.ts'
import { fileWords, languageTag, type Translate } from './words.ts'

/** The run and what of its report is closed to this person: 404 when it is gone or not theirs to read. `files`: those of Knowledge that its lines are from. */
export async function reportScope(tx: OrgTx, env: { check: SpecsCheck }, userId: string, projectId: string, of: ReportRequest['of']): Promise<{ run: RunRow; closed: number; files: string[] }> {
  await env.check(tx, { userId, source: 'person' }, 'document.read', { projectId })
  if (!fullDepthOf(tx.orgId)) throw new ApiError('feature_disabled')
  const run = await readRun(tx, of.recoveryRunId, { projectId })
  if (!run) throw new ApiError('not_found')
  if (!hasReport(run)) throw reportRefused('report_not_ready', 'There is a report once the run has ended or is paused.', { state: run.state })
  const { lines, closed } = await reportLines(tx, run, userId)
  return { run, closed, files: [...new Set(lines.flatMap((l) => (l.id.startsWith('question:') ? [] : l.files)))] }
}

/** Whether `userId` may still have a file that was made for `request`. */
export async function checkReportDownload(tx: OrgTx, env: { check: SpecsCheck }, userId: string, projectId: string, request: ReportRequest): Promise<void> {
  const { closed } = await reportScope(tx, env, userId, projectId, request.of)
  if (closed > (request.closed ?? 0)) throw new ApiError('not_found')
}

/** Fills `folder` for `maker.ts` with the report as it is now. */
export async function collectReportFile(env: CollectEnv, orgId: string, userId: string, projectId: string, request: ReportRequest, folder: string, t: Translate): Promise<Collected> {
  const { project, report } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const { run } = await reportScope(tx, env, userId, projectId, request.of)
      return { project: await liveProject(tx, projectId), report: await reportJson(env.db, tx, run, { userId, readable: async () => (await env.personScope({ orgId, projectId, userId }))?.readable ?? null, mayEdit: false, mayAsk: false }, new Date(env.now())) }
    },
    { userId, name: 'specs.document_files.collect_report' },
  )
  const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: request.timeZone })
  const numbers = new Intl.NumberFormat('en-US')
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
  const words: ReportWords = { t, day: (iso) => dates.format(new Date(iso)), number: (n) => numbers.format(n), money: (usd) => dollars.format(usd) }
  const content: DocFileDocument = { text: { json: reportDocument(report, words) }, changes: null, comments: [], pictures: {}, links: {}, videos: [] }
  const json = JSON.stringify(content)
  if (Buffer.byteLength(json) > DOCUMENT_FILE_LIMITS.textBytes) throw textLimit()
  await Bun.write(join(folder, 'document-1.json'), json)

  const date = dates.format(new Date(env.now()))
  const name = t('specs.recovery.report.file.name')
  const job: DocFileJob = {
    format: request.format,
    head: {
      title: ourLine(`${held(project.name)}: ${name}`),
      subtitles: [[report.endedAt ? words.day(report.endedAt) : null, reportHead(report, words)[0]].filter(Boolean).join(' · ')],
      version: '',
      state: '',
      project: project.name,
      date,
      label: null,
      language: languageTag(sampleOf(report)),
      words: fileWords(t),
      appendices: [],
    },
    items: [{ id: request.of.recoveryRunId, group: null, title: name, kind: 'product', revision: 1, line: null, file: 'document-1.json' }],
    template: null,
  }
  await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
  return { name: `${project.key.toLowerCase()}-report`, documents: 1, picturesLeftOut: 0 }
}

function sampleOf(report: RecoveryReport): string {
  let sample = ''
  for (const l of report.lines) {
    if (sample.length >= DETECT_MAX_CHARS) break
    sample += `${[l.title, ...l.sides.map((s) => s.says)].filter(Boolean).join('\n')}\n`
  }
  return sample
}
