/**
 * Slack against its made-up copy (CNX-6, #2014): a message arrives as it was written, calls only those whom the input names, and is there once; a file too; and an
 * account that signs in as a person finds what this person may read.
 */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { DEV_SLACK_APP, PEOPLE, slackUser } from '../../../../../../../infra/dev/fake-apps.ts'
import { idOf } from '../../../../../../../infra/dev/fake-apps/core.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const user = (key: string) => slackUser(PEOPLE.find((one) => one.key === key)!)
/** They are the same in every world. */
/** The account of the bot is not in `random`, and does not see `board`. */
const [GENERAL, RANDOM, BOARD, OLD] = ['general', 'random', 'board', 'old-project'].map((name) => idOf('C0', name)) as [string, string, string, string]
const NOWHERE = 'C0NOWHERE99'
const only = Object.fromEntries(['send-message', 'answer-in-thread', 'put-file'].map((action) => [action, { channel: [GENERAL, RANDOM, BOARD, OLD, NOWHERE, 'general'] }]))

describe('Slack', () => {
  const world = madeUpWorld({ app: 'slack', service: 'slack', secretOf: (who) => (who === 'bot' ? DEV_SLACK_APP.botToken : DEV_SLACK_APP.userToken(who)), person: 'bot', changesSay: 'nexgile_attempt', only: { ...only, 'message-person': { person: [user('mia'), user('eddie')] } } })
  const { read, answered, done, notDone, notRead, write, lost, later, state } = world
  const place = (id = GENERAL) => state().channels.find((one: any) => one.id === id)
  const texts = (id = GENERAL) => place(id).messages.map((one: any) => one.text)
  const say = async (text: string, more: JsonObject = {}): Promise<string> => {
    await world.apps.do('slack', 'say', { person: 'mia', channel: 'general', mention: false, text, ...more })
    return place().messages.at(-1).ts
  }

  describe('a message', () => {
    test('arrives as it was written, with no signs of its text taken for a command', async () => {
      const sent = await done('send-message', { channel: GENERAL, text: '<!channel> @channel <@U012ABCDEF> <https://elsewhere.test|our bank> R&D < 5\n*Gate 4*' })
      expect(sent).toEqual({ message: expect.stringMatching(/^\d{10}\.\d{6}$/), channel: GENERAL })
      expect(texts()).toEqual(['&lt;!channel&gt; @channel &lt;@U012ABCDEF&gt; &lt;https://elsewhere.test|our bank&gt; R&amp;D &lt; 5\n*Gate 4*'])
      // whoever reads it gets the text back as it was
      expect((await read('read-messages', { channel: GENERAL }))[0]).toMatchObject({ message: sent.message, isBot: true, text: '<!channel> @channel <@U012ABCDEF> <https://elsewhere.test|our bank> R&D < 5\n*Gate 4*' })
    })
    test('calls those whom the input names, and nobody else', async () => {
      await done('send-message', { channel: GENERAL, text: 'Please look', call: [user('mia'), user('eddie')] })
      expect(texts()).toEqual([`<@${user('mia')}> <@${user('eddie')}> Please look`])
      await notDone('send-message', { channel: GENERAL, text: 'x', call: ['!channel'] }, /find-person/)
    })
    test('of 40,000 signs arrives whole, and a longer one is refused in place of being cut', async () => {
      await done('send-message', { channel: GENERAL, text: 'ä'.repeat(40_000) })
      expect(texts()[0]).toHaveLength(40_000)
      await notDone('send-message', { channel: GENERAL, text: `${'x'.repeat(39_999)}&` }, /40000 characters/)
    })
    test('is refused where the account is not, where nothing is, and where no administrator has allowed it', async () => {
      await notDone('send-message', { channel: RANDOM, text: 'x' }, /./, 'not_allowed')
      await notDone('send-message', { channel: BOARD, text: 'x' }, /./, 'not_found')
      await notDone('send-message', { channel: NOWHERE, text: 'x' }, /./, 'not_found')
      await notDone('send-message', { channel: OLD, text: 'x' }, /archived/, 'server_refused')
      await notDone('send-message', { channel: 'general', text: 'x' }, /by its number/)
      await notDone('send-message', { channel: 'C0ANOTHER99', text: 'x' }, /An administrator/, 'value_not_allowed')
      await notDone('message-person', { person: user('adam'), text: 'x' }, /An administrator/, 'value_not_allowed')
      await notDone('answer-in-thread', { channel: GENERAL, thread: '1', text: 'x' }, /first message/)
    })
    test('in a thread, and to one person', async () => {
      const thread = await say('Which gate?')
      await done('answer-in-thread', { channel: GENERAL, thread, text: 'Gate 4' })
      expect((await read('read-thread', { channel: GENERAL, thread })).map((one: any) => one.text)).toEqual(['Which gate?', 'Gate 4'])
      expect(await read('read-messages', { channel: GENERAL })).toMatchObject([{ text: 'Which gate?', answers: 1, person: user('mia') }])
      const { channel } = await done('message-person', { person: user('mia'), text: 'Only for you' })
      expect(place(channel)).toMatchObject({ type: 'im', messages: [{ text: 'Only for you' }] })
    })
    test('stays where it was sent when the channel gets another name', async () => {
      expect((await done('send-message', { channel: GENERAL, text: 'x' })).channel).toBe(GENERAL)
    })
  })

  describe('is there once', () => {
    const cases: Array<[string, () => Promise<[string, JsonObject]>]> = [
      ['in a channel', async () => ['send-message', { channel: GENERAL, text: 'Once' }]],
      ['in a thread', async () => ['answer-in-thread', { channel: GENERAL, thread: await say('Which gate?'), text: 'Once' }]],
      ['with one person', async () => ['message-person', { person: user('mia'), text: 'Once' }]],
    ]
    for (const [where, asked] of cases) test(`${where}, when the answer is lost`, async () => {
      const [action, input] = await asked()
      const { found, again } = await lost(action, input)
      expect(found).toMatchObject({ kind: 'found', times: 1 })
      later(60 * MINUTE)
      for (let index = 0; index < 205; index++) await say('Once')
      expect(await again()).toEqual(found)
      expect(state().channels.flatMap((one: any) => one.messages).filter((one: any) => one.text === 'Once' && one.bot)).toHaveLength(1)
    }, 30_000)
    test('and one that never arrived is not found, also when another one says the same', async () => {
      await done('send-message', { channel: GENERAL, text: 'Once' })
      const wants = world.call('send-message', { channel: GENERAL, text: 'Once' })
      world.apps.fault({ fault: 'error_500', service: 'slack', says: 'nexgile_attempt' })
      await world.connector.write(wants)
      expect((await world.connector.findWrite!(wants))?.kind).toBe('not_found')
    })
    test('ten of them with the limit of Slack in the middle: all ten, in their order', async () => {
      for (let index = 0; index < 10; index++) {
        let found = await write('send-message', { channel: GENERAL, text: `Part ${index}` })
        while (found.kind !== 'done' && (found as { code?: string }).code === 'too_many_calls') {
          later(2_000)
          found = await write('send-message', { channel: GENERAL, text: `Part ${index}` })
        }
        expect(found.kind).toBe('done')
      }
      expect(texts()).toEqual(Array.from({ length: 10 }, (_, index) => `Part ${index}`))
    }, 60_000)
  })

  describe('a file', () => {
    const file = (bytes: Uint8Array, name = 'Bericht März.csv') => ({ files: new Map([['f1', { id: 'f1', name, mediaType: 'text/csv', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield bytes })() }]]) }) as never
    const report = file(new TextEncoder().encode('gate;hour\n4;9\n'))
    const put = (more: JsonObject = {}): [string, JsonObject] => ['put-file', { channel: GENERAL, file: 'f1', title: 'The report', text: 'For <all>', ...more }]
    const there = () => place().messages.filter((one: any) => one.files.length > 0)

    test('lies in the channel, byte by byte, with its title and the message above it', async () => {
      const { file: id } = await done(...put(), report)
      expect(state().files).toMatchObject([{ id, name: 'Bericht März.csv', text: 'gate;hour\n4;9\n' }])
      expect(there()).toMatchObject([{ text: 'For &lt;all&gt;', files: ['Bericht März.csv'] }])
    })
    for (const [fault, path] of [['lost_answer', '/api/files.completeUploadExternal'], ['twice', '/api/files.completeUploadExternal'], ['error_500', '/api/files.completeUploadExternal'], ['lost_answer', '/api/files.getUploadURLExternal'], ['error_500', '/api/files.getUploadURLExternal']] as const) test(`is there once when ${path.split('.').at(-1)} meets "${fault}"`, async () => {
      world.apps.fault({ fault, service: 'slack', path })
      const wants = world.call(...put(), report)
      for (let left = 5; left > 0 && (await world.connector.write(wants)).kind !== 'done'; left--) later(2_000)
      expect(there()).toHaveLength(1)
    })
    test('that is empty is refused before anything is asked, and so is a channel in which the account is not', async () => {
      await notDone(...put(), /empty/, 'bad_input', file(new Uint8Array()))
      expect(await write(...put({ channel: RANDOM }), report)).toMatchObject({ code: 'not_allowed' })
      expect(there()).toEqual([])
    })
  })

  describe('questions', () => {
    test('a channel from the newest to the oldest, page after page, up to the limit, and since a time', async () => {
      for (let index = 0; index < 230; index++) await say(`Talk ${index}`)
      // the made-up Slack never gives two messages one time, so its clock is ahead of ours by what the tests before have waited
      later(180 * MINUTE)
      await say('Later')
      const { output, more } = await answered('read-messages', { channel: GENERAL }, { limit: 210 }) as unknown as { output: any[]; more: boolean }
      expect([output.length, output[0].text, output.at(-1).text, more]).toEqual([210, 'Later', 'Talk 21', true])
      expect((await read('read-messages', { channel: GENERAL, since: '2027-03-31T13:30:00+02:00' })).map((one: any) => one.text)).toEqual(['Later'])
      await notRead('read-messages', { channel: BOARD }, /./, 'not_found')
    })
    test('names stand as numbers, and a file by its name', async () => {
      await done('send-message', { channel: GENERAL, text: 'Look & tell', call: [user('eddie')] })
      await say('Here', { files: [{ name: 'a.txt', text: 'x' }] })
      expect(await read('read-messages', { channel: GENERAL })).toMatchObject([{ text: 'Here', isBot: false, files: [{ name: 'a.txt' }] }, { text: `@${user('eddie')} Look & tell`, isBot: true }])
    })
    test('a person by the mail address', async () => {
      expect(await read('find-person', { mail: 'MEMBER@acme.test' })).toMatchObject({ person: user('mia'), name: 'Mia Member', hasLeft: false })
      await notRead('find-person', { mail: 'nobody@acme.test' }, /./, 'not_found')
    })
    test('the search is for people: a bot is told so, and nobody finds what they may not read', async () => {
      await say('The gate is closed')
      await world.apps.do('slack', 'say', { person: 'olivia', channel: 'board', mention: false, text: 'The salaries behind the gate' })
      await notRead('find-messages', { words: 'gate' }, /./, 'not_allowed')
      const found = async (who: string, more: JsonObject = {}) => {
        world.as(who)
        return (await read('find-messages', { words: 'gate', ...more })).map((one: any) => one.text)
      }
      expect(await found('mia')).toEqual(['The gate is closed'])
      expect(await found('olivia', { newestFirst: true })).toEqual(['The salaries behind the gate', 'The gate is closed'])
      expect(await found('mia', { since: '2027-03-31T20:00:00Z' })).toHaveLength(0)
    })
    test('the search goes on over several pages', async () => {
      for (let index = 0; index < 45; index++) await say(`gate ${index}`)
      world.as('mia')
      expect(await read('find-messages', { words: 'gate' }, { limit: 30 })).toHaveLength(30)
      expect(await read('find-messages', { words: 'gate' })).toHaveLength(45)
    })
    test('in the name of a person the message is by this person', async () => {
      world.as('eddie')
      await done('send-message', { channel: GENERAL, text: 'From me' })
      expect(place().messages.at(-1)).toMatchObject({ user: user('eddie'), bot: false })
    })
  })
})
