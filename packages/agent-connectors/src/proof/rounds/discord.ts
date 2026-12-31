import type { DataSchema } from '@nexgile/agent-spec/schema'
import { about, type Round } from '../round.ts'
import { always, has, TEXT } from './help.ts'

const ID: DataSchema = { type: 'string', maxLength: 20 }

export const discord: Round = {
  asks: { channel: { title: { en: 'The number of a channel in which the check may write', de: 'Die Nummer eines Kanals, in den die Prüfung schreiben darf' }, example: '1100000000000000001', pattern: '^\\d{17,20}$' },
    server: { title: { en: 'The number of the server in which this channel is', de: 'Die Nummer des Servers, in dem dieser Kanal ist' }, example: '1100000000000000000', pattern: '^\\d{17,20}$' },
    role: { title: { en: 'The number of a role that the check may give to the bot itself and take again, such as “Guest”. It stands below the role of the bot', de: 'Die Nummer einer Rolle, die die Prüfung dem Bot selbst geben und wieder nehmen darf, zum Beispiel „Gast“. Sie steht unter der Rolle des Bots' }, example: '1100000000000000102', pattern: '^\\d{17,20}$' },
  },
  back: {
    ...Object.fromEntries(['send-message', 'answer-message', 'send-file'].map((name) => [name, ({ channel, message }: any) => ['remove-message', { channel, message }] as const])),
    'make-thread': ({ thread }) => ['delete-channel', { channel: thread }], 'make-channel': ({ channel }) => ['delete-channel', { channel }],
  },
  // https://docs.discord.com/developers/resources/message#delete-message
  tidies: { 'remove-message': { right: [], input: { type: 'object', properties: { channel: ID, message: ID }, required: ['channel', 'message'] }, request: { method: 'DELETE', path: '/channels/{channel}/messages/{message}' } } },
  async run({ account, given, read, make, change, part, pick, refused, name, file }) {
    const channel = given('channel')
    const { message } = await make('send-message', { channel, text: name('a message') })
    const answer = await make('send-message', { channel, text: name('an answer'), answerTo: message })
    await read('read-messages', { channel }, { has: about([message, answer], (all: any[]) => has('message', message)(all) && all.some((one) => one.message === answer.message && one.answerTo === message)) })
    await refused('read-messages', { channel: '1100000000000009999' }, 'not_found')
    await part(async () => {
      const { message: own } = await make('answer-message', { channel, message, text: name('one more answer') })
      const { before } = await change('change-message', { channel, message: own, text: name('one more answer, changed') })
      await change('put-text-back', { channel, message: own, before })
      await change('react', { channel, message: own, emoji: '👍' })
      await change('take-reaction-back', { channel, message: own, emoji: '👍' })
      await change('delete-message', { channel, message: own })
    })
    await part(async () => {
      const { message: with_file } = await make('send-file', { channel, file: file('Nexgile check.txt', TEXT, name('a file')), text: name('a message with a file') })
      await read('read-messages', { channel }, { has: about(with_file, (all: any[]) => all.some((one) => one.message === with_file && one.files?.length === 1)) })
    })
    await part(async () => {
      const { thread } = await make('make-thread', { channel, name: name('a thread') })
      await make('send-message', { channel: thread, text: name('a message in the thread') })
      await change('delete-channel', { channel: thread })
    })
    await part(async () => {
      const server = given('server')
      await read('read-server', { server }, { has: { server } })
      const made = await make('make-channel', { server, name: name('a channel'), onlyForPeople: [account.id] }, { has: { isClosed: true } })
      await read('list-channels', { server }, { has: has('channel', made.channel) })
    })
    await part(async () => {
      const server = given('server')
      const { person } = pick(await read('list-members', { server, beginsWith: account.name.slice(0, 4) }), ({ person: one }: any) => one === account.id, 'the account of the connection among the colleagues')
      const role = given('role')
      const { changed } = await change('give-role', { server, person, role }, { has: { role } })
      await read('read-member', { server, person }, { has: { roles: has('role', role) } as never })
      // one that it had before stays
      if (changed) await change('take-role', { server, person, role })
    })
  },
}
