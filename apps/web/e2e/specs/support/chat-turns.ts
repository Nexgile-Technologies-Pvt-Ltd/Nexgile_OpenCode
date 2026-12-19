/**
 * Ending an agent chat's answer without a runner (GRN-3.1, GRN-3.2): the answer a question started stays `streaming`
 * when no runner takes its turn; these helpers end it as a turn that asked ends, with the stack's own database login
 * (`infra/.env.local`, never printed), as the chat history tests end an answer. The ids and texts are the test's own.
 */
import type { AgentChatQuestion } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'

/** Runs SQL with the stack's own database login; prints nothing of the login. */
export async function systemSql(statements: string[]): Promise<string> {
  const code = [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const out = []',
    `for (const q of ${JSON.stringify(statements)}) out.push(await sql.unsafe(q))`,
    'await sql.close()',
    'console.log(JSON.stringify(out))',
  ].join('\n')
  return platformScript(['-e', code])
}

export const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` with `text` and the card, as a turn that asked ends: the row, then the notification. */
export async function finishWithCard(chatId: string, text: string, questions: readonly AgentChatQuestion[]): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, questions = ${literal(JSON.stringify(questions))}::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}
