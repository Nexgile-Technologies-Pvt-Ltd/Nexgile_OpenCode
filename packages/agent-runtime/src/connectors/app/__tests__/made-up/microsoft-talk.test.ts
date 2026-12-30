/** Messages into Teams at the made-up Microsoft 365, with the first version of both actions, which workflows of before go on using: in the name of a person, into a channel or a chat, with people who are named, and once. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, INVOICES, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const now = microsoftWorld()
const first = (action: string, more: JsonObject = {}) => ({ ...(['post-in-channel', 'write-in-chat'].includes(action) && { operation: { app: 'microsoft-365', action, version: '1' } }), ...more })
const w = Object.create(now, Object.fromEntries((['ask', 'done', 'out', 'callOf'] as const).map((name) => [name, { value: (action: string, input: JsonObject, more?: JsonObject) => (now[name] as (...all: unknown[]) => unknown)(action, input, first(action, more)) }]))) as typeof now
const places = (): any[] => (w.apps.state('teams') as any).conversations
const said = (place: string): any[] => places().find(({ id }) => id === place)?.messages ?? []
const refused = async (action: string, input: JsonObject, words: string | RegExp, more: JsonObject = {}) => {
  const asked = w.asked.length
  const outcome = await w.ask(action, input, more)
  expect(outcome).toMatchObject({ code: 'bad_input' })
  expect((outcome as { message: string }).message).toMatch(words)
  expect(w.asked.slice(asked).filter((one) => !one.startsWith('GET'))).toEqual([])
}
const html = async (channel: string): Promise<string[][]> => {
  const [team, talk] = channel.split('/')
  w.later(2_000)
  await w.tell('app', { agreed_for_everybody: ['ChannelMessage.Read.All'] })
  const { body } = await w.graph.call(await w.graph.asPerson('mia', 'ChannelMessage.Read.All'), 'GET', `/teams/${team}/channels/${encodeURIComponent(talk!)}/messages`)
  return body.value.map((one: any) => [one.subject, one.body.content])
}
let [invoices, general, link] = ['', '', '']
beforeEach(async () => {
  const found = await w.out('find-channels', { words: 'finance' })
  ;[general, invoices] = ['General', 'Invoices'].map((name) => found.find((one: any) => one.name === name).channel) as [string, string]
  link = found.find((one: any) => one.name === 'Invoices').link
  w.asked.length = 0
})

describe('where', () => {
  test('the channels of the own teams', async () => {
    const all = await w.out('find-channels', {})
    expect(all.map((one: any) => `${one.teamName}/${one.name}`)).toEqual(['Finance/General', 'Finance/Invoices', 'Everybody/General'])
    expect(all[1]).toEqual({ channel: invoices, name: 'Invoices', team: invoices.split('/')[0], teamName: 'Finance', about: null, isForAll: true, link: expect.stringContaining('https://teams.microsoft.com/l/channel/19%3A') })
    expect(await w.out('find-channels', { words: 'nothing like it' })).toEqual([])
    const operation = { app: 'microsoft-365', action: 'find-channels', version: '1', limit: 1 }
    expect(await w.done('find-channels', {}, { operation })).toMatchObject({ output: { length: 1 }, more: true })
  })
  test('the own chats, by who is in them, and nothing of what is written', async () => {
    expect(await w.out('find-chats', {})).toEqual([{ chat: expect.stringMatching(/^19:\w+@thread\.v2$/), name: 'Refunds', kind: 'group', people: expect.arrayContaining([MIA, EDDIE]), changedAt: expect.any(String), link: expect.any(String) }])
    w.later(2_000)
    expect(await w.out('find-chats', { words: 'REFUND nora' })).toHaveLength(1)
    w.later(2_000)
    const { chat } = await w.out('write-in-chat', { person: EDDIE, text: 'Secret words' })
    const [, ...found] = await w.out('find-chats', { words: 'eddie' })
    expect(found).toEqual([{ chat, name: null, kind: 'two', people: expect.arrayContaining([MIA, EDDIE]), changedAt: expect.any(String), link: expect.any(String) }])
    expect(JSON.stringify(found)).not.toContain('Secret')
    w.later(2_000)
    expect(await w.out('find-chats', { words: 'adam' })).toEqual([])
    await w.signIn('adam')
    expect(await w.out('find-chats', {})).toEqual([])
  })
})

describe('into a channel', () => {
  test('by its number or its address, with a subject, marks and somebody who is named', async () => {
    const text = '# Month **end**\n\nDone, [@Eddie](mention:EDITOR@acme.test) & <b>all</b> 😀\n\n- [x] paid'
    const made = await w.out('post-in-channel', { channel: invoices, subject: ' Größe & <i> ', text })
    expect(made).toEqual({ message: expect.stringMatching(/^\d+$/), channel: invoices, answerTo: null, writtenAt: expect.any(String), link: expect.stringContaining('https://teams.microsoft.com/l/message/') })
    expect(await html(invoices)).toEqual([['Größe & <i>', expect.stringMatching(/^<h1>Month <strong>end<\/strong><\/h1><p>Done, <at id="0">Eddie Editor<\/at> &amp; &lt;b&gt;all&lt;\/b&gt; 😀<\/p><ul><li>☑ paid<\/li><\/ul>$/)]])
    w.later(2_000)
    // "Copy link" at the channel and at the message
    const answer = await w.out('post-in-channel', { channel: link, text: 'Thanks', answerTo: made.link })
    expect(answer).toMatchObject({ channel: invoices, answerTo: made.message })
    w.later(2_000)
    // an answer to an answer stands in the same talk
    expect(await w.out('post-in-channel', { channel: link, text: 'Bye', answerTo: answer.link })).toMatchObject({ answerTo: made.message })
    expect(said(invoices.split('/')[1]!).map(({ from, root }) => [from, root])).toEqual([['mia', made.message], ['mia', made.message], ['mia', made.message]])
  })
  test('what is wrong is said before anything goes out', async () => {
    for (const channel of ['', 'Invoices', invoices.split('/')[1]!, `${invoices}/messages`, '../../me/chats', 'https://example.test/l/channel/19%3Ax%40thread.tacv2/x?groupId=0b8a2c1e-0000-4000-8000-000000000000', link.replace(/groupId=[^&]+/, ''), link.replace('https:', 'http:')]) {
      await refused('post-in-channel', { channel, text: 'x' }, /channel|has to/)
    }
    await refused('post-in-channel', { channel: invoices, text: 'x', answerTo: 'first' }, /number of a message/)
    await refused('post-in-channel', { channel: invoices, text: 'x', answerTo: `https://teams.microsoft.com/l/message/${encodeURIComponent(general.split('/')[1]!)}/1700000000000?groupId=x` }, /in another channel/)
    await refused('post-in-channel', { channel: invoices, text: 'x', subject: 'y', answerTo: '1700000000000' }, /no subject/)
    await refused('post-in-channel', { channel: invoices, text: '[@Eddie](mention:eddie)' }, /"eddie" is no mail address/)
    await refused('post-in-channel', { channel: invoices, text: `[@Otto](mention:${OTTO})` }, /Nobody in the company/)
    await refused('post-in-channel', { channel: invoices, text: '"'.repeat(20_000) }, /too long/)
    await refused('post-in-channel', { channel: invoices, text: '   ' }, /empty|has to|at least/)
    expect(said(invoices.split('/')[1]!)).toEqual([])
    expect(await w.ask('post-in-channel', { channel: invoices, text: 'x', answerTo: '1700000000000' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await w.ask('post-in-channel', { channel: `0b8a2c1e-0000-4000-8000-000000000000/${invoices.split('/')[1]}`, text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('only into the channels that the area allows', async () => {
    Object.assign(w.settings, { only: { 'post-in-channel': { channel: [general] } } })
    expect(await w.ask('post-in-channel', { channel: invoices, text: 'x' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(w.asked).toEqual([])
    await w.done('post-in-channel', { channel: general, text: 'x' })
  })
  test('of a team in which the person is not, and too fast', async () => {
    await w.signIn('nora')
    expect(await w.ask('post-in-channel', { channel: invoices, text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.signIn('mia')
    await w.done('post-in-channel', { channel: invoices, text: '1' })
    expect(await w.ask('post-in-channel', { channel: invoices, text: '2' })).toMatchObject({ code: 'too_many_calls' })
    expect(said(invoices.split('/')[1]!)).toHaveLength(1)
  })
})

describe('into a chat', () => {
  test('to one person, and into the same chat again', async () => {
    const one = await w.out('write-in-chat', { person: EDDIE.toUpperCase(), text: 'Hello [@Eddie](mention:editor@acme.test)' })
    expect(one).toEqual({ message: expect.any(String), chat: expect.stringMatching(/^19:.+@unq\.gbl\.spaces$/), writtenAt: expect.any(String), link: null })
    w.later(2_000)
    expect((await w.out('write-in-chat', { person: EDDIE, text: 'Again' })).chat).toBe(one.chat)
    w.later(2_000)
    await w.done('write-in-chat', { chat: one.chat, text: 'And again' })
    w.later(2_000)
    await w.done('write-in-chat', { chat: `https://teams.microsoft.com/l/chat/${encodeURIComponent(one.chat)}/0?tenantId=x`, text: 'Bye' })
    expect(said(one.chat).map(({ from, text }) => [from, text])).toEqual([['mia', 'Hello <at>Eddie Editor</at>'], ['mia', 'Again'], ['mia', 'And again'], ['mia', 'Bye']])
  })
  test('what is wrong is said before a chat is made', async () => {
    await refused('write-in-chat', { text: 'x' }, /Say either/)
    await refused('write-in-chat', { chat: '19:a@thread.v2', person: EDDIE, text: 'x' }, /Say either/)
    await refused('write-in-chat', { person: OTTO, text: 'x' }, /Nobody in the company/)
    await refused('write-in-chat', { person: MIA, text: 'x' }, /the account itself/)
    await refused('write-in-chat', { person: EDDIE, text: `[@Otto](mention:${OTTO})` }, /Nobody in the company/)
    for (const chat of ['Refunds', '../../messages', '19:a@thread.v2/messages', 'https://example.test/l/chat/19%3Aa%40thread.v2/0']) await refused('write-in-chat', { chat, text: 'x' }, /number of a chat/)
    expect(await w.ask('write-in-chat', { chat: '19:0123456789abcdef0123456789abcdef@thread.v2', text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await w.out('find-chats', { words: 'eddie' })).toHaveLength(1)
  })
  test('a chat of others stays closed, and the domains of the area hold', async () => {
    const { chat } = await w.out('write-in-chat', { person: EDDIE, text: 'x' })
    await w.signIn('adam')
    expect(await w.ask('write-in-chat', { chat, text: 'x' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    Object.assign(w.settings, { only: { 'write-in-chat': { person: ['fabrikam.test'] } } })
    expect(await w.ask('write-in-chat', { person: EDDIE, text: 'x' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(said(chat)).toHaveLength(1)
  })
})

describe('once', () => {
  const lost = async (action: string, input: JsonObject, which: (path: string) => boolean, isDone: boolean) => {
    const { call, written } = w.callOf(action, input)
    let times = 0
    w.onTheWay(async ([method, url], send) => {
      if (method !== 'POST' || !which(url.pathname)) return send()
      times++
      if (isDone) await send()
      throw new TypeError('The line broke.')
    })
    const outcome = await w.connector.write(call)
    w.onTheWay((_, send) => send())
    return { outcome, times, call, written }
  }
  test('nobody knows whether a message is there whose answer was lost, and it does not go again', async () => {
    for (const isDone of [true, false]) {
      const { outcome, times } = await lost('post-in-channel', { channel: isDone ? invoices : general, text: 'x' }, (path) => path.endsWith('/messages'), isDone)
      expect([outcome.kind, times]).toEqual(['not_known', 1])
    }
    expect([said(invoices.split('/')[1]!).length, said(general.split('/')[1]!).length]).toEqual([1, 0])
  })
  test('a chat that could not be opened means that nothing was said', async () => {
    const { outcome } = await lost('write-in-chat', { person: ADAM, text: 'x' }, (path) => path.endsWith('/chats'), true)
    expect(outcome.kind).toBe('not_sent')
    expect(places().flatMap(({ messages }) => messages)).toEqual([])
  })
})

describe('who', () => {
  test('a program writes nothing, and asks nothing', async () => {
    await w.asProgram([INVOICES], 'User.Read.All')
    const asked = w.asked.length
    for (const [action, input] of [['find-channels', {}], ['find-chats', {}], ['post-in-channel', { channel: invoices, text: 'x' }], ['write-in-chat', { person: EDDIE, text: 'x' }]] as const) expect(await w.ask(action, input)).toMatchObject({ code: 'person_needed' })
    expect(w.asked).toHaveLength(asked)
  })
  test('each action needs its own rights, and to begin a chat one more', async () => {
    await w.signIn('mia', [], 'ChatMessage.Send', 'User.ReadBasic.All')
    expect(await w.ask('write-in-chat', { person: EDDIE, text: 'x' })).toMatchObject({ code: 'right_missing', message: expect.stringMatching(/Chat\.Create/) })
    expect(await w.ask('write-in-chat', { chat: '19:0123456789abcdef0123456789abcdef@thread.v2', text: 'x' })).toMatchObject({ code: 'not_found' })
    for (const [action, input] of [['find-channels', {}], ['find-chats', {}], ['post-in-channel', { channel: invoices, text: 'x' }]] as const) expect(await w.ask(action, input)).toMatchObject({ code: 'right_missing' })
  })
})
