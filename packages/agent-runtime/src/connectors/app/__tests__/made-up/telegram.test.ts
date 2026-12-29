/** Telegram against its made-up copy: a message arrives as it was written, only where it may, and never twice (CNX-6, #2014). */
import { describe, expect, test } from 'bun:test'
import { DEV_TELEGRAM_BOT, PEOPLE, telegramUser } from '../../../../../../../infra/dev/fake-apps.ts'
import { madeUpWorld } from './world.ts'

const MIA = String(telegramUser(PEOPLE.find(({ key }) => key === 'mia')!))
const GROUP = '-1001700000001'

describe('Telegram', () => {
  const { apps, read, notRead, done, notDone, write, call, state, ...world } = (() => {
    const made = madeUpWorld({ app: 'telegram', service: 'telegram', secretOf: () => DEV_TELEGRAM_BOT.token, person: 'mia', only: { 'send-message': { chat: [MIA, GROUP, '4242', '@drivers'] } } })
    return { apps: () => made.apps, read: made.read, notRead: made.notRead, done: made.done, notDone: made.notDone, write: made.write, call: made.call, state: made.state, connector: () => made.connector }
  })()
  const written = () => state().messages.filter((one: any) => one.from === DEV_TELEGRAM_BOT.username || one.bot).map((one: any) => one.text)

  test('writes to somebody who wrote before, and to a group in which the bot is', async () => {
    await apps().do('telegram', 'say', { person: 'mia', text: 'Hello' })
    expect(await done('send-message', { chat: MIA, text: '*Gate 4* <b>& 5</b> https://example.test' })).toEqual({ message: expect.any(String), chat: MIA, at: '2027-03-31T09:00:00Z' })
    await apps().do('telegram', 'group', { person: 'mia', add: true })
    expect(await done('send-message', { chat: GROUP, text: 'To all drivers' })).toMatchObject({ chat: GROUP })
    // no sign was read as markup
    expect(written()).toEqual(['*Gate 4* <b>& 5</b> https://example.test', 'To all drivers'])
  })
  test('is refused by a chat that the bot does not know, and by one who blocked it, with nothing sent', async () => {
    await notDone('send-message', { chat: '4242', text: 'x' }, /./, 'not_found')
    await notDone('send-message', { chat: MIA, text: 'x' }, /./, 'not_allowed')
    await apps().do('telegram', 'say', { person: 'mia', text: 'Hello' })
    await apps().do('telegram', 'block', { person: 'mia' })
    await notDone('send-message', { chat: MIA, text: 'x' }, /blocked/, 'not_allowed')
    await notDone('send-message', { chat: String(telegramUser(PEOPLE.find(({ key }) => key === 'adam')!)), text: 'x' }, /An administrator/, 'value_not_allowed')
    await notDone('send-message', { chat: '@drivers', text: 'x' }, /by its number/)
    await notDone('send-message', { chat: MIA, text: 'x'.repeat(4097) }, /./)
  })
  test('nobody can say after a lost answer whether the message is there, and it is not sent again', async () => {
    await apps().do('telegram', 'say', { person: 'mia', text: 'Hello' })
    apps().fault({ fault: 'lost_answer', service: 'telegram' })
    const wants = call('send-message', { chat: MIA, text: 'Once' })
    expect((await world.connector().write(wants)).kind).toBe('not_known')
    // whatever a package reads afterwards, it is no proof that nothing was sent
    expect(await world.connector().findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true, message: expect.stringContaining('A person has to look') })
    expect(written()).toEqual(['Once'])
  })
  test('says which chat a number is, before somebody writes to it', async () => {
    await notRead('read-chat', { chat: MIA }, /./, 'not_allowed')
    await notRead('read-chat', { chat: '4242' }, /./, 'not_found')
    await apps().do('telegram', 'say', { person: 'mia', text: 'Hello' })
    expect(await read('read-chat', { chat: MIA })).toMatchObject({ chat: MIA, kind: 'person', firstName: 'Mia' })
  })
  test('a wrong token says that somebody has to sign in, and is in no message', async () => {
    await apps().do('telegram', 'say', { person: 'mia', text: 'Hello' })
    apps().fault({ fault: 'token_ended', service: 'telegram' })
    const found = await write('send-message', { chat: MIA, text: 'x' })
    expect(found).toMatchObject({ code: 'sign_in_needed' })
    expect(JSON.stringify(found)).not.toContain(DEV_TELEGRAM_BOT.token.split(':')[1]!)
  })
})
