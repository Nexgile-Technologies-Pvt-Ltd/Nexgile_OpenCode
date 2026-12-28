/**
 * What an organisation's export holds of its content rules (SAF-1): `studio-content-rules.jsonl`, one line for each version, with its rules. The
 * table has them encrypted, because a list of words can be secret, so the export opens them here. Who may take the export of the organisation may
 * read them on the page too.
 */
import type { OrgTx } from '@nexgile/db'
import type { DecryptForOrg } from '../../notifications/email-data.ts'
import { redactExportValue } from '../../privacy/export-archive.ts'
import type { ExportPartFn } from '../../privacy/index.ts'
import { rulesOf } from './env.ts'

export const CONTENT_RULES_EXPORT_PART = 'studio-content-rules'
export const CONTENT_RULES_FILE = 'studio-content-rules.jsonl'
/** Each can have a megabyte. */
const PAGE = 10

export function contentRulesPart(decryptForOrg: DecryptForOrg): ExportPartFn {
  return async (ctx) => {
    const encoder = new TextEncoder()
    let [count, after] = [0, 0]
    const lines = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const page = await ctx.db.withOrg(ctx.orgId!, async (tx: OrgTx) => {
          const rows = await tx.named('studio.content_rules.export')<{ id: string; number: number; state: string }>`select id, number, state from studio_content_rules where org_id = ${tx.orgId} and number > ${after} order by number limit ${PAGE}`
          return Promise.all(rows.map(async (row) => ({ number: row.number, line: `${JSON.stringify(redactExportValue({ ...row, rules: await rulesOf({ decryptForOrg }, tx, row) }))}\n` })))
        }, { name: 'studio.export_content_rules', userId: ctx.userId })
        if (page.length > 0) controller.enqueue(encoder.encode(page.map(({ line }) => line).join('')))
        count += page.length
        after = page.at(-1)?.number ?? after
        if (page.length < PAGE) controller.close()
      },
    })
    await ctx.archive.addStream(CONTENT_RULES_FILE, lines, ctx.signal)
    ctx.count('studioContentRules', count)
  }
}
