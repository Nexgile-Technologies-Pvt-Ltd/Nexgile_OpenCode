/** Chats with the agent that somebody shared on a work item, put there as the app leaves them, for tests that need no model for them. */
import { platformScript } from '../../support/admin.ts'

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the rows are the test's own. */
export const systemSql = (statements: string[]) =>
  platformScript(['-e', ['const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })', `for (const q of ${JSON.stringify(statements)}) await sql.unsafe(q)`, 'await sql.close()'].join('\n')])

export const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

/** A chat that its owner shared on an item. */
export function sharedChat(at: { orgId: string; projectId: string; itemId: string }, by: string, days: number, title: string, said: string[]): { id: string; sql: string } {
  const id = crypto.randomUUID()
  const message = (role: 'person' | 'agent', text: string) => ({ role, text, status: 'done', citations: [], skills: [], createdAt: daysAgo(days) })
  const messages = said.flatMap((text, i) => [message('person', text), message('agent', `Here is answer ${i + 1}.`)])
  return {
    id,
    sql: `insert into spec_work_item_shared_chats (id, org_id, project_id, item_id, chat_id, title, message_count, messages, text_chars, shared_by, shared_at)
      values ('${id}', '${at.orgId}', '${at.projectId}', '${at.itemId}', '${crypto.randomUUID()}', '${title}', ${messages.length}, '${JSON.stringify(messages)}'::jsonb, 100, '${by}', '${daysAgo(days)}')`,
  }
}
