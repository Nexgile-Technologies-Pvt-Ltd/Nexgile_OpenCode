import type { DataSchema } from '@nexgile/agent-spec/schema'
import { about, type Round } from '../round.ts'
import { has } from './help.ts'

const ID: DataSchema = { type: 'string', maxLength: 20 }

export const discord: Round = {
  asks: { channel: { title: { en: 'The number of a channel in which the check may write', de: 'Die Nummer eines Kanals, in den die Prüfung schreiben darf' }, example: '1100000000000000001', pattern: '^\\d{17,20}$' } },
  back: { 'send-message': ({ channel, message }) => ['remove-message', { channel, message }] },
  // https://docs.discord.com/developers/resources/message#delete-message
  tidies: { 'remove-message': { right: [], input: { type: 'object', properties: { channel: ID, message: ID }, required: ['channel', 'message'] }, request: { method: 'DELETE', path: '/channels/{channel}/messages/{message}' } } },
  async run({ given, read, make, refused, name }) {
    const channel = given('channel')
    const { message } = await make('send-message', { channel, text: name('a message') })
    const answer = await make('send-message', { channel, text: name('an answer'), answerTo: message })
    await read('read-messages', { channel }, { has: about([message, answer], (all: any[]) => has('message', message)(all) && all.some((one) => one.message === answer.message && one.answerTo === message)) })
    await refused('read-messages', { channel: '1100000000000009999' }, 'not_found')
  },
}
