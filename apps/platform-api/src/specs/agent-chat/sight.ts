/**
 * DPH-8: whether the model of an answer can look at a picture, and which others can (`seesPictures`). Null when nobody knows: Nexgile's own
 * model, and one that no catalogue has.
 */
import { NEXGILE_MODEL, type ModelReader, type OrgTx } from '@nexgile/db'
import type { AgentModelOption } from '@nexgile/platform-client'
import { agentModelsOf, choiceOfChat } from './models.ts'

export interface TurnSight {
  sees: boolean | null
  /** The model of the answer; null when nobody knows it. */
  model: string | null
  /** The project's models that can look at a picture. */
  others: AgentModelOption[]
}

const UNKNOWN: TurnSight = { sees: null, model: null, others: [] }

/** What an answer's own model can do, and which others can: the one that its chat's word stood for (TIM-2), else the chat's own. `reader`: whose the answer's model is (the turn knows it). */
export async function sightOfTurn(tx: OrgTx, { chatId, messageId, projectId, reader }: { chatId: string; messageId: string; projectId: string; reader: ModelReader | undefined }): Promise<TurnSight> {
  if (reader === NEXGILE_MODEL) return UNKNOWN
  const [chat] = await tx.named('specs.agent_chat.sight')<{ modelConnection: string | null; modelId: string | null }>`
    select coalesce(m.answer_model ->> 'connection', c.model_connection) as "modelConnection", coalesce(m.answer_model ->> 'model', c.model_id) as "modelId"
    from spec_agent_chats c left join spec_agent_chat_messages m on m.org_id = c.org_id and m.chat_id = c.id and m.id = ${messageId}
    where c.org_id = ${tx.orgId} and c.id = ${chatId}`
  const list = await agentModelsOf(tx, projectId)
  const choice = choiceOfChat(chat ?? null)
  const own = (choice && list.models.find((m) => m.connection === choice.connection && m.model === choice.model)) ?? list.default
  if (!own || own.model === null) return UNKNOWN
  return { sees: own.seesPictures ?? null, model: own.model, others: list.models.filter((m) => m.seesPictures === true) }
}

const MODELS_NAMED = 3

/** What a tool says in place of a picture that the model of the answer cannot look at. */
export function cannotSeeText({ model, others }: TurnSight): string {
  const names = [...new Set(others.map((m) => m.model))]
  const can = names.length === 0 ? 'No model of this project can: an administrator adds one under Settings, AI models' : `${names.slice(0, MODELS_NAMED).join(', ')}${names.length > MODELS_NAMED ? ` and ${names.length - MODELS_NAMED} more` : ''} can: the person chooses it under the question box`
  return `this model${model ? ` (${model})` : ''} cannot look at pictures. ${can}. Say that first, in one sentence, and write nothing about what the picture may show`
}
