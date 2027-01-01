/**
 * CTL-13 (#2393) in a person's own export: `message-rules-found.json`, what the rules of their organisations found in what they wrote, attached or had an agent
 * read: never what it was. The columns are `EXPORTED_COLUMNS.personal.message_rule_hits`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const MESSAGE_RULES_EXPORT_PART = 'message_rules'

interface Row {
  orgId: string
  at: Date
  rule: string
  kind: string
  count: number
  outcome: string
  place: string
  workspaceId: string | null
}

export async function messageRulesPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('message_rules.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'message_rules.export_orgs' },
  )
  const found: object[] = []
  for (const { id } of orgs) {
    const rows = await ctx.db.withOrg(
      id,
      (tx) => tx.named('message_rules.export_mine')<Row>`
        select org_id as "orgId", at, rule_name as rule, kind, count, outcome, place, workspace_id as "workspaceId" from message_rule_hits where org_id = ${tx.orgId} and user_id = ${ctx.userId} order by at, id`,
      { name: 'message_rules.export', userId: ctx.userId },
    )
    found.push(...rows.map((row) => ({ ...row, at: row.at.toISOString() })))
  }
  ctx.archive.addRedactedJson('message-rules-found.json', found)
  ctx.count(MESSAGE_RULES_EXPORT_PART, found.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerMessageRulesExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', MESSAGE_RULES_EXPORT_PART, messageRulesPart)
  isRegistered = true
}
