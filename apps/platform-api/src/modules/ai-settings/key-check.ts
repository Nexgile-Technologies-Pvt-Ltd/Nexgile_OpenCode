/**
 * Whether the provider answers with the key of a connection (`ai.connections.check`): somebody who has just pasted a key reads
 * it at once, and not from the first agent that fails (docs/cloud/organisation-ai.md, "Whether a key works").
 *
 * One tiny question goes to one model, the way the chat of Cowork asks (cowork-models.ts): the key leaves only for the
 * provider's own address. A connection with another address, which only a workspace reaches, is not tried. What the answer
 * cost is counted like the chat's. Nothing of the provider's own words leaves here, they may repeat the key.
 */
import type { OrgTx } from '@nexgile/db'
import { AI_KEY_CHECK_SECONDS, type AiKeyCheck } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { apiKeyOf, recordTokens, selectChatModel, type Connection } from './cowork.ts'
import { askModel, ChatProblem, type ChatFailure } from './cowork-models.ts'
import { readAiPolicy } from './service.ts'

const QUESTION = { turns: [], message: 'Are you there? Answer with the one word yes.' }
const INSTRUCTIONS = 'Somebody checks whether a connection works. Answer with one word. Never call a tool.'

/** What a failure says of the key. A provider that filters its answer has taken the key. */
const RESULT_OF: Readonly<Record<ChatFailure, AiKeyCheck['result']>> = {
  credentials: 'credentials', balance: 'balance', limited: 'limited', model: 'model', filtered: 'works', too_long: 'works', timeout: 'no_answer', provider: 'no_answer',
}

async function toAsk(deps: AppDeps, tx: OrgTx, connectionId: string, userId: string) {
  // It is a call to a model like every other one
  await deps.usage.budgets.requireRoom(tx, { userId, work: 'chat' })
  const [row] = await tx.named('ai_settings.key_check')<Connection>`
    select id, preset_id, provider_type, base_url, models, default_model, model_details, key_ciphertext from org_ai_connections
    where org_id = ${tx.orgId} and id = ${connectionId}`
  if (!row) throw new ApiError('not_found')
  const selected = selectChatModel([row], (await readAiPolicy(tx)).allowedModels)
  return selected && { ...selected, apiKey: await apiKeyOf(deps, tx, row) }
}

export async function checkKey(deps: AppDeps, about: { orgId: string; connectionId: string; userId: string }, signal: AbortSignal, seconds = AI_KEY_CHECK_SECONDS): Promise<AiKeyCheck> {
  const { orgId, connectionId, userId } = about
  const selected = await deps.db.withOrg(orgId, tx => toAsk(deps, tx, connectionId, userId), { userId, name: 'ai_settings.key_check' })
  if (!selected) return { result: 'not_tried', model: null }
  const { model, asked, priced, apiKey, row } = selected
  const count = (usage: Parameters<typeof recordTokens>[2]) => recordTokens(deps, { orgId, userId, model, priced, turnId: crypto.randomUUID() }, usage)
  try {
    const { usage } = await askModel(asked, QUESTION, { instructions: INSTRUCTIONS, apiKey, signal: AbortSignal.any([signal, AbortSignal.timeout(seconds * 1000)]), onText: () => {} })
    await count(usage)
    return { result: 'works', model }
  } catch (cause) {
    const problem = cause instanceof ChatProblem ? cause : null
    if (problem?.usage) await count(problem.usage)
    const result = problem ? RESULT_OF[problem.code] : 'no_answer'
    deps.logger.info('An AI connection was checked and did not answer', { event: 'ai_connection_checked', org_id: orgId, preset: row.preset_id, model, result, status: problem?.status ?? null })
    return { result, model }
  }
}
