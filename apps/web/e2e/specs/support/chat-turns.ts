/**
 * Ending an agent chat's answer without a runner (GRN-3.1, GRN-3.2): the answer a question started stays `streaming`
 * when no runner takes its turn; these helpers end it as a turn that asked ends, with the stack's own database login
 * (`infra/.env.local`, never printed), as the chat history tests end an answer. The ids and texts are the test's own.
 */
import type { AgentChatProposal, AgentChatQuestion } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'
import type { ScriptedModel } from '../../support/fixtures.ts'
import { clientOf, type SpecsTeam } from './specs-fixtures.ts'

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

/**
 * Ends the answer of a chat: `statement` changes its row and tells the listeners, one row for each answer that it ended. The page shows
 * its words, and the chat's address, before the server has the question, so the answer may only come a moment later: it is waited for.
 */
async function endAnswer(statement: string): Promise<void> {
  const ended = await platformScript(['-e', [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const until = Date.now() + 15_000',
    'let rows = []',
    `while (rows.length === 0 && Date.now() < until) { rows = await sql.unsafe(${JSON.stringify(statement)}); if (rows.length === 0) await Bun.sleep(150) }`,
    'await sql.close()',
    'console.log(rows.length)',
  ].join('\n')])
  if (ended.trim() === '0') console.log('[web-e2e] no answer of this chat was being written, so none was ended')
}

export const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` with `text` and the card, as a turn that asked ends: the row, then the notification. */
export async function finishWithCard(chatId: string, text: string, questions: readonly AgentChatQuestion[]): Promise<void> {
  await endAnswer(
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, questions = ${literal(JSON.stringify(questions))}::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  )
}

/**
 * The chat's streaming answer ends `done` with `text`, and the card and the proposals the turn stored: the row, then the
 * notification. A stack that has no runner at all (`local:dev`) failed the answer already: a page that is opened then shows it.
 */
export async function finishWith(chatId: string, text: string, stored: { questions?: readonly AgentChatQuestion[]; proposals?: readonly AgentChatProposal[] }): Promise<void> {
  const sets = [`status = 'done'`, `error_code = null`, `text = ${literal(text)}`, `seq = seq + 1`, `finished_at = now()`]
  if (stored.questions) sets.push(`questions = ${literal(JSON.stringify(stored.questions))}::jsonb`)
  if (stored.proposals) sets.push(`proposals = ${literal(JSON.stringify(stored.proposals))}::jsonb`)
  await endAnswer(
    `with m as (update spec_agent_chat_messages set ${sets.join(', ')}
       where chat_id = ${literal(chatId)} and role = 'agent' and status in ('streaming', 'failed') returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  )
}

/**
 * The organisation's shared AI connection, which a question needs. `contextWindow` is what an administrator enters for a real
 * model of an own server, else 131,072 tokens: too few for Reverse engineering, whose request takes 100,000 before any work.
 * `prices` are US dollars for a million tokens; without them nothing on a page says what work costs.
 */
export async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'> & { contextWindow?: number; prices?: { inputPrice: number; outputPrice: number } }): Promise<void> {
  const client = clientOf(team)
  const details = { ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}), ...model.prices }
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], ...(Object.keys(details).length > 0 ? { modelDetails: { [model.model]: details } } : {}), defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/**
 * The chat's streaming answer ends as the server ends a turn whose agent wrote `text`: its markers of citations are looked
 * up in the project with the rights of the chat's owner (`resolveCitations`). For a stack without a runner; the kill switches
 * are on in it. TRC-8: `read` names the chapters of a knowledge file that the agent opened meanwhile, by their headings.
 */
export async function finishCiting(orgId: string, chatId: string, text: string, read?: { fileId: string; chapters: readonly string[] }): Promise<void> {
  const out = await platformScript(['-e', [
    "import { AGENT_CHAT_LIMITS, removeAgentChatMarkers, parseAgentChatCitations } from '@nexgile/shared/specs/agent-chat-prompt'",
    "import { loadConfig } from './src/config.ts'",
    "import { connectDatabase } from './src/database.ts'",
    "import { resolveCitations } from './src/specs/agent-chat/citations.ts'",
    "import { fileOutline, titlesOf } from './src/knowledge/outline/outline.ts'",
    "import { forgetReader, noteRead, readsOf } from './src/knowledge/outline/reads.ts'",
    'const db = await connectDatabase(loadConfig(process.env))',
    `const { orgId, chatId, text, read } = ${JSON.stringify({ orgId, chatId, text, read })}`,
    // the server ends it for the person of the chat, whose private pages (KNW-3) nobody else can cite
    'const [asker] = await db.withOrg(orgId, (tx) => tx.named(\'e2e.asker\')`select user_id as "userId" from spec_agent_chats where id = ${chatId}`)',
    'const ended = await db.withOrg(orgId, async (tx) => {',
    '  const [m] = await tx.named(\'e2e.answer\')`select m.id, c.user_id as "userId", c.project_id as "projectId" from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id where m.chat_id = ${chatId} and m.role = \'agent\' and m.status in (\'streaming\', \'failed\')`',
    '  if (!m) return 0',
    '  const { citations, dropped } = await resolveCitations(tx, { userId: m.userId, projectId: m.projectId, chatId, messageId: m.id }, parseAgentChatCitations(text))',
    '  const reader = { messageId: m.id }',
    '  if (read) {',
    '    const outline = await fileOutline(tx, read.fileId)',
    '    const titles = await titlesOf(tx, read.fileId, outline.chapters)',
    '    const opened = outline.chapters.filter((_, i) => read.chapters.includes(titles[i]))',
    '    if (opened.length !== read.chapters.length) throw new Error("a chapter is not in the file")',
    '    await noteRead(tx, reader, read.fileId, outline.reading, opened.flatMap((e) => Array.from({ length: e.to - e.from }, (_, i) => e.from + i)))',
    '  }',
    '  const chapters = await readsOf(tx, reader)',
    '  await forgetReader(tx, reader)',
    '  const [done] = await tx.named(\'e2e.finish\')`update spec_agent_chat_messages set status = \'done\', error_code = null, text = ${removeAgentChatMarkers(text, dropped)}, citations = ${JSON.stringify(citations)}::text::jsonb, knowledge_read = ${chapters.length > 0 ? JSON.stringify(chapters) : null}::text::jsonb, seq = seq + 1, finished_at = now() where id = ${m.id} returning seq`',
    "  await tx.named('e2e.notify')`select pg_notify('agent_chat', ${`${chatId}:${m.id}:${done.seq}`})`",
    '  return citations.length',
    "}, { name: 'e2e.answer', userId: asker.userId })",
    'await db.close()',
    'console.log(JSON.stringify({ ended }))',
  ].join('\n')])
  if (!out.includes('"ended"')) throw new Error('the answer was not ended')
}
