/** ACR-5 (#2460): a chat in which somebody asked a database about rows that only they may see. The question is put into the record; who asks how is tested in `src/data-connections`. */
import type { SQL } from 'bun'

export async function ownAnswer(admin: SQL, { orgId, workspaceId, personId, chatId, isOwn = true }: { orgId: string; workspaceId: string; personId: string; chatId: string; isOwn?: boolean }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await admin`
    insert into data_questions (org_id, id, connection_id, connection_name, user_id, workspace_id, session_id, chat_id, title, statement, state, tables, own_rows, asked_at, seen_at)
    values (${orgId}, ${id}, ${Bun.randomUUIDv7()}, 'ERP', ${personId}, ${workspaceId}, 'helper', ${chatId}, 'Turnover', 'select 1', 'ok', ${['erp.invoices']}::jsonb, ${isOwn}, now(), now())`
  return id
}
