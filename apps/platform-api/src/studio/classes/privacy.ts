/**
 * What an organisation's export holds of the marked cases of its steps (FLW-6): `studio-class-cases.jsonl`, one line for each case, with what the
 * step looks at, the class that is right and what the model said the last time. The tables have the texts encrypted, so the export reads them here.
 */
import type { OrgTx } from '@nexgile/db'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
import { CASE_LABEL, CASE_REASONS_LABEL, type Reasons, unseal } from './cases.ts'
import type { Results } from './store.ts'

export const CLASS_CASES_EXPORT_PART = 'studio-class-cases'
export const CLASS_CASES_FILE = 'studio-class-cases.jsonl'
const PAGE = 50

interface Row {
  id: string
  projectId: string
  workflow: string
  step: string
  content: Uint8Array
  class: string | null
  markedBy: string | null
  markedAt: Date | null
  createdAt: Date
}
interface Said {
  id: string
  projectId: string
  workflow: string
  step: string
  model: string | null
  results: Results
  reasons: Uint8Array
}
const placeOf = ({ projectId, workflow, step }: Pick<Row, 'projectId' | 'workflow' | 'step'>): string => `${projectId} ${workflow} ${step}`

export function classCasesPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  const env = { decryptForOrg }
  return async (ctx) => {
    const inOrg = <T>(work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(ctx.orgId!, work, { name: 'studio.export_classes', userId: ctx.userId })
    let count = 0
    let after: string | null = null
    // of the step that the page before ended with: its cases stand together, and one step has some hundred
    let known: { place: string; said: (Omit<Said, 'reasons'> & { reasons: Reasons }) | null } | null = null
    const saidAt = async (tx: OrgTx, row: Row) => {
      const place = placeOf(row)
      if (known?.place === place) return known.said
      const [last] = await tx.named('studio.classes.export_said')<Said>`
        select id, project_id as "projectId", workflow, step, model, results, reasons_encrypted as reasons from studio_class_measurements
        where org_id = ${tx.orgId} and project_id = ${row.projectId} and workflow = ${row.workflow} and step = ${row.step} and results is not null and reasons_encrypted is not null order by id desc limit 1`
      known = { place, said: last ? { ...last, reasons: await unseal<Reasons>(env, tx, CASE_REASONS_LABEL, last.id, last.reasons) } : null }
      return known.said
    }
    const encoder = new TextEncoder()
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page: Array<{ at: string; line: string }> = await inOrg(async (tx) => {
          const [projectId = null, workflow = null, step = null, id = null] = after === null ? [] : (JSON.parse(after) as string[])
          const rows = await tx.named('studio.classes.export_cases')<Row>`
            select id, project_id as "projectId", workflow, step, content_encrypted as content, class, marked_by as "markedBy", marked_at as "markedAt", created_at as "createdAt"
            from studio_class_cases where org_id = ${tx.orgId} and (${projectId}::uuid is null or (project_id, workflow, step, id) > (${projectId}::uuid, ${workflow}::text, ${step}::text, ${id}::uuid))
            order by project_id, workflow, step, id limit ${PAGE}`
          const found: Array<{ at: string; line: string }> = []
          for (const { content, ...row } of rows) {
            const last = await saidAt(tx, { content, ...row })
            const one = last && Object.hasOwn(last.results, row.id) ? last.results[row.id]! : undefined
            const said = one === undefined ? null : { model: last!.model, class: one?.[0] ?? null, score: one?.[1] ?? null, reason: last!.reasons[row.id] ?? null }
            const of = await unseal<unknown>(env, tx, CASE_LABEL, row.id, content)
            found.push({ at: JSON.stringify([row.projectId, row.workflow, row.step, row.id]), line: `${JSON.stringify(redactExportValue({ ...row, of, said }))}\n` })
          }
          return found
        })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map(({ line }) => line).join('')))
        count += page.length
        after = page.at(-1)?.at ?? null
        if (page.length < PAGE) controller.close()
      },
    })
    await ctx.archive.addStream(CLASS_CASES_FILE, lines, ctx.signal)
    ctx.count('studioClassCases', count)
  }
}
