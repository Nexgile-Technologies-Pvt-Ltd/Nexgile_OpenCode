/**
 * What an organisation's export holds of the answers that people mark for a judge (QUA-1): `studio-judge-answers.jsonl`, one line for each
 * answer, with its texts, its mark and what the judge said the last time. The tables have them encrypted, so the export reads them here.
 */
import type { OrgTx } from '@nexgile/db'
import { unpackEncrypted, type DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
import { ANSWER_ABOUT_LABEL, ANSWER_LABEL, REASONS_LABEL, type Reasons } from './answers.ts'
import type { Results } from './store.ts'

export const JUDGE_ANSWERS_EXPORT_PART = 'studio-judge-answers'
export const JUDGE_ANSWERS_FILE = 'studio-judge-answers.jsonl'
/** An answer can have half a megabyte. */
const PAGE = 20

interface Row {
  id: string
  of: string
  about: Uint8Array
  content: Uint8Array
  mark: number | null
  markedOn: string | null
  markedBy: string | null
  markedAt: Date | null
}
interface Said {
  id: string
  of: string
  version: number
  results: Results
  reasons: Uint8Array
}

export function judgeAnswersPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  const open = async <T>(tx: OrgTx, label: string, id: string, value: Uint8Array): Promise<T> =>
    JSON.parse(new TextDecoder().decode(await decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(value))))) as T
  return async (ctx) => {
    const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(ctx.orgId!, work, { name: 'studio.export_judges', userId: ctx.userId })
    const last = await inOrg(async (tx) => {
      const rows = await tx.named('studio.judges.export_said')<Said>`
        select distinct on (judge_id, ready) id, coalesce(judge_id::text, ready) as of, version, results, reasons_encrypted as reasons from studio_judge_measurements
        where org_id = ${tx.orgId} and results is not null and reasons_encrypted is not null order by judge_id, ready, id desc`
      return new Map(await Promise.all(rows.map(async ({ reasons, ...row }) => [row.of, { ...row, reasons: await open<Reasons>(tx, REASONS_LABEL, row.id, reasons) }] as const)))
    })
    let count = 0
    const encoder = new TextEncoder()
    let after: string | null = null
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page: Array<{ id: string; line: string }> = await inOrg(async (tx) => {
          const rows = await tx.named('studio.judges.export_answers')<Row>`
            select id, coalesce(judge_id::text, ready) as of, about_encrypted as about, content_encrypted as content, mark, marked_on as "markedOn", marked_by as "markedBy", marked_at as "markedAt"
            from studio_judge_answers where org_id = ${tx.orgId} and (${after}::uuid is null or id > ${after}::uuid) order by id limit ${PAGE}`
          return Promise.all(rows.map(async ({ about, content, ...row }) => {
            const said = last.get(row.of)
            const { name } = await open<{ name: string }>(tx, ANSWER_ABOUT_LABEL, row.id, about)
            const judge = said && Object.hasOwn(said.results, row.id) ? { version: said.version, results: said.results[row.id], reasons: said.reasons[row.id] ?? [] } : null
            return { id: row.id, line: `${JSON.stringify(redactExportValue({ ...row, name, ...(await open<object>(tx, ANSWER_LABEL, row.id, content)), judge }))}\n` }
          }))
        })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map(({ line }) => line).join('')))
        count += page.length
        after = page.at(-1)?.id ?? null
        if (page.length < PAGE) controller.close()
      },
    })
    await ctx.archive.addStream(JUDGE_ANSWERS_FILE, lines, ctx.signal)
    ctx.count('studioJudgeAnswers', count)
  }
}
