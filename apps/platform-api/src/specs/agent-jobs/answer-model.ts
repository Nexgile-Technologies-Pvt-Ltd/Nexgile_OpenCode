/** TIM-2: what an answer of the chat, or a job, keeps of the word that chose its model (`answer_model` of both tables). */
import { AnswerModel, type ModelWork } from '@nexgile/platform-client'

/** What an answer keeps of how it came to its model (`spec_agent_chat_messages.answer_model`): `AnswerModel` with what the prices are counted by. */
export interface StoredAnswerModel extends AnswerModel {
  work: ModelWork
  connection: string
}

/** What the API says of it; null for a row that is not as it was written. */
export function answerModelJson(stored: unknown): AnswerModel | null {
  if (typeof stored !== 'object' || stored === null) return null
  const { work: _work, connection: _connection, ...said } = stored as Record<string, unknown>
  const parsed = AnswerModel.safeParse(said)
  return parsed.success ? parsed.data : null
}
