/**
 * What an organisation's export holds of its content rules: `studio-content-rules.jsonl`, one line for each version, with its rules (SAF-1), and
 * `studio-rule-examples.jsonl`, one line for each example that must stay right (SAF-2). The tables have them encrypted, because a list of words can be secret,
 * so the export opens them here. `studio-control-states.jsonl` has a line for each control of a standard whose state somebody has said, with the reason (GRD-3). Who may take the export of the organisation may read them on the page too.
 */
import type { OrgTx } from '@nexgile/db'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
import { rulesOf } from './env.ts'
import { listExamples } from './examples-store.ts'
import { openExamples } from './examples.ts'
import { statesToExport } from './papers.ts'

export const CONTENT_RULES_EXPORT_PART = 'studio-content-rules'
export const CONTENT_RULES_FILE = 'studio-content-rules.jsonl'
export const RULE_EXAMPLES_EXPORT_PART = 'studio-rule-examples'
export const RULE_EXAMPLES_FILE = 'studio-rule-examples.jsonl'
export const CONTROL_STATES_EXPORT_PART = 'studio-control-states'
export const CONTROL_STATES_FILE = 'studio-control-states.jsonl'

/** A part that writes a line for each row, some rows at a time. `after`: where the last page ended. */
function linesPart<At>({ file, counted, page: most, read }: { file: string; counted: string; page: number; read(tx: OrgTx, after: At | null, limit: number): Promise<Array<{ at: At; line: unknown }>> }): ExportPartFn {
  return async (ctx) => {
    const encoder = new TextEncoder()
    let count = 0
    let after: At | null = null
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page = await ctx.db.withOrg(ctx.orgId!, (tx: OrgTx) => read(tx, after, most), { name: 'studio.export_content_rules', userId: ctx.userId })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map(({ line }) => `${JSON.stringify(redactExportValue(line))}\n`).join('')))
        count += page.length
        after = page.at(-1)?.at ?? after
        if (page.length < most) controller.close()
      },
    })
    await ctx.archive.addStream(file, lines, ctx.signal)
    ctx.count(counted, count)
  }
}

export const contentRulesPart = (decryptForOrg: DecryptForOrg): ExportPartFn =>
  linesPart<number>({
    // each can have a megabyte
    file: CONTENT_RULES_FILE, counted: 'studioContentRules', page: 10,
    async read(tx, after, limit) {
      const rows = await tx.named('studio.content_rules.export')<{ id: string; number: number; state: string }>`select id, number, state from studio_content_rules where org_id = ${tx.orgId} and number > ${after ?? 0} order by number limit ${limit}`
      return Promise.all(rows.map(async (row) => ({ at: row.number, line: { ...row, rules: await rulesOf({ decryptForOrg }, tx, row) } })))
    },
  })

export const ruleExamplesPart = (decryptForOrg: DecryptForOrg): ExportPartFn =>
  linesPart<string>({
    file: RULE_EXAMPLES_FILE, counted: 'studioRuleExamples', page: 100,
    async read(tx, after, limit) {
      const rows = await listExamples(tx, after, limit)
      const opened = await openExamples({ decryptForOrg }, tx, rows)
      return rows.map(({ id, beginning }, i) => ({ at: id, line: { id, beginning, ...opened[i]!.example } }))
    },
  })

export const controlStatesPart = (decryptForOrg: DecryptForOrg): ExportPartFn =>
  linesPart<{ law: string; point: string }>({ file: CONTROL_STATES_FILE, counted: 'studioControlStates', page: 100, read: (tx, after, limit) => statesToExport({ decryptForOrg }, tx, after, limit) })
