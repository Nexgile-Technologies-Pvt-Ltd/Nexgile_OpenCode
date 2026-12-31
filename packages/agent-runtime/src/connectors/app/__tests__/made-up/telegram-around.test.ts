/** What else a bot does in Telegram (ACT-11, #2145): files, places, polls, buttons, messages that are there, and the chat itself. */
import { describe, expect, test } from 'bun:test'
import { markdownOf } from '@nexgile/agent-spec/text-tree'
import { SPECIAL } from '../../../../../../agent-connectors/src/run/texts/__tests__/special.ts'
import { DEV_TELEGRAM_BOT, PEOPLE, telegramUser } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const who = (key: string): string => String(telegramUser(PEOPLE.find((one) => one.key === key)!))
const [MIA, GROUP, BEFORE, NOBODY] = [who('mia'), '-1001700000001', '-700000001', '4242']
const CHATS = { chat: [MIA, GROUP, NOBODY] }
const CHANGES = ['send-message', 'send-file', 'send-picture', 'send-place', 'change-message', 'delete-message', 'pin-message', 'unpin-message', 'send-poll', 'end-poll', 'send-choices', 'make-invitation', 'end-invitation']
const world = madeUpWorld({ app: 'telegram', service: 'telegram', secretOf: () => DEV_TELEGRAM_BOT.token, person: 'mia', only: { ...Object.fromEntries(CHANGES.map((name) => [name, CHATS])), 'forward-message': { ...CHATS, from: CHATS.chat } } })
const { read, notRead, done, notDone, later, state, call, untilDone } = world
const meddle = (command: string, input: JsonObject): Promise<any> => Promise.resolve(world.apps.do('telegram', command, input))
const inGroup = async (): Promise<void> => { await meddle('group', { person: 'mia', add: true }) }
const sent = (id: string): any => state().messages.find((one: any) => String(one.id) === id)
const ours = (): any[] => state().messages.filter((one: any) => one.from === DEV_TELEGRAM_BOT.id || one.bot || one.from === DEV_TELEGRAM_BOT.username)
const file = (name: string, content: Uint8Array | number, type = 'application/pdf') => {
  const size = typeof content === 'number' ? content : content.byteLength
  return { files: new Map([['f1', { id: 'f1', name, mediaType: type, size, digest: 'x', read: async function* () { yield typeof content === 'number' ? new Uint8Array(content) : content } }]]) } as unknown as JsonObject
}
/** A picture of so many points: its head is enough for whoever asks how large it is. */
function png(width: number, height: number): Uint8Array {
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}
const literal = (text: string): string => markdownOf([{ kind: 'paragraph', inside: [{ kind: 'text', text }] }])

describe('a text in Telegram', () => {
  test('none of 60 texts with special signs breaks it, with a look around them and without one', async () => {
    await inGroup()
    for (const [index, text] of SPECIAL.entries()) {
      later(4_000)
      const { message } = await done('send-message', { chat: GROUP, text: index % 2 === 0 ? text : `**${literal(text)}**`, marked: index % 2 === 1 })
      expect([index, sent(message).text]).toEqual([index, text])
      expect([index, sent(message).entities.map(({ type, offset, length }: any) => [type, offset, length])]).toEqual([index, index % 2 === 0 ? [] : [['bold', 0, text.trimEnd().length]]])
    }
  })
  test('a long one goes in several messages, cut behind a sentence, and names them all', async () => {
    await inGroup()
    const text = '包裹今天早上已经送到仓库了。请联系客户，确认新的地址！'.repeat(200).slice(0, 5_000)
    const made = await done('send-message', { chat: GROUP, text, marked: true })
    expect(made.messages).toHaveLength(2)
    expect(made.message).toBe(made.messages[0])
    expect(made.messages.map((id: string) => sent(id).text).join('')).toBe(text)
    expect(sent(made.messages[0]).text.at(-1)).toMatch(/[。！]/)
  })
})

describe('files, pictures and places', () => {
  test('stand in the chat with the words below them', async () => {
    await inGroup()
    const tour = await done('send-file', { chat: GROUP, file: 'f1', text: 'The tour of **today**', marked: true }, file('tour.pdf', new Uint8Array(1_000)))
    expect(sent(tour.message)).toMatchObject({ file: 'tour.pdf', text: 'The tour of today', entities: [{ type: 'bold' }] })
    const photo = await done('send-picture', { chat: GROUP, picture: 'f1', answerTo: tour.message }, file('gate.png', png(640, 480), 'image/png'))
    expect(sent(photo.message)).toMatchObject({ file: 'gate.png' })
    const place = await done('send-place', { chat: GROUP, latitude: '52.516275', longitude: '13.377704', title: 'Gate 4', address: 'Pariser Platz, Berlin' })
    expect(JSON.stringify(sent(place.message))).toContain('Pariser Platz')
    await done('send-place', { chat: GROUP, latitude: '52.516275', longitude: '13.377704' })
  })
  test('are refused before anything is sent when Telegram would not take them', async () => {
    await inGroup()
    await notDone('send-file', { chat: GROUP, file: 'f1' }, /50 MB/, 'bad_input', file('film.mov', 50 * 2 ** 20 + 1))
    await notDone('send-file', { chat: GROUP, file: 'f1', text: 'x'.repeat(1_025) }, /1,?024/, 'bad_input', file('a.pdf', 10))
    await notDone('send-picture', { chat: GROUP, picture: 'f1' }, /10 MB/, 'bad_input', file('big.png', Buffer.concat([png(10, 10), Buffer.alloc(10 * 2 ** 20)]), 'image/png'))
    await notDone('send-picture', { chat: GROUP, picture: 'f1' }, /10,?000|send-file/, 'bad_input', file('wide.png', png(9_000, 2_000), 'image/png'))
    await notDone('send-picture', { chat: GROUP, picture: 'f1' }, /20|send-file/, 'bad_input', file('line.png', png(2_100, 100), 'image/png'))
    await notDone('send-picture', { chat: GROUP, picture: 'f1' }, /picture/, 'bad_input', file('text.png', Buffer.from('no picture'), 'image/png'))
    await notDone('send-place', { chat: GROUP, latitude: '91', longitude: '13' }, /./)
    await notDone('send-place', { chat: GROUP, latitude: '52.5', longitude: '-181' }, /./)
  })
})

describe('a poll', () => {
  const QUESTION = { chat: GROUP, question: 'When shall we load?', choices: ['At six', 'At eight', 'Not today'], showsNames: true }
  test('is answered by three people and read, also after one of them thought again', async () => {
    await inGroup()
    const { poll, message } = await done('send-poll', QUESTION)
    expect(await read('read-poll', { poll })).toMatchObject({ isHeard: false, answers: [] })
    await meddle('vote', { person: 'mia', message_id: Number(message), choices: [0] })
    await meddle('vote', { person: 'eddie', message_id: Number(message), choices: [1] })
    await meddle('vote', { person: 'olivia', message_id: Number(message), choices: [1] })
    expect(await read('read-poll', { poll })).toMatchObject({
      isHeard: true, isOver: false, voters: 3, question: QUESTION.question, choices: [{ choice: 'At six', votes: 1 }, { choice: 'At eight', votes: 2 }, { choice: 'Not today', votes: 0 }],
      answers: [{ person: MIA, name: 'Mia Member', choices: ['At six'] }, { person: who('eddie'), choices: ['At eight'] }, { person: who('olivia'), choices: ['At eight'] }],
    })
    await meddle('vote', { person: 'mia', message_id: Number(message), choices: [] })
    const now = await read('read-poll', { poll })
    expect([now.voters, now.answers.length]).toEqual([2, 2])
    // whoever ends it gets the result, without what Telegram keeps for a day only
    expect(await done('end-poll', { chat: GROUP, message })).toMatchObject({ poll, isOver: true, voters: 2, choices: [{ votes: 0 }, { votes: 2 }, { votes: 0 }] })
    await notDone('end-poll', { chat: GROUP, message }, /already been closed/, 'server_refused')
  })
  test('has what Telegram takes, and nothing else is sent', async () => {
    await inGroup()
    await notDone('send-poll', { ...QUESTION, choices: ['Only one'] }, /./)
    await notDone('send-poll', { ...QUESTION, choices: Array.from({ length: 13 }, (_, index) => `Choice ${index}`) }, /./)
    await notDone('send-poll', { ...QUESTION, choices: ['At six', 'At six'] }, /each of them something else/)
    await notDone('send-poll', { ...QUESTION, choices: ['x'.repeat(101), 'b'] }, /./)
    await notDone('send-poll', { ...QUESTION, question: 'x'.repeat(301) }, /./)
    await notDone('send-poll', { ...QUESTION, endsAt: '2027-03-30T09:00:00Z' }, /./)
  })
  test('that ends by itself is over', async () => {
    await inGroup()
    const { message } = await done('send-poll', { ...QUESTION, endsAt: '2027-03-31T10:00:00Z' })
    expect(sent(message)).toBeDefined()
    await notDone('send-poll', { ...QUESTION, endsAt: '2029-03-31T10:00:00Z' }, /./)
  })
})

describe('a question with buttons', () => {
  const ASKED = { chat: GROUP, text: 'The parcel for Kim Example came back. What shall happen?', choices: [{ choice: 'again', title: 'Send again' }, { choice: 'money', title: 'Money back' }] }
  const press = (message: string, person: string, title: string) => {
    const button = sent(message).keyboard.flat().find((one: any) => one.text === title)
    return meddle('press', { person, message_id: Number(message), data: button.callback_data })
  }
  test('says who pressed which one first', async () => {
    await inGroup()
    const { message } = await done('send-choices', ASKED)
    const other = await done('send-choices', { ...ASKED, text: 'And the one for Alex?' })
    expect(await read('read-choice', { chat: GROUP, message })).toEqual<unknown>({ isAnswered: false, choice: null, person: null, name: null, all: [] })
    await press(message, 'mia', 'Send again')
    await press(message, 'eddie', 'Money back')
    expect(await read('read-choice', { chat: GROUP, message })).toEqual<unknown>({ isAnswered: true, choice: 'again', person: MIA, name: 'Mia Member', all: [{ choice: 'again', person: MIA, name: 'Mia Member' }, { choice: 'money', person: who('eddie'), name: 'Eddie Editor' }] })
    expect(await read('read-choice', { chat: GROUP, message: other.message })).toMatchObject({ isAnswered: false })
    // the buttons go when the text is written anew without them
    await done('change-message', { chat: GROUP, message, text: 'It is sent again. Thank you!' })
    expect([sent(message).text, JSON.stringify(sent(message))]).toEqual(['It is sent again. Thank you!', expect.not.stringContaining('Money back')])
  })
  test('is read again and again, and more than a hundred answers are no wall', async () => {
    await inGroup()
    const { message } = await done('send-choices', ASKED)
    for (let count = 0; count < 130; count++) await press(message, 'eddie', count === 129 ? 'Send again' : 'Money back')
    const found = await read('read-choice', { chat: GROUP, message })
    expect(found.all.map(({ choice }: any) => choice).toSorted()).toEqual(['again', 'money'])
    expect(await read('read-choice', { chat: GROUP, message })).toEqual(found)
  })
  test('says so when the answers go somewhere else', async () => {
    await inGroup()
    const { message } = await done('send-choices', ASKED)
    await meddle('elsewhere', { times: 50 })
    await notRead('read-choice', { chat: GROUP, message }, /Another program asks/, 'too_many_calls')
  })
  test('is not sent with the bot of a channel, which hears no answer here; a poll still has its result', async () => {
    await inGroup()
    const bot = `${world.apps.at('api.telegram.org')}/bot${DEV_TELEGRAM_BOT.token}`
    // where nobody listens: the program of the channel is not asked for anything
    await fetch(`${bot}/setWebhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'http://127.0.0.1:9/hook', drop_pending_updates: true }) })
    const before = state().messages.length
    await notDone('send-choices', ASKED, /to one address, and that is the one of a channel/)
    expect(state().messages).toHaveLength(before)
    await notRead('read-choice', { chat: GROUP, message: '1' }, /to one address, and that is the one of a channel/, 'server_refused')
    const { message, poll } = await done('send-poll', { chat: GROUP, question: 'When shall we load?', choices: ['At six', 'At eight'] })
    await notRead('read-poll', { poll }, /to one address, and that is the one of a channel/, 'server_refused')
    expect(await done('end-poll', { chat: GROUP, message })).toMatchObject({ poll, isOver: true })
    await fetch(`${bot}/deleteWebhook`, { method: 'POST' })
    await done('send-choices', ASKED)
  })
  test('has two different buttons at least', async () => {
    await inGroup()
    await notDone('send-choices', { ...ASKED, choices: [...ASKED.choices, { choice: 'again', title: 'Once more' }] }, /same "choice"/)
    await notDone('send-choices', { ...ASKED, choices: [] }, /./)
    await notDone('send-choices', { ...ASKED, choices: Array.from({ length: 101 }, (_, index) => ({ choice: `c${index}`, title: `${index}` })) }, /./)
  })
})

describe('messages that are there', () => {
  test('are changed, forwarded and deleted, and only while Telegram allows it', async () => {
    await inGroup()
    await meddle('admin', {})
    const { message } = await done('send-message', { chat: GROUP, text: 'Gate 4 is closed.' })
    await done('change-message', { chat: GROUP, message, text: 'Gate 4 is **open**.', marked: true })
    // the same words once more are no mistake
    await done('change-message', { chat: GROUP, message, text: 'Gate 4 is **open**.', marked: true })
    expect(sent(message)).toMatchObject({ text: 'Gate 4 is open.', entities: [{ type: 'bold', offset: 10, length: 4 }] })
    await meddle('say', { person: 'mia', text: 'Hello' })
    const forwarded = await done('forward-message', { chat: MIA, from: GROUP, message })
    expect(sent(forwarded.message).text).toBe('Gate 4 is open.')
    await done('delete-message', { chat: GROUP, message })
    expect(sent(message).deleted).toBe(true)
    await notDone('delete-message', { chat: GROUP, message }, /not found/, 'not_found')
    await notDone('change-message', { chat: GROUP, message, text: 'x' }, /./, 'not_found')
  })
  test('a message of two days ago stays', async () => {
    await meddle('say', { person: 'mia', text: 'Hello' })
    const { message } = await done('send-message', { chat: MIA, text: 'Gate 4 is closed.' })
    later(49 * 60 * MINUTE)
    await notDone('delete-message', { chat: MIA, message }, /last 48 hours/, 'bad_input')
  })
  test('one is pinned and taken down by an administrator only', async () => {
    await inGroup()
    const { message } = await done('send-message', { chat: GROUP, text: 'Gate 4 is closed.' })
    await notDone('pin-message', { chat: GROUP, message }, /administrator|right/i, 'not_allowed')
    await meddle('admin', { may: ['can_pin_messages'] })
    await done('pin-message', { chat: GROUP, message, quiet: true })
    await done('pin-message', { chat: GROUP, message, quiet: true })
    expect((await read('read-chat-facts', { chat: GROUP })).pinned).toEqual({ message, text: 'Gate 4 is closed.' })
    await done('unpin-message', { chat: GROUP, message })
    expect((await read('read-chat-facts', { chat: GROUP })).pinned).toBeNull()
  })
})

describe('the chat', () => {
  test('says who leads it, who is in it and what the bot may do', async () => {
    await inGroup()
    expect(await read('read-chat-facts', { chat: GROUP })).toMatchObject({ kind: 'supergroup', botIs: 'member', botMay: [] })
    await meddle('admin', { may: ['can_pin_messages', 'can_invite_users'] })
    expect((await read('read-chat-facts', { chat: GROUP })).botMay.toSorted()).toEqual(['invite', 'pin'])
    const admins = await read('list-admins', { chat: GROUP })
    expect(admins.filter(({ isOwner }: any) => isOwner)).toHaveLength(1)
    expect(admins.some(({ isBot }: any) => isBot)).toBe(true)
    expect((await read('count-members', { chat: GROUP })).members).toBeGreaterThan(1)
  })
  test('gives an invitation that ends, and ends it', async () => {
    await inGroup()
    await notDone('make-invitation', { chat: GROUP }, /administrator|right/i, 'not_allowed')
    await meddle('admin', { may: ['can_invite_users'] })
    const { link, ...made } = await done('make-invitation', { chat: GROUP, name: 'New drivers', most: 5, endsAt: '2027-04-30T09:00:00Z' })
    expect(made).toEqual({ chat: GROUP, endsAt: '2027-04-30T09:00:00Z', most: 5 })
    await done('end-invitation', { chat: GROUP, link })
    expect(state().invitations.find((one: any) => one.invite_link === link).is_revoked).toBe(true)
    await notDone('make-invitation', { chat: GROUP, most: 5, isAsked: true }, /either "most" or "isAsked"/)
    await notDone('make-invitation', { chat: GROUP, endsAt: '2027-03-31T09:00:10Z' }, /a minute/)
  })
  test('that became a larger group says its new number, and nothing goes to the old one', async () => {
    await inGroup()
    await notRead('read-chat', { chat: BEFORE }, new RegExp(GROUP), 'not_found')
  })
  test('from which the bot was thrown out refuses it', async () => {
    await inGroup()
    await meddle('group', { person: 'mia', add: false })
    await notDone('send-message', { chat: GROUP, text: 'x' }, /./, 'not_allowed')
    await notRead('count-members', { chat: GROUP }, /./, 'not_allowed')
  })
})

describe('when the line breaks', () => {
  /** What sends in Telegram: before it, some actions ask what the bot may do. */
  const METHODS: Record<string, string> = {
    'send-message': '/sendMessage', 'send-file': '/sendDocument', 'send-picture': '/sendPhoto', 'send-place': '/sendLocation', 'send-poll': '/sendPoll', 'send-choices': '/sendMessage', 'forward-message': '/forwardMessage',  'make-invitation': '/createChatInviteLink', 'end-poll': '/stopPoll',
  }
  test('no message, file, poll or invitation is sent a second time: a person looks', async () => {
    await inGroup()
    await meddle('admin', {})
    const { message } = await done('send-message', { chat: GROUP, text: 'First' })
    const { message: poll } = await done('send-poll', { chat: GROUP, question: 'When?', choices: ['a', 'b'] })
    const all: Array<[string, JsonObject, JsonObject?]> = [
      ['send-message', { chat: GROUP, text: 'Once' }], ['send-file', { chat: GROUP, file: 'f1' }, file('a.pdf', 10)], ['send-picture', { chat: GROUP, picture: 'f1' }, file('a.png', png(10, 10), 'image/png')], ['send-place', { chat: GROUP, latitude: '52', longitude: '13' }],
      ['send-poll', { chat: GROUP, question: 'When?', choices: ['a', 'b'] }], ['send-choices', { chat: GROUP, text: 'Which?', choices: [{ choice: 'a', title: 'A' }, { choice: 'b', title: 'B' }] }], ['forward-message', { chat: GROUP, from: GROUP, message }], ['make-invitation', { chat: GROUP }], ['end-poll', { chat: GROUP, message: poll }],
    ]
    for (const [action, input, more] of all) {
      later(4_000)
      const before = [ours().length, state().invitations.length]
      world.apps.fault({ fault: 'lost_answer', service: 'telegram', path: METHODS[action]! })
      const wants = call(action, input, more)
      expect([action, (await world.connector.write(wants)).kind]).toEqual([action, 'not_known'])
      expect([action, await world.connector.findWrite!(wants)]).toEqual([action, null])
      const after = [ours().length, state().invitations.length]
      expect([action, after[0]! - before[0]! + (after[1]! - before[1]!)]).toEqual([action, action === 'end-poll' ? 0 : 1])
    }
  })
  test('what sets something is done once, however often it is sent: 0 of 50 twice', async () => {
    await inGroup()
    await meddle('admin', {})
    const { message } = await done('send-message', { chat: GROUP, text: 'First' })
    for (let count = 0; count < 50; count++) {
      later(4_000)
      const [action, input] = ([['change-message', { text: `Number ${count}` }], ['pin-message', { quiet: true }], ['unpin-message', {}]] as const)[count % 3]!
      // the first answer is lost, or as many as the connection asks for by itself: then the same call comes again
      world.apps.fault({ fault: 'lost_answer', service: 'telegram', times: count % 10 === 0 ? 4 : 1 })
      const wants = call(action, { chat: GROUP, message, ...input }, { key: `run-1/${count}` })
      let { kind } = await world.connector.write(wants)
      for (let again = 0; kind !== 'done' && again < 6; again++) { later(4_000); ({ kind } = await world.connector.write(wants)) }
      expect([count, kind]).toEqual([count, 'done'])
    }
    expect([ours().length, sent(message).text]).toEqual([1, 'Number 48'])
  }, 60_000)
  test('a message that is deleted, and nobody hears it, is no message that was never there', async () => {
    await inGroup()
    const messages = [(await done('send-message', { chat: GROUP, text: 'Gate 4 is closed.' })).message, (await done('send-poll', { chat: GROUP, question: 'When?', choices: ['a', 'b'] })).message]
    for (const fault of ['lost_answer', 'error_500'] as const) {
      const message = messages.pop()!
      world.apps.fault({ fault, service: 'telegram', path: '/deleteMessage' })
      await untilDone(call('delete-message', { chat: GROUP, message }, { key: `run-1/${fault}` }))
      expect(sent(message).deleted).toBe(true)
    }
    // a poll goes with its message
    expect(state().polls).toEqual({})
  })
  test('Telegram asks for a pause, with the seconds in its answer, and gets it', async () => {
    await inGroup()
    world.apps.fault({ fault: 'limit_429', service: 'telegram', retry_after: 1 })
    const found: any = await world.write('send-message', { chat: GROUP, text: 'x' })
    expect(found).toMatchObject({ kind: 'refused', code: 'too_many_calls', message: expect.stringMatching(/retry after 1"$/) })
    // the connection holds the pause, whoever calls next
    const from = performance.now()
    const { message } = await done('send-message', { chat: GROUP, text: 'x' })
    expect(performance.now() - from).toBeGreaterThan(800)
    // what may be asked again waits and goes on by itself
    world.apps.fault({ fault: 'limit_429', service: 'telegram', retry_after: 1 })
    await done('change-message', { chat: GROUP, message, text: 'y' })
    world.apps.fault({ fault: 'limit_429', service: 'telegram', retry_after: 1 })
    expect((await read('count-members', { chat: GROUP })).members).toBeGreaterThan(1)
    expect(sent(message).text).toBe('y')
  })
})
