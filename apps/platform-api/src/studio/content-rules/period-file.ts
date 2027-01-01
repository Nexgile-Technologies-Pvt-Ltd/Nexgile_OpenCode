/**
 * Saving the report for a time (GRD-1): as a PDF, a table, JSON, or an archive with all of it as evidence. What was saved is in the audit log. The numbers
 * are read in one short transaction, and the file is made after it, because a PDF takes a program of its own.
 */
import type { Db } from '@nexgile/db'
import { STUDIO_RULES_PERIOD_LIMITS, type StudioRulesPeriodFileQuery } from '@nexgile/platform-client'
import { pdfOf } from '../../specs/doc-files/one-pdf.ts'
import { translator } from '../../specs/doc-files/words.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { type RulesActor, seesSecrets } from './env.ts'
import { countPeriod } from './period.ts'
import { DaysCsv, evidenceFiles, rulesCsv, zipOf } from './period-files.ts'
import { periodJson } from './period-json.ts'
import { periodPdf } from './period-pdf.ts'
import { fileOf, record } from './service.ts'

export interface PeriodFile {
  name: string
  bytes: Uint8Array
  contentType: 'application/pdf' | 'text/csv' | 'application/zip' | 'application/json'
}

export async function periodFile(env: ReleaseEnv & { db: Db }, orgId: string, actor: RulesActor, { format, timeZone, separator, ...ask }: StudioRulesPeriodFileQuery): Promise<PeriodFile> {
  const days = format === 'zip' ? new DaysCsv(separator) : null
  // the words of secret lists stand in the signed files
  const mayHaveSigned = format === 'zip' && actor.mayWrite && seesSecrets(actor)
  const { period, signed } = await env.db.withOrg(orgId, async (tx) => {
    const period = await countPeriod(env, tx, actor, ask, days ? { onDays: (rows, areas) => days.add(rows, areas), requests: STUDIO_RULES_PERIOD_LIMITS.requestsInFile } : {})
    const signed: Array<{ name: string; bytes: Uint8Array }> = []
    if (mayHaveSigned) for (const { row } of period.versions) signed.push(await fileOf(env, tx, row.number))
    return { period, signed: mayHaveSigned ? signed : null }
  }, { userId: actor.userId, name: 'studio.content_rules.time_file' })

  const t = translator()
  const report = periodJson(period, t, STUDIO_RULES_PERIOD_LIMITS.areasShown)
  const pdf = format === 'pdf' || format === 'zip' ? await pdfOf(periodPdf(report, t, timeZone ?? 'UTC')) : null
  const [bytes, contentType] = await (async (): Promise<[Uint8Array, PeriodFile['contentType']]> => {
    if (format === 'zip') return [await zipOf(evidenceFiles({ period, report, days: days!, pdf: pdf!, signed, separator, timeZone }, t), period.now), 'application/zip']
    if (format === 'csv') return [new TextEncoder().encode(rulesCsv(period, t, { separator, timeZone })), 'text/csv']
    return pdf ? [pdf, 'application/pdf'] : [new TextEncoder().encode(`${JSON.stringify(report, null, 2)}\n`), 'application/json']
  })()
  const sets = period.sets.map(({ id }) => id)
  await env.db.withOrg(orgId, (tx) => record(env, tx, actor, 'studio.rules.report_saved', { sets, from: ask.from, to: ask.to, format, number: period.version.row.number }), { userId: actor.userId, name: 'studio.content_rules.time_file_saved' })
  return { name: `${sets.length === 1 ? sets[0] : 'content-rules'}-${ask.from}-${ask.to}.${format}`, bytes, contentType }
}
