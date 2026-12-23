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

export const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The chat's streaming answer ends `done` with `text` and the card, as a turn that asked ends: the row, then the notification. */
export async function finishWithCard(chatId: string, text: string, questions: readonly AgentChatQuestion[]): Promise<void> {
  await systemSql([
    `with m as (update spec_agent_chat_messages set status = 'done', text = ${literal(text)}, questions = ${literal(JSON.stringify(questions))}::jsonb, seq = seq + 1, finished_at = now()
       where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/**
 * The chat's streaming answer ends `done` with `text`, and the card and the proposals the turn stored: the row, then the
 * notification. A stack that has no runner at all (`local:dev`) failed the answer already: a page that is opened then shows it.
 */
export async function finishWith(chatId: string, text: string, stored: { questions?: readonly AgentChatQuestion[]; proposals?: readonly AgentChatProposal[] }): Promise<void> {
  const sets = [`status = 'done'`, `error_code = null`, `text = ${literal(text)}`, `seq = seq + 1`, `finished_at = now()`]
  if (stored.questions) sets.push(`questions = ${literal(JSON.stringify(stored.questions))}::jsonb`)
  if (stored.proposals) sets.push(`proposals = ${literal(JSON.stringify(stored.proposals))}::jsonb`)
  await systemSql([
    `with m as (update spec_agent_chat_messages set ${sets.join(', ')}
       where chat_id = ${literal(chatId)} and role = 'agent' and status in ('streaming', 'failed') returning id, chat_id, seq)
     select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
  ])
}

/** The organisation's shared AI connection, which a question needs (the answers here never reach a model). */
export async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}
