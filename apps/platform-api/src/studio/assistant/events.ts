/** The answers of Studio's assistant while they are written (STU-3), as the chats of Specs send theirs (specs/agent-chat/events.ts). */
import { roleAllows } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import { AnswerStreams, type AnswerSource, type AnswerStreamsDeps } from '../../specs/agent-chat/streams.ts'
import { findChat, findMessage, lastAnswer, messageJson, roleOf, STUDIO_CHAT_CHANNEL, type MessageRow } from './store.ts'

const STUDIO_CHATS: AnswerSource<MessageRow> = {
  name: 'studio.assistant',
  channel: STUDIO_CHAT_CHANNEL,
  async own(tx, chatId, userId) {
    const chat = await findChat(tx, chatId)
    if (chat?.userId !== userId) throw new ApiError('not_found', 'There is no such chat.')
    return chat
  },
  latest: lastAnswer,
  async read(tx, { id, userId }, at) {
    const chat = await findChat(tx, id)
    const role = await roleOf(tx, userId)
    if (chat?.userId !== userId || !role || !roleAllows(role, 'studio.package.edit')) return null
    const followed = at && !at.done ? await findMessage(tx, at.messageId) : null
    const latest = await lastAnswer(tx, id)
    const answers = [followed?.chatId === id && followed.role === 'assistant' ? followed : null, latest?.id === followed?.id ? null : latest]
    return { answers: answers.filter((answer) => answer !== null), done: (answer) => ({ message: messageJson(answer) }) }
  },
  extra: ({ rounds, reading }) => (rounds > 0 || reading ? { ...(rounds > 0 && { rounds }), ...(reading && { reading }) } : null),
}

export class StudioChatStreams extends AnswerStreams<MessageRow> {
  constructor(deps: AnswerStreamsDeps) {
    super(deps, STUDIO_CHATS)
  }
}
