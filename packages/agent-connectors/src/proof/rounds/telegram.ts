import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Round } from '../round.ts'
import { TEXT } from './help.ts'

/** A small blue picture: Telegram takes none of a single point. */
const PICTURE = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAEAAAABAAQMAAACQp+OdAAAABlBMVEUebr4AAABHFCqhAAAAD0lEQVR42mNgGAWjgHwAAAJAAAHgTR1EAAAAAElFTkSuQmCC'), (sign) => sign.charCodeAt(0))

const ID: DataSchema = { type: 'string', maxLength: 21 }

export const telegram: Round = {
  asks: {
    chat: { title: { en: 'The number of a chat in which the bot may write, such as yours. You have to write to the bot first', de: 'Die Nummer eines Chats, in den der Bot schreiben darf, zum Beispiel Ihres. Schreiben Sie dem Bot vorher' }, example: '4242424242', pattern: '^-?\\d{4,20}$' },
    group: { title: { en: 'The number of a group in which the bot is an administrator that may invite people', de: 'Die Nummer einer Gruppe, in der der Bot Administrator ist und einladen darf' }, example: '-1001234567890', pattern: '^-\\d{4,20}$' },
  },
  back: {
    ...Object.fromEntries(['send-message', 'send-file', 'send-picture', 'send-place', 'send-choices', 'send-poll', 'forward-message'].map((name) => [name, ({ chat, message }: any) => ['remove-message', { chat, message }] as const])),
    'make-invitation': ({ chat, link }) => ['end-invitation', { chat, link }],
  },
  // for 48 hours: https://core.telegram.org/bots/api#deletemessage
  tidies: { 'remove-message': { right: [], input: { type: 'object', properties: { chat: ID, message: ID }, required: ['chat', 'message'] }, request: { method: 'POST', path: '/deleteMessage', body: { chat_id: '${input.chat}', message_id: '${input.message}' } } } },
  // a chat with one person has nobody who leads it
  there: { 'list-admins': ({ group }) => ({ chat: group }), 'count-members': ({ group }) => ({ chat: group }) },
  async run({ given, read, make, change, part, refused, name, file }) {
    const chat = given('chat')
    await read('read-chat', { chat }, { has: { chat } })
    await make('send-message', { chat, text: name('a message <b>') }, { has: { chat } })
    await refused('read-chat', { chat: '4242' }, 'not_found')
    await read('read-chat-facts', { chat }, { has: { chat } })
    await part(async () => {
      const { message } = await make('send-message', { chat, text: name('one more message') })
      await change('change-message', { chat, message, text: name('one more message, **changed**'), marked: true })
      await change('pin-message', { chat, message, quiet: true })
      await change('unpin-message', { chat, message })
      await make('forward-message', { chat, from: chat, message })
      await change('delete-message', { chat, message })
    })
    await part(async () => {
      await make('send-file', { chat, file: file('Nexgile check.txt', TEXT, name('a file')), text: name('a file') })
      await make('send-picture', { chat, picture: file('Nexgile check.png', 'image/png', PICTURE), text: name('a picture') })
      await make('send-place', { chat, latitude: '52.516275', longitude: '13.377704', title: name('a place'), address: 'Pariser Platz, Berlin' })
    })
    await part(async () => {
      const { message } = await make('send-choices', { chat, text: name('a question'), choices: [{ choice: 'yes', title: 'Yes' }, { choice: 'no', title: 'No' }] })
      // nobody has pressed yet, and no program can
      await read('read-choice', { chat, message }, { has: { isAnswered: false } })
    })
    await part(async () => {
      const { poll, message } = await make('send-poll', { chat, question: name('a poll'), choices: ['At six', 'At eight'] })
      await read('read-poll', { poll })
      await change('end-poll', { chat, message }, { has: { poll, isOver: true } })
    })
    await part(async () => {
      const group = given('group')
      await read('list-admins', { chat: group })
      await read('count-members', { chat: group })
      const { link } = await make('make-invitation', { chat: group, name: 'Nexgile check', most: 1 }, { unnamed: 'an invitation has a name of at most 32 signs' })
      await change('end-invitation', { chat: group, link })
    })
  },
}
