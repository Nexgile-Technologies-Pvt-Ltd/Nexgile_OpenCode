import type { DataSchema } from '@nexgile/agent-spec/schema'
import { about, type Round } from '../round.ts'
import { has, TEXT } from './help.ts'

const TS: DataSchema = { type: 'string', maxLength: 20 }

/** Nobody can take a message away with an action, but Slack lets whoever wrote it do so. */
export const slack: Round = {
  asks: {
    channel: { title: { en: 'The number of a channel in which the check may write. The account has to be in it', de: 'Die Nummer eines Kanals, in den die Prüfung schreiben darf. Das Konto muss darin sein' }, example: 'C0123456789', pattern: '^[CG][A-Z0-9]{8,20}$' },
    mail: { title: { en: 'Your own mail address in Slack. The check writes you one message', de: 'Ihre eigene Mail-Adresse in Slack. Die Prüfung schreibt Ihnen eine Nachricht' }, example: 'mia@example.com', pattern: '^\\S+@\\S+$' },
  },
  back: {
    'send-message': ({ message, channel }) => ['remove-message', { channel, message }],
    'answer-in-thread': ({ message, channel }) => ['remove-message', { channel, message }],
    'message-person': ({ message, channel }) => ['remove-message', { channel, message }],
    // whoever deletes a file leaves the message in which it stood
    'put-file': ({ file }, { channel }) => ({
      look: ['read-messages', { channel }], within: '1m', and: [['remove-file', { file }]],
      picks: (all: any[]) => all.filter((one) => one.files?.some((one: any) => one.file === file)).map(({ message }) => ['remove-message', { channel, message }]),
    }),
  },
  tidies: {
    // https://docs.slack.dev/reference/methods/chat.delete
    'remove-message': { right: ['chat:write'], input: { type: 'object', properties: { channel: { type: 'string', maxLength: 21 }, message: TS }, required: ['channel', 'message'] }, request: { method: 'POST', path: '/chat.delete', body: { channel: '${input.channel}', ts: '${input.message}' } } },
    // https://docs.slack.dev/reference/methods/files.delete
    'remove-file': { right: ['files:write'], input: { type: 'object', properties: { file: { type: 'string', maxLength: 21 } }, required: ['file'] }, request: { method: 'POST', path: '/files.delete', body: { file: '${input.file}' } } },
  },
  async run({ given, read, make, refused, name, file }) {
    const channel = given('channel')
    const { person } = await read('find-person', { mail: given('mail') })
    const { message } = await make('send-message', { channel, text: name('a message & more <b>'), call: [person] })
    await read('read-messages', { channel }, { has: about(message, (all: any[]) => all.some((one) => one.message === message && one.text.endsWith(name('a message & more <b>')))) })
    const answer = await make('answer-in-thread', { channel, thread: message, text: name('an answer') })
    await read('read-thread', { channel, thread: message }, { has: has('message', answer.message) })
    await make('message-person', { person, text: name('for you') })
    await read('find-messages', { words: name('a message') }, { within: '5m', has: has('message', message) })
    const { file: put } = await make('put-file', { channel, file: file('Nexgile check.txt', TEXT, name('a file')), title: name('a file'), text: name('a file') })
    await read('read-messages', { channel }, { within: '1m', has: about(put, (all: any[]) => all.some((one) => one.files?.some((one: any) => one.file === put))) })
    await refused('read-messages', { channel: 'C0NOWHERE99' }, 'not_found')
  },
}
