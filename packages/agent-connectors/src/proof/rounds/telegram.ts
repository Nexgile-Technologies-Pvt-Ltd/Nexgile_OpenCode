import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Round } from '../round.ts'

const ID: DataSchema = { type: 'string', maxLength: 21 }

export const telegram: Round = {
  asks: { chat: { title: { en: 'The number of a chat in which the bot may write, such as yours. You have to write to the bot first', de: 'Die Nummer eines Chats, in den der Bot schreiben darf, zum Beispiel Ihres. Schreiben Sie dem Bot vorher' }, example: '4242424242', pattern: '^-?\\d{4,20}$' } },
  back: { 'send-message': ({ chat, message }) => ['remove-message', { chat, message }] },
  // for 48 hours: https://core.telegram.org/bots/api#deletemessage
  tidies: { 'remove-message': { right: [], input: { type: 'object', properties: { chat: ID, message: ID }, required: ['chat', 'message'] }, request: { method: 'POST', path: '/deleteMessage', body: { chat_id: '${input.chat}', message_id: '${input.message}' } } } },
  async run({ given, read, make, refused, name }) {
    const chat = given('chat')
    await read('read-chat', { chat }, { has: { chat } })
    await make('send-message', { chat, text: name('a message <b>') }, { has: { chat } })
    await refused('read-chat', { chat: '4242' }, 'not_found')
  },
}
