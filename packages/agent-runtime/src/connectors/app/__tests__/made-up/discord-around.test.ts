/** What else a bot does in Discord (ACT-11, #2145): files, threads, channels, what it has written itself, and roles, but only those of the list. */
import { describe, expect, test } from 'bun:test'
import { DEV_DISCORD_BOT, DISCORD_CATEGORY as CATEGORY, DISCORD_CHANNELS, DISCORD_ROLES as ROLES, DISCORD_SERVER as SERVER, discordUser } from '../../../../../../../infra/dev/fake-apps/discord.ts'
import { PEOPLE } from '../../../../../../../infra/dev/fake-apps.ts'
import { SPECIAL } from '../../../../../../agent-connectors/src/run/texts/__tests__/special.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const { general: GENERAL, gates: GATES, rules: RULES } = DISCORD_CHANNELS
const who = (key: string): string => discordUser(PEOPLE.find((one) => one.key === key)!)
const NOBODY = '1100000000000009999'
const HERE = { channel: [GENERAL, RULES, CATEGORY] }
const IN_CHANNELS = ['send-message', 'answer-message', 'send-file', 'change-message', 'put-text-back', 'delete-message', 'react', 'take-reaction-back', 'make-thread', 'delete-channel']
const LISTED = { server: [SERVER], role: [ROLES.tester, ROLES.guest, ROLES.admin, ROLES.keeper, ROLES.moderator, ROLES.bot, ROLES.board] }
const world = madeUpWorld({
  app: 'discord', service: 'discord', secretOf: () => DEV_DISCORD_BOT.token, person: 'mia',
  only: { ...Object.fromEntries(IN_CHANNELS.map((name) => [name, HERE])), 'make-channel': { server: [SERVER] }, 'give-role': LISTED, 'take-role': LISTED },
})
const { read, notRead, done, notDone, later, state, call } = world
const meddle = (command: string, input: JsonObject): Promise<any> => Promise.resolve(world.apps.do('discord', command, input))
const say = async (text: string, person = 'mia', channel = 'general'): Promise<string> => (await meddle('say', { person, text, channel })).id
const all = (): any[] => [...Object.values<any>(state().channels).flat(), ...state().made.flatMap(({ messages }: any) => messages)]
const sent = (id: string): any => all().find((one) => one.id === id)
/** How many calls have changed something at Discord. */
const changes = (): number => world.apps.log.filter(({ service, what }) => service === 'discord' && /^(?:PUT|DELETE|PATCH|POST) /.test(what)).length
const own = async (text = 'Gate 4 is closed.', channel: string = GENERAL): Promise<string> => (await done('send-message', { channel, text })).message
const file = (name: string, size: number, type = 'application/pdf') =>
  ({ files: new Map([['f1', { id: 'f1', name, mediaType: type, size, digest: 'x', read: async function* () { yield new Uint8Array(size) } }]]) }) as unknown as JsonObject
const MIB = 2 ** 20
const SAID = JSON.stringify

describe('a long text in Discord', () => {
  test('goes in several messages, in their order, and only the first one answers', async () => {
    const question = await say('Which gates are open?')
    const text = Array.from({ length: 90 }, (_, index) => `Gate ${index + 1} is **open** until noon, and the road to it is free.`).join(' ')
    const made = await done('answer-message', { channel: GENERAL, message: question, text })
    expect(made.messages).toHaveLength(3)
    expect(made.message).toBe(made.messages[0])
    const parts = made.messages.map((id: string) => sent(id))
    expect(parts.map(({ text: part }: any) => part.trim()).join(' ')).toBe(text)
    for (const { text: part } of parts) {
      expect(part.length).toBeLessThanOrEqual(2_000)
      expect(part.trimEnd()).toEndWith('.')
    }
    expect((await read('read-messages', { channel: GENERAL })).map(({ answerTo = null }: any) => answerTo)).toEqual([null, null, question, null])
  }, 20_000)
  test('with code in it closes the code in each message and opens it again in the next one', async () => {
    const code = Array.from({ length: 120 }, (_, index) => `const gate${index} = { open: true, until: 'noon' }`).join('\n')
    const { messages } = await done('send-message', { channel: GENERAL, text: `Look:\n\`\`\`ts\n${code}\n\`\`\`\nDone.` })
    for (const id of messages) expect([id, (sent(id).text.match(/```/g) ?? []).length % 2]).toEqual([id, 0])
    expect(sent(messages[1]).text).toStartWith('```ts\n')
  }, 20_000)
  test('a text with special signs arrives as it is, only an address is never hidden behind words: 0 of 60', async () => {
    for (const [index, text] of SPECIAL.entries()) {
      later(4_000)
      expect([index, sent(await own(text)).text]).toEqual([index, text.replaceAll('](', ']\\(')])
    }
  })
  test('of which the answer was lost in the middle goes on where it stopped: no part stands there twice', async () => {
    const text = Array.from({ length: 90 }, (_, index) => `Gate ${index + 1} is open until noon, and the road to it is free.`).join(' ')
    for (let lost = 1; lost <= 3; lost++) {
      world.apps.reset()
      const wants = call('send-message', { channel: GENERAL, text }, { key: `run-1/long-${lost}` })
      for (let answer = 1; answer < lost; answer++) world.apps.fault({ fault: 'slow', ms: 1, service: 'discord', method: 'POST', path: '/messages' })
      world.apps.fault({ fault: 'lost_answer', service: 'discord', method: 'POST', path: '/messages' })
      expect([lost, (await world.connector.write(wants)).kind]).toEqual([lost, 'not_known'])
      later(10 * MINUTE)
      let found: any = await world.connector.findWrite!(wants)
      if (found?.kind !== 'found') found = await world.connector.write(wants)
      expect([lost, found.kind === 'found' || found.kind === 'done']).toEqual([lost, true])
      expect([lost, state().channels.general.map(({ text: part }: any) => part.trim()).join(' ')]).toEqual([lost, text])
    }
  }, 60_000)
})

describe('an answer', () => {
  test('calls whoever wrote it only when that is asked for, and nobody else', async () => {
    const question = await say('Which gate?')
    const quiet = await done('answer-message', { channel: GENERAL, message: question, text: 'Gate 4 @everyone' })
    expect(sent(quiet.message)).toMatchObject({ calls: [], everyone: false })
    const loud = await done('answer-message', { channel: GENERAL, message: question, text: 'Gate 4 @everyone', callsAuthor: true })
    expect(sent(loud.message)).toMatchObject({ calls: [who('mia')], everyone: false })
    await notDone('answer-message', { channel: GENERAL, message: NOBODY, text: 'Gate 4' }, /Unknown message/, 'server_refused')
  })
})

describe('a file', () => {
  test('stands in the channel with its words', async () => {
    const made = await done('send-file', { channel: GENERAL, file: 'f1', text: 'The tour of today @everyone' }, file('tour.pdf', 1_000))
    expect(sent(made.message)).toMatchObject({ text: 'The tour of today @everyone', everyone: false })
    expect(state().files).toEqual([{ message: made.message, name: 'tour.pdf', type: 'application/pdf', size: 1_000 }])
    expect((await read('read-messages', { channel: GENERAL }))[0].files).toEqual([{ name: 'tour.pdf', bytes: 1_000 }])
  })
  test('of 25 MB goes only into a server that takes it, and its size is known before', async () => {
    const of25 = file('film.mp4', 25 * 1_000_000, 'video/mp4')
    await notDone('send-file', { channel: GENERAL, file: 'f1' }, /23\.9 MiB.*20 MiB.*boost level 2/, 'bad_input', of25)
    expect(state().channels.general).toEqual([])
    await meddle('server', { level: 2 })
    expect((await read('read-server', { server: SERVER })).mostOfAFile).toBeGreaterThan(25 * 1_000_000)
    await done('send-file', { channel: GENERAL, file: 'f1' }, of25)
    await notDone('send-file', { channel: GENERAL, file: 'f1' }, /no more than 25 MiB/, 'bad_input', file('film.mp4', 25 * MIB, 'video/mp4'))
    await notDone('send-file', { channel: GENERAL, file: 'f1' }, /empty/, 'bad_input', file('film.mp4', 0, 'video/mp4'))
    await notDone('send-file', { channel: GENERAL, file: 'f1', text: 'x'.repeat(2_001) }, /2,?000/, 'bad_input', file('a.pdf', 10))
  })
})

describe('what the bot has written itself', () => {
  test('is changed, put back and deleted', async () => {
    const message = await own('Gate 4 is **closed**.')
    const { before } = await done('change-message', { channel: GENERAL, message, text: 'Gate 4 is open. @everyone' })
    expect([before, sent(message).text, sent(message).everyone]).toEqual(['Gate 4 is **closed**.', 'Gate 4 is open. @everyone', false])
    await done('put-text-back', { channel: GENERAL, message, before })
    expect(sent(message).text).toBe('Gate 4 is **closed**.')
    await done('delete-message', { channel: GENERAL, message })
    expect(sent(message)).toBeUndefined()
    await notDone('delete-message', { channel: GENERAL, message }, /Unknown Message/i, 'not_found')
    await notDone('change-message', { channel: GENERAL, message: await own(), text: 'x'.repeat(2_001) }, /2,?000/)
  })
  test('and what others have written stays theirs, before Discord is asked to change it', async () => {
    const message = await say('Gate 4 is closed.', 'adam')
    const before = changes()
    await notDone('change-message', { channel: GENERAL, message, text: 'Gate 4 is open.' }, /Somebody else has written/, 'not_allowed')
    await notDone('delete-message', { channel: GENERAL, message }, /Somebody else has written/, 'not_allowed')
    expect(sent(message).text).toBe('Gate 4 is closed.')
    expect(changes()).toBe(before)
  })
  test('a reaction is one emoji, there once, and taken back', async () => {
    const message = await say('Gate 4 is free.')
    for (const emoji of ['👍', '👍', '👩🏽‍🔧', '🇩🇪', '3️⃣', 'gate:1100000000000000500']) await done('react', { channel: GENERAL, message, emoji })
    expect(state().reactions.map(({ emoji }: any) => emoji)).toEqual(['👍', '👩🏽‍🔧', '🇩🇪', '3️⃣', 'gate:1100000000000000500'])
    for (const emoji of ['👍', '👩🏽‍🔧', '🇩🇪', '3️⃣', 'gate:1100000000000000500']) await done('take-reaction-back', { channel: GENERAL, message, emoji })
    expect(state().reactions).toEqual([])
    for (const emoji of ['👍👍', 'ok', '3', ':gate:', '../../users/@me']) await notDone('react', { channel: GENERAL, message, emoji }, /one emoji/)
  })
})

describe('the server', () => {
  test('says its roles, and which of them are dangerous', async () => {
    const there = await read('read-server', { server: SERVER })
    expect(there.roles.filter(({ isAdministrator }: any) => isAdministrator).map(({ role }: any) => role).toSorted()).toEqual([ROLES.admin, ROLES.bot, ROLES.keeper, ROLES.moderator].toSorted())
    expect(there.roles.filter(({ isOfProgram }: any) => isOfProgram).map(({ role }: any) => role)).toEqual([ROLES.bot])
    expect(there.roles.some(({ role }: any) => role === SERVER)).toBe(false)
    await notRead('read-server', { server: 'Our server' }, /by its number/)
    await notRead('read-server', { server: NOBODY }, /./, 'not_found')
  })
  test('gets a channel for a case that only some people see, with a thread in it, and the bot may write in both', async () => {
    const made = await done('make-channel', { server: SERVER, name: 'Case 4711', topic: 'The parcel for Kim Example', onlyForRoles: [ROLES.tester], onlyForPeople: [who('mia')] })
    expect(made).toMatchObject({ name: 'case-4711', kind: 'text', topic: 'The parcel for Kim Example', isClosed: true })
    const there = await read('list-channels', { server: SERVER })
    expect(there.find(({ channel }: any) => channel === made.channel)).toEqual(made)
    expect(there.find(({ channel }: any) => channel === GENERAL).isClosed).toBe(false)
    const [ground] = state().made
    expect(SAID(ground.overwrites)).toContain(who('mia'))
    expect(SAID(ground.overwrites)).toContain(DEV_DISCORD_BOT.id)
  })
  test('gets a channel under a category, whose list allows what stands under it, and for two cases one of the same name each', async () => {
    const case1 = { server: SERVER, name: 'Case 4711', under: CATEGORY }
    const [first, second] = [await done('make-channel', case1), await done('make-channel', case1)]
    expect([first.under, second.under]).toEqual([CATEGORY, CATEGORY])
    expect(first.channel).not.toBe(second.channel)
    await done('send-message', { channel: second.channel, text: 'For the case' })
    await notDone('send-message', { channel: CATEGORY, text: 'x' }, /./, 'server_refused')
    // the answer gets lost, and a moment before it another case has got one of this name: it is not taken for ours
    const lost = async (action: string, input: JsonObject): Promise<any> => {
      const wanted = call(action, input)
      world.apps.fault({ fault: 'lost_answer', service: 'discord', method: 'POST' })
      const { outcome } = await world.untilDone(wanted, 20_000)
      expect(outcome.kind).toBe('done')
      return outcome.output
    }
    const made = await lost('make-channel', case1)
    expect(state().made).toHaveLength(3)
    expect([first.channel, second.channel]).not.toContain(made.channel)
    const thread = { channel: GENERAL, name: 'Gate 4' }
    const [one, two] = [await done('make-thread', thread), await lost('make-thread', thread)]
    expect(one.thread).not.toBe(two.thread)
    expect(state().made.filter(({ name }: any) => name === 'Gate 4')).toHaveLength(2)
  })
  test('gets threads of a message, open ones and closed ones', async () => {
    const message = await say('Which gate?')
    const { thread } = await done('make-thread', { channel: GENERAL, message, name: 'Which gate is open' })
    expect(thread).toBe(message)
    await notDone('make-thread', { channel: GENERAL, message, name: 'Once more' }, /already/i, 'server_refused')
    await notDone('make-thread', { channel: GENERAL, message, name: 'x', isClosed: true }, /open to everybody/)
    const closed = await done('make-thread', { channel: GENERAL, name: 'Keys of gate 4', isClosed: true, quietFor: 'week' })
    const seen = await read('list-channels', { server: SERVER })
    expect(seen.filter(({ kind }: any) => kind === 'thread').map(({ under, isClosed }: any) => [under, isClosed]).toSorted()).toEqual([[GENERAL, false], [GENERAL, true]])
    expect(state().made.find(({ id }: any) => id === closed.thread).minutes).toBe(10_080)
  })
  test('that has thrown the bot out answers with a reason, and nothing is done', async () => {
    await meddle('server', { is_out: true })
    await notDone('send-message', { channel: GENERAL, text: 'x' }, /Missing Access/, 'not_allowed')
    await notDone('give-role', { server: SERVER, person: who('mia'), role: ROLES.tester }, /Missing Access/, 'not_allowed')
    await notRead('read-server', { server: SERVER }, /Missing Access/, 'not_allowed')
  })
})

describe('a list of channels', () => {
  test('is for the threads in them too, and for no other channel', async () => {
    const { thread } = await done('make-thread', { channel: GENERAL, name: 'Gate 4 in the morning' })
    const message = await own('It opens at six.', thread)
    expect(sent(message).text).toBe('It opens at six.')
    await done('change-message', { channel: thread, message, text: 'It opens at seven.' })
    await notDone('send-message', { channel: GATES, text: 'x' }, /An administrator/, 'value_not_allowed')
    const elsewhere = await say('Another one', 'mia', 'gates')
    // a thread that lies in a channel which is not on the list
    await notDone('send-message', { channel: elsewhere, text: 'x' }, /./, 'value_not_allowed')
    await notDone('delete-channel', { channel: GATES }, /An administrator/, 'value_not_allowed')
    await done('delete-channel', { channel: thread })
    expect(state().made).toEqual([])
    // the thread is gone, so nobody can say any more where it lies
    await notDone('send-message', { channel: thread, text: 'x' }, /./, 'value_not_allowed')
  })
})

describe('roles', () => {
  const give = (role: string, person = who('mia')) => ({ server: SERVER, person, role })
  test('one of the list is given and taken, and a second time changes nothing', async () => {
    expect(await done('give-role', give(ROLES.tester))).toMatchObject({ roleName: 'Tester', changed: true })
    expect(await done('give-role', give(ROLES.tester))).toMatchObject({ changed: false })
    expect((await read('read-member', { server: SERVER, person: who('mia') })).roles).toEqual([{ role: ROLES.tester, name: 'Tester' }])
    expect(await done('take-role', give(ROLES.tester))).toMatchObject({ changed: true })
    expect(await done('take-role', give(ROLES.tester))).toMatchObject({ changed: false })
    // the count below hears of a change
    const before = changes()
    await done('give-role', give(ROLES.guest))
    expect(changes()).toBe(before + 1)
    await done('take-role', give(ROLES.guest))
  })
  test('one that can change the server is given and taken by nobody here, also when an administrator has put it on the list', async () => {
    for (const role of [ROLES.admin, ROLES.keeper, ROLES.moderator, ROLES.bot]) {
      for (const action of ['give-role', 'take-role']) {
        const before = changes()
        await notDone(action, give(role, who('adam')), /./, 'not_allowed')
        expect([action, role, changes()]).toEqual([action, role, before])
      }
    }
    expect([state().members['adam.admin'] ?? state().members.adam, await read('read-member', { server: SERVER, person: who('adam') }).then(({ roles }) => roles.map(({ name }: any) => name))][1]).toEqual(['Moderator'])
    // one above the bot's own: Discord itself says no
    await notDone('give-role', give(ROLES.board), /./, 'not_allowed')
  })
  test('a member with 50 of them gets one more, and all are read', async () => {
    await meddle('server', { more_roles: 50 })
    expect((await read('read-member', { server: SERVER, person: who('mia') })).roles).toHaveLength(50)
    await done('give-role', give(ROLES.tester))
    const { roles } = await read('read-member', { server: SERVER, person: who('mia') })
    expect([roles.length, new Set(roles.map(({ role }: any) => role)).size]).toEqual([51, 51])
    expect((await read('list-members', { server: SERVER, role: ROLES.tester })).map(({ person }: any) => person)).toEqual([who('mia')])
  })
  test('people are found by the beginning of their name; all of them only with the right of the bot', async () => {
    expect((await read('list-members', { server: SERVER, beginsWith: 'mia' })).map(({ person }: any) => person)).toEqual([who('mia')])
    expect((await read('list-members', { server: SERVER })).length).toBeGreaterThan(5)
    await meddle('bot', { lists_members: false })
    await notRead('list-members', { server: SERVER }, /List the members of the server/, 'not_allowed')
    expect(await read('list-members', { server: SERVER, beginsWith: 'mia' })).toHaveLength(1)
  })
})

describe('roles of a list', () => {
  const only = { server: [SERVER], role: [ROLES.tester, ROLES.guest] }
  const strict = madeUpWorld({ app: 'discord', service: 'discord', secretOf: () => DEV_DISCORD_BOT.token, person: 'mia', only: { 'give-role': only, 'take-role': only } })
  test('one that is not on it is refused before Discord is asked, and so is a name in place of a number', async () => {
    const give = { server: SERVER, person: who('mia'), role: ROLES.guest }
    strict.apps.fault({ fault: 'error_500', service: 'discord', times: 50 })
    for (const action of ['give-role', 'take-role']) {
      await strict.notDone(action, { ...give, role: ROLES.moderator }, /An administrator/, 'value_not_allowed')
      await strict.notDone(action, { ...give, role: 'Tester' }, /./, 'value_not_allowed')
      await strict.notDone(action, { ...give, server: NOBODY }, /./, 'value_not_allowed')
    }
    strict.apps.reset()
    expect(await strict.done('give-role', give)).toMatchObject({ roleName: 'Guest', changed: true })
  })
})

describe('when the line breaks', () => {
  test('0 of 50 are done twice', async () => {
    const person = who('mia')
    for (let count = 0; count < 50; count++) {
      later(MINUTE)
      const [message, said] = [await own(`Message ${count}`), await say(`Question ${count}`)]
      const wants: Array<[string, JsonObject, JsonObject?]> = [
        ['send-message', { channel: GENERAL, text: `Text ${count}` }], ['answer-message', { channel: GENERAL, message: said, text: `Answer ${count}` }], ['send-file', { channel: GENERAL, file: 'f1' }, file('a.pdf', 100 + count)],
        ['change-message', { channel: GENERAL, message, text: `Changed ${count}` }], ['delete-message', { channel: GENERAL, message }], ['react', { channel: GENERAL, message: said, emoji: '👍' }],
        ['make-channel', { server: SERVER, name: `case-${count}` }], ['make-thread', { channel: GENERAL, name: `Thread ${count}` }], ['make-thread', { channel: GENERAL, message: said, name: `Thread ${count}` }],
        ['give-role', { server: SERVER, person, role: ROLES.guest }],
      ]
      const [action, input, more] = wants[count % wants.length]!
      const before = [all().length, state().made.length]
      const wanted = call(action, input, { key: `run-1/${count}`, ...more })
      world.apps.fault({ fault: 'lost_answer', service: 'discord', method: { 'change-message': 'PATCH', 'delete-message': 'DELETE', react: 'PUT', 'give-role': 'PUT' }[action] ?? 'POST' })
      const { outcome } = await world.untilDone(wanted, count % 3 === 0 ? 10 * MINUTE : 20_000)
      expect([count, action, outcome.kind]).toEqual([count, action, 'done'])
      if (action === 'change-message') expect(outcome.output.before).toBe(`Message ${count}`)
      const changed = [all().length - before[0]!, state().made.length - before[1]!]
      expect([count, action, changed]).toEqual([count, action, action.startsWith('make-') ? [0, 1] : action === 'delete-message' ? [-1, 0] : ['send-message', 'answer-message', 'send-file'].includes(action) ? [1, 0] : [0, 0]])
    }
  }, 60_000)
})
