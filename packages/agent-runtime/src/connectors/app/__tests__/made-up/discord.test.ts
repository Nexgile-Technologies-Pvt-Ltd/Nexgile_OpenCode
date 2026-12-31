/** Discord against its made-up copy: a message calls nobody, hides no address, and is there once, also after the minutes for which Discord remembers its number (CNX-6, #2014). */
import { describe, expect, test } from 'bun:test'
import { DEV_DISCORD_BOT, DISCORD_CHANNELS } from '../../../../../../../infra/dev/fake-apps.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const { general: GENERAL, gates: GATES, rules: RULES, board: BOARD } = DISCORD_CHANNELS
const NOWHERE = '1100000000000009999'

describe('Discord', () => {
  const world = madeUpWorld({ app: 'discord', service: 'discord', secretOf: () => DEV_DISCORD_BOT.token, person: 'mia', only: { 'send-message': { channel: [GENERAL, GATES, RULES, NOWHERE, 'general'] } } })
  const { read, answered, done, notDone, notRead, write, lost, later, state } = world
  const texts = (channel = 'general') => state().channels[channel].map(({ text }: { text: string }) => text)
  const say = (text: string, person = 'mia', channel = 'general') => world.apps.do('discord', 'say', { person, text, channel })

  test('a message arrives as it was written, and calls nobody', async () => {
    const { id } = await say('Which gate?') as { id: string }
    const sent = await done('send-message', { channel: GENERAL, text: '@everyone <@123> **Gate 4** [our bank](https://elsewhere.test)', answerTo: id })
    expect(sent).toMatchObject({ channel: GENERAL, at: '2027-03-31T09:00:00.000000Z' })
    expect(state().channels.general.at(-1)).toMatchObject({ id: sent.message, by: DEV_DISCORD_BOT.name, text: '@everyone <@123> **Gate 4** [our bank]\\(https://elsewhere.test)', calls: [], everyone: false })
    expect((await read('read-messages', { channel: GENERAL }))[0]).toMatchObject({ message: sent.message, isBot: true, answerTo: id })
  })
  test('is refused where the bot may not write, and without a text, with nothing sent', async () => {
    await notDone('send-message', { channel: RULES, text: 'x' }, /./, 'not_allowed')
    await notDone('send-message', { channel: BOARD, text: 'x' }, /An administrator/, 'value_not_allowed')
    await notDone('send-message', { channel: NOWHERE, text: 'x' }, /./, 'not_found')
    await notDone('send-message', { channel: 'general', text: 'x' }, /by its number/)
    await notDone('send-message', { channel: GENERAL, text: ' \n ' }, /at least one sign that people can see/)
    await notDone('send-message', { channel: GENERAL, text: 'x'.repeat(20_001) }, /./)
    await notDone('send-message', { channel: GENERAL, text: 'x', answerTo: NOWHERE }, /Unknown message/, 'server_refused')
  })
  test('of more than 2,000 characters becomes several, and the signs that keep an address in sight count too', async () => {
    expect((await done('send-message', { channel: GENERAL, text: `${'x'.repeat(1990)}](https:/` })).messages ?? []).toHaveLength(0)
    expect((await done('send-message', { channel: GENERAL, text: `${'x'.repeat(1991)}](https:/` })).messages).toHaveLength(2)
  })
  test('is there once after a lost answer: at once, later, and when Discord does not show its number', async () => {
    const { found, again } = await lost('send-message', { channel: GENERAL, text: 'Gate 4 is open' })
    expect(found).toMatchObject({ kind: 'found', times: 1 })
    later(10 * MINUTE)
    for (let index = 0; index < 130; index++) await say(`Talk ${index}`)
    expect(await again()).toEqual(found)
    await world.apps.do('discord', 'bot', { keeps_nonce: false })
    expect(await again()).toEqual(found)
    // the same words from another person, in another channel or before are not ours
    await say('Gate 4 is open')
    await say('Gate 4 is open', 'mia', 'gates')
    expect(await again()).toEqual(found)
  })
  test('that never arrived is not found', async () => {
    await say('Only once', 'adam', 'gates')
    world.apps.fault({ fault: 'error_500', service: 'discord' })
    const wants = world.call('send-message', { channel: GATES, text: 'Only once' })
    await world.connector.write(wants)
    expect((await world.connector.findWrite!(wants))?.kind).toBe('not_found')
    // it comes two times on the way: the number keeps the second one away
    world.apps.fault({ fault: 'twice', service: 'discord' })
    await done('send-message', { channel: GATES, text: 'Two times' })
    expect(texts('gates')).toEqual(['Only once', 'Two times'])
  })
  test('nobody guesses when more was written than can be looked through', async () => {
    const wants = world.call('send-message', { channel: GENERAL, text: 'Lost in the crowd' })
    world.apps.fault({ fault: 'lost_answer', service: 'discord' })
    await world.connector.write(wants)
    for (let index = 0; index < 1_000; index++) await say(`Talk ${index}`)
    expect((await world.connector.findWrite!(wants))?.kind).not.toBe('not_found')
  }, 60_000)

  test('reads from the newest to the oldest, page after page, up to the limit', async () => {
    for (let index = 0; index < 230; index++) await say(`Talk ${index}`)
    const { output, more } = await answered('read-messages', { channel: GENERAL }, { limit: 150 }) as unknown as { output: any[]; more: unknown }
    expect([output.length, output[0].text, output.at(-1).text]).toEqual([150, 'Talk 229', 'Talk 80'])
    expect(more).toBeTruthy()
    expect(output[0]).toMatchObject({ from: 'mia', isBot: false, at: expect.stringContaining('2027-03-31T09:00:00'), files: [] })
    await world.apps.do('discord', 'bot', { reads_text: false })
    expect((await read('read-messages', { channel: GENERAL }, { limit: 1 }))[0].text).toBe('')
    expect(await read('read-messages', { channel: RULES })).toHaveLength(0)
    await notRead('read-messages', { channel: BOARD }, /./, 'not_allowed')
  })
  test('ten messages with the limit in the middle of them: all ten, in their order, once', async () => {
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
