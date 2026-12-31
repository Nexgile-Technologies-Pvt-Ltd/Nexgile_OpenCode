/**
 * DOR-4 in a person's own export: `chat-accounts.json`, the accounts in chat programs that they linked. The organisation's export has everybody's,
 * with the channels and what holds there (privacy/export-cowork-tables.ts). The columns are `EXPORTED_COLUMNS.personal`.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

export const CHAT_ACCOUNTS_EXPORT_PART = 'chat_accounts'

interface Linked {
  kind: string
  program: string
  outsideId: string
  name: string
  linkedAt: Date | null
  lastMessageAt: Date | null
}

export async function chatAccountsPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('cowork_chat.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'cowork_chat.export_orgs' },
  )
  const accounts: object[] = []
  for (const { id: orgId } of orgs) {
    const rows = await ctx.db.withOrg(
      orgId,
      (tx) => tx.named('cowork_chat.export_accounts')<Linked>`
        select p.kind, p.name as program, a.outside_id as "outsideId", a.name, a.linked_at as "linkedAt", a.last_message_at as "lastMessageAt"
        from cowork_chat_accounts a join cowork_chat_programs p on p.org_id = a.org_id and p.id = a.program_id
        where a.org_id = ${tx.orgId} and a.user_id = ${ctx.userId} order by a.linked_at, a.id`,
      { name: 'cowork_chat.export_accounts', userId: ctx.userId },
    )
    accounts.push(...rows.map(({ linkedAt, lastMessageAt, ...row }) => ({ orgId, ...row, linkedAt: linkedAt?.toISOString() ?? null, lastMessageAt: lastMessageAt?.toISOString() ?? null })))
  }
  ctx.archive.addRedactedJson('chat-accounts.json', { accounts })
  ctx.count(CHAT_ACCOUNTS_EXPORT_PART, accounts.length)
}

let isRegistered = false

/** Adds the part to every personal export, once in a process (main.ts, at the start of the worker). */
export function registerChatAccountsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', CHAT_ACCOUNTS_EXPORT_PART, chatAccountsPart)
  isRegistered = true
}
