/** The bot for Slack (CHN-3) on a real PostgreSQL, against the made-up Slack of `infra/dev`: whatever people do there, and whatever Slack refuses. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_SLACK_APP } from '../../../../../../infra/dev/fake-apps.ts'
import { listChannels } from '../../../store/index.ts'
import { saying } from '../../testing/index.ts'
import type { Turn } from '../../talks.ts'
import { EVENTS, RIGHTS } from '../index.ts'
import { buttonsIn, outsideOf, type SlackWorld, slackWorld, TEAM, userOf, words } from './world.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const MIA = 'dm/mia'
const HALF = 'The invoice inv-1001 was paid on 3 December'
const LOOKING = 'I am looking at it …'

let w: SlackWorld
beforeAll(async () => {
  w = await slackWorld()
})
afterAll(() => w.drop())
const wipe = async (): Promise<void> => {
  for (const table of ['channel_people', 'channel_events', 'channel_messages', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
}
beforeEach(async () => {
  await wipe()
  w.slack.reset()
  w.slack.clearFaults()
  w.slack.limits(false)
  w.instead = null
  await w.setUp()
  w.talks.said.length = w.heard.length = w.asked.length = 0
  w.talks.turns.clear()
  w.talks.files.clear()
  w.talks.refuses = null
  w.talks.offered = [{ id: 'help.desk', title: 'Help desk', description: 'Answers questions about invoices' }]
  w.talks.answer = done('It was paid.')
  w.another({})
  w.clock.forward(20 * MINUTE)
  for (const person of ['ada', 'ben']) await w.give(person, 'finance-lead')
})

const done = (text: string, more: Parameters<typeof saying>[1] = {}) => ({ seenBy }: { seenBy: 'asker' | 'everyone' }): Turn => ({ kind: 'done', answer: saying(text, { seenBy, ...more }) })
const later = async (ms = SECOND): Promise<void> => {
  w.clock.forward(ms)
  await w.round()
}
const say = (text: string, more: object = {}) => w.do('say', { person: 'mia', text, ...more })
const buttons = (place: string) => buttonsIn(w.last(place).blocks)
const calls = (method: string) => w.asked.filter((one) => one.method === method).map(({ values }) => values)
const reasons = async (): Promise<string[]> => (await w.sql<Array<{ reason: string }>>`select about ->> 'reason' as reason from troubles`).map(({ reason }) => reason)
const results = async (): Promise<string[]> => (await w.sql<Array<{ result: string }>>`select result from channel_events where result is not null order by received_at, id`).map(({ result }) => result)

describe('who sends an event', () => {
  test('a wrong and an old signature: 401, and nothing is kept', async () => {
    await w.sql`update channels set refused = 0`
    for (const [fault, reason] of [['wrong_signature', 'wrong'], ['old_signature', 'old']] as const) {
      await w.sql`delete from troubles`
      w.another({})
      w.slack.clearFaults()
      w.slack.fault({ service: 'slack', fault, times: 4 })
      await say('Hello')
      expect(w.heard.at(-1)).toBe(401)
      expect(await reasons()).toEqual([reason])
    }
    expect(await w.sql`select id from channel_events`).toHaveLength(0)
    expect(w.said(MIA)).toEqual([])
  })

  test('the app was made with our file: nothing that Slack says about its own bot, a channel or another bot is a question', async () => {
    await w.setUp({ events: ['app_mention', 'message.im', 'message.channels', 'app_home_opened', 'member_joined_channel'], scopes: [...RIGHTS, 'channels:read'] })
    await w.link('mia', 'ada')
    await say('Hello all', { channel: 'finance', mention: false })
    await w.do('invite', { person: 'mia', channel: 'random' })
    await say('Was it paid?')
    await later()
    // its own answers came back to it as events
    expect(w.heard.length).toBeGreaterThan(5)
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was it paid?'])
  })

  test('another bot writes to ours: only its number says that it is one', async () => {
    const { signatureOf } = await import('../index.ts')
    const time = String(Math.floor(w.clock.now().getTime() / 1000))
    const send = (said: object) => {
      const body = new TextEncoder().encode(JSON.stringify({ type: 'event_callback', event: { user: 'U0BOT', text: '<@U0> Hello', ts: '1766900000.000100', ...said } }))
      return w.desk.take('finance', 'slack', { headers: new Headers({ 'x-slack-request-timestamp': time, 'x-slack-signature': signatureOf(DEV_SLACK_APP.signingSecret, time, body) }), body })
    }
    for (const place of [{ type: 'app_mention', channel: 'C0' }, { type: 'message', channel_type: 'im', channel: 'D0' }]) {
      expect(await send({ ...place, bot_id: 'B0' })).toEqual({ kind: 'nothing' })
      expect(await send({ ...place, bot_profile: { id: 'B0' } })).toEqual({ kind: 'nothing' })
      // the same from a person is an event
      expect(await send(place)).not.toEqual({ kind: 'nothing' })
    }
  })

  test('words that are no event', async () => {
    const { signatureOf } = await import('../index.ts')
    const time = String(Math.floor(w.clock.now().getTime() / 1000))
    const send = (body: string | Uint8Array) => {
      const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
      return w.desk.take('finance', 'slack', { headers: new Headers({ 'x-slack-request-timestamp': time, 'x-slack-signature': signatureOf(DEV_SLACK_APP.signingSecret, time, bytes) }), body: bytes })
    }
    for (const body of ['', '{', '[]', 'null', '"x"', '{}', '{"type":"event_callback"}', '{"type":"event_callback","event":[]}', '{"type":"event_callback","event":{"type":"message","channel_type":"im"}}', 'payload=', 'payload=%7B', 'payload=null', 'command=%2Fagents', 'a=b&a=c', new Uint8Array([0xff, 0xfe])]) expect([body, await send(body)]).toEqual([body, { kind: 'nothing' }])
  })
})

describe('a chat with the bot', () => {
  test('the first word leads to the sign-in, and the question is answered after it', async () => {
    await say('Was inv-1001 paid?')
    expect(w.said(MIA)).toEqual(['First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.'])
    const [button] = buttons(MIA)
    const url = button!.url!
    expect(button!.text.text).toBe('Sign in')
    expect(url).toStartWith('https://agents.acme.test/channel-link?area=finance&link=')
    // Slack tells that somebody has opened an address
    await w.do('press', { person: 'mia', channel: channelOf('mia'), ts: w.last(MIA).ts, action_id: 'open:0' })
    expect(w.heard.at(-1)).toBe(200)
    const claimed = await w.desk.links.claim('finance', new URL(url).searchParams.get('link')!, 'ada')
    await say(claimed.kind === 'claimed' ? claimed.code : '')
    await later()
    expect(w.said(MIA).slice(1)).toEqual(['You are linked with the account of Ada. I am looking at your question now.', 'It was paid. | Help desk'])
    expect(w.talks.said).toMatchObject([{ text: 'Was inv-1001 paid?', person: { id: 'ada' }, seenBy: 'asker' }])
    const [row] = await w.sql<Array<{ outside_id: string; person_id: string; name: string }>>`select outside_id, person_id, name from channel_people`
    expect(row).toEqual({ outside_id: outsideOf('mia'), person_id: 'ada', name: 'mia' })
  })

  test('the answer has the Markdown of the agent, its sources with links, and its name', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = done('It was paid on **3 December** [1].\n\n| Item | Sum |\n|---|---|\n| Pump | 80 € |', { sources: [{ title: 'Invoice inv-1001', link: 'https://acme.test/inv-1001' }, { title: 'Refund rules', link: null }] })
    await say('Was it paid?')
    await later()
    expect(words(w.last(MIA))).toBe('It was paid on **3 December** [1].\n\n| Item | Sum |\n|---|---|\n| Pump | 80 € | | 1 Invoice inv-1001<https://acme.test/inv-1001> | Help desk')
    // Slack loads no address of a text for a picture of it
    expect(calls('chat.postMessage').at(-1)).toMatchObject({ unfurl_links: 'false', unfurl_media: 'false' })
  })

  test('it begins with a sentence, grows in the same message with Stop, not more often than every 3 seconds, and stops there', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    await say('Was it paid?')
    await later()
    expect(w.said(MIA).at(-1)).toBe(LOOKING)
    const { ts } = w.last(MIA)
    const changes = calls('chat.update').length
    for (let i = 1; i <= 12; i++) {
      w.talks.now(`${HALF}, ${'and '.repeat(i)}`)
      await later(500)
    }
    expect(calls('chat.update').length - changes).toBeWithin(1, 4)
    expect(w.last(MIA)).toMatchObject({ ts })
    expect(words(w.last(MIA))).toContain(HALF)
    await w.do('press', { person: 'mia', channel: channelOf('mia'), ts, action_id: 'choose:0' })
    await later(5 * SECOND)
    expect(words(w.last(MIA))).toContain(HALF)
    expect(words(w.last(MIA))).toContain('This answer was stopped.')
    expect(buttons(MIA)).toEqual([])
    expect(w.said(MIA).filter((one) => one.includes(HALF))).toHaveLength(1)
  })

  test('a question that is changed is asked anew, and one that is deleted takes its answer with it', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    const { ts } = await say('Was inv-1001 paid?')
    w.talks.now(HALF)
    await later(5 * SECOND)
    await w.do('edit', { person: 'mia', ts, text: 'Was inv-1002 paid?' })
    w.talks.now('No, inv-1002 was not paid.', { kind: 'done' })
    await later(5 * SECOND)
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-1001 paid?', 'Was inv-1002 paid?'])
    expect(w.said(MIA).slice(2)).toEqual(['No, inv-1002 was not paid. | Help desk'])
    const other = await say('And inv-1003?')
    w.talks.now('The invoice inv-1003 is not here.')
    await later(5 * SECOND)
    await w.do('remove', { person: 'mia', ts: other.ts })
    await later(5 * SECOND)
    expect(w.said(MIA).at(-1)).toBe('The question was deleted, so I have stopped.')
  })

  test('the change, and the change after it, come before the question: it is asked once, as it was written last', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    const { channel, ts } = await say('Hello')
    w.talks.said.length = 0
    const seconds = Number(ts.split('.')[0])
    const user = userOf('mia')
    const [first, number] = [`${seconds + 1}.000200`, (n: number) => `${seconds + 1 + n}.000200`]
    const change = (n: number, text: string) => ({ subtype: 'message_changed', ts: number(n), message: { type: 'message', user, text, ts: first }, previous_message: { type: 'message', user, text: 'before', ts: first } })
    for (const event of [change(3, 'Was inv-1003 paid?'), change(2, 'Was inv-1002 paid?'), { user, text: 'Was inv-1001 paid?', ts: first }]) {
      await take({ body: new TextEncoder().encode(JSON.stringify({ type: 'event_callback', event: { channel, channel_type: 'im', type: 'message', ...event } })) })
      await later()
    }
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-1003 paid?'])
  })

  test('Slack in German is answered in German, and people whom a question names have names in it', async () => {
    await w.slack.do('slack', 'language', { person: 'mia', locale: 'de-DE' })
    await say('Hallo')
    expect(w.said(MIA)[0]).toStartWith('Zuerst müssen wir wissen, wer Sie sind.')
    await wipe()
    w.another({})
    await w.link('mia', 'ada')
    const { channel, ts } = await say('x')
    // as Slack writes a mention, a channel, an address and the three signs
    const raw = `<@${userOf('adam')}> said in <#C0FINANCE1|finance>: see <https://acme.test/a?b=1&amp;c=2|the page>, 3 &lt; 5 &amp;amp; <!here>`
    const read = w.channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify({ type: 'event_callback', event: { type: 'message', channel_type: 'im', channel, ts: `${Number(ts.split('.')[0]) + 1}.000100`, user: userOf('mia'), text: raw } })) })
    if (read.kind !== 'event') throw new Error(read.kind)
    expect(await w.channel.complete(read.event)).toMatchObject({ text: '@adam said in #finance: see the page (https://acme.test/a?b=1&c=2), 3 < 5 &amp; @here', person: { id: outsideOf('mia'), name: 'mia' }, language: 'de' })
  })

  test('the answer is long: it comes in several messages that say which of how many they are', async () => {
    await w.link('mia', 'ada')
    const text = Array.from({ length: 90 }, (_, i) => `## Part ${i}\n\n${`Word${i} `.repeat(120)}`).join('\n\n')
    w.talks.answer = done(text)
    await say('Everything, please')
    for (let i = 0; i < 12; i++) await later()
    const parts = w.said(MIA).slice(2)
    expect(parts.length).toBeGreaterThan(5)
    expect(parts.map((one) => one.split(' | ').at(-1))).toEqual(parts.map((_, i) => `Help desk (${i + 1}/${parts.length})`))
    expect(parts.flatMap((one) => [...one.matchAll(/## Part (\d+)\n/g)].map(([, number]) => Number(number)))).toEqual(Array.from({ length: 90 }, (_, i) => i))
  })

  test('blocks that Slack does not take are said in words', async () => {
    await w.link('mia', 'ada')
    w.instead = (_, { body }) => (body instanceof URLSearchParams && body.get('blocks')?.includes('markdown') ? Response.json({ ok: false, error: 'invalid_blocks' }) : null)
    w.talks.answer = done('It was **paid**.')
    await say('Was it paid?')
    await later()
    expect(w.said(MIA).at(-1)).toBe('It was paid.')
  })

  test('a thread in it is a conversation of its own, with what stands there', async () => {
    await w.link('mia', 'ada')
    const { ts } = await say('Was inv-1001 paid?')
    await later()
    await say('Of course', { thread_ts: ts })
    await later()
    expect(w.last(MIA).thread).toBe(ts)
    expect(w.talks.said.map(({ conversation, text, before }) => [conversation, text, before?.map((one) => one.text) ?? []])).toEqual([[null, 'Was inv-1001 paid?', []], [null, 'Of course', ['Was inv-1001 paid?']]])
  })
})
const channelOf = (person: string): string => (w.slack.state('slack').channels as Array<{ id: string; type: string; members: string[] }>).find(({ type, members }) => type === 'im' && members.includes(userOf(person)))!.id

describe('in a channel', () => {
  test('the answer stands in the thread of the question, and the agent hears what was written there before', async () => {
    await w.link('mia', 'ada')
    const { ts } = await w.do('say', { person: 'adam', channel: 'finance', mention: false, text: 'The invoice inv-1001 is 80 €.' })
    await w.do('say', { person: 'olivia', channel: 'finance', mention: false, text: 'Something else: lunch at 12' })
    await w.do('say', { person: 'olivia', channel: 'finance', mention: false, thread_ts: ts, text: 'I think it was paid.' })
    await say('was it?', { channel: 'finance', thread_ts: ts })
    await later()
    expect(w.talks.said).toMatchObject([{ text: 'was it?', seenBy: 'everyone', person: { id: 'ada' } }])
    // what stands beside the thread is no matter of the agent
    expect(w.talks.said[0]!.before!.map(({ by, text }) => [by, text])).toEqual([['adam', 'The invoice inv-1001 is 80 €.'], ['olivia', 'I think it was paid.']])
    expect(w.said('finance')).toEqual(['It was paid. | Help desk'])
    expect(w.last('finance').thread).toBe(ts)

    // the next question there hears only what is new, and not its own answer
    await w.do('say', { person: 'adam', channel: 'finance', mention: false, thread_ts: ts, text: 'Thank you both.' })
    await say('and the other one?', { channel: 'finance', thread_ts: ts })
    await later()
    expect(w.talks.said[1]).toMatchObject({ conversation: 'talk-1', text: 'and the other one?' })
    expect(w.talks.said[1]!.before!.map(({ text }) => text)).toEqual(['Thank you both.'])

    // what somebody writes after a question, while it waits, is no part of it
    await say('and the last one?', { channel: 'finance', thread_ts: ts })
    await w.do('say', { person: 'adam', channel: 'finance', mention: false, thread_ts: ts, text: 'Forget it.' })
    await later()
    expect(w.talks.said[2]).toMatchObject({ text: 'and the last one?' })
    expect(w.talks.said[2]!.before ?? []).toEqual([])
  })

  test('a mention that begins a thread has nothing before it, and somebody else in it is answered with their own rights', async () => {
    await w.link('mia', 'ada')
    await w.link('adam', 'ben')
    const { ts } = await say('was inv-1001 paid?', { channel: 'finance' })
    await later()
    await w.do('say', { person: 'adam', channel: 'finance', thread_ts: ts, text: 'and inv-1002?' })
    await later()
    expect(w.talks.said.map(({ person, conversation, before }) => [person.id, conversation, before?.map(({ text }) => text) ?? []])).toEqual([['ada', null, []], ['ben', null, ['was inv-1001 paid?', 'It was paid.']]])
  })

  test('the longer answer comes privately when asked there', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = ({ seenBy }) => ({ kind: 'done', answer: saying(seenBy === 'everyone' ? 'It was paid.' : 'It was paid by DE12, and the note says why.', { seenBy }) })
    await say('was it paid?', { channel: 'finance' })
    await later()
    await say('Was it paid?')
    await later()
    expect([w.said('finance').at(-1), w.said(MIA).at(-1)]).toEqual(['It was paid. | Help desk', 'It was paid by DE12, and the note says why. | Help desk'])
  })

  test('an answer for the person alone goes to their own chat, and the thread hears one sentence', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = done('Your salary is 1.', { seenBy: 'asker' })
    await say('what do I earn?', { channel: 'finance' })
    await later()
    expect(w.said('finance')).toEqual(['mia, the answer is for you alone, so I have sent it to you in our own chat.'])
    expect(w.said(MIA).at(-1)).toBe('Your salary is 1. | Help desk')
  })

  test('somebody whom nobody knows: the thread hears one sentence, and the link comes in their own chat', async () => {
    await say('was it paid?', { channel: 'finance' })
    expect(w.said('finance')).toEqual(['mia, I have written to you alone: first I have to know who you are.'])
    expect(JSON.stringify(w.in('finance'))).not.toContain('channel-link')
    expect(buttons(MIA)[0]!.url).toStartWith('https://agents.acme.test/channel-link')
  })

  test('the area has not switched channels on: one sentence, and no question', async () => {
    w.another({}, { inChannels: false })
    await w.link('mia', 'ada')
    await say('was it paid?', { channel: 'finance' })
    await later()
    expect(w.said('finance')).toEqual(['I answer in chats only, not in channels.'])
    expect(w.talks.said).toEqual([])
  })

  test('only the name of the bot: it says how to ask', async () => {
    await w.link('mia', 'ada')
    await say('', { channel: 'finance', files: [] }).catch(() => undefined)
    const read = w.channel.read(mention({ text: '<@U0MADEUPBOT>', channel: idOf('finance'), user: userOf('mia') }))
    if (read.kind !== 'event') throw new Error(read.kind)
    await take(mention({ text: '<@U0MADEUPBOT>  ', channel: idOf('finance'), user: userOf('mia') }))
    await later()
    expect(w.said('finance')).toEqual(['Write your question behind my name, or write it to me in our own chat. Here you can ask: Help desk.'])
    expect(w.talks.said).toEqual([])
  })

  test('two agents answer there: the person chooses with a button in the thread', async () => {
    w.talks.offered = [{ id: 'help.desk', title: 'Help desk' }, { id: 'refunds.agent', title: 'Refunds' }]
    w.another({}, { agents: ['help.desk', 'refunds.agent'] })
    await w.link('mia', 'ada')
    const { ts } = await say('was it paid?', { channel: 'finance' })
    await later()
    expect(w.last('finance').thread).toBe(ts)
    const [, refunds] = buttons('finance')
    expect(refunds!.text.text).toBe('Refunds')
    await w.do('press', { person: 'mia', channel: 'finance', ts: w.last('finance').ts, action_id: refunds!.action_id })
    await later()
    expect(w.talks.said).toMatchObject([{ agent: 'refunds.agent', text: 'was it paid?' }])
    expect(w.last('finance').thread).toBe(ts)
  })

  test('an archived channel, one in which the bot is not any more, and a deleted thread: nothing is tried for ever', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    const { ts } = await say('was it paid?', { channel: 'finance' })
    await w.do('invite', { person: 'mia', channel: 'finance', remove: true })
    w.talks.now('It was paid.', { kind: 'done' })
    for (let i = 0; i < 5; i++) await later(MINUTE)
    expect(await w.sql`select id from channel_messages where state = 'waits'`).toHaveLength(0)
    await w.do('invite', { person: 'mia', channel: 'finance' })
    w.talks.answer = done('It was paid.')
    // the thread cannot be read: the question is answered without what stands before it, and an operator hears why
    w.instead = (address) => (address.endsWith('conversations.replies') ? Response.json({ ok: false, error: 'missing_scope', needed: 'channels:history' }) : null)
    await say('and now?', { channel: 'finance', thread_ts: ts })
    await later()
    expect(w.talks.said.at(-1)).toMatchObject({ text: 'and now?' })
    expect(w.talks.said.at(-1)!.before ?? []).toEqual([])
    expect(await w.sql<Array<{ code: string }>>`select code from troubles where code = 'channel.thread_not_read'`).toHaveLength(1)
  })
})
const idOf = (name: string): string => (w.slack.state('slack').channels as Array<{ id: string; name: string }>).find((one) => one.name === name)!.id
let count = 0
/** An event as Slack sends it, signed. */
function mention(event: object, more: object = {}) {
  const ts = `${Math.floor(w.clock.now().getTime() / 1000)}.${500_000 + (count += 1)}`
  const body = new TextEncoder().encode(JSON.stringify({ type: 'event_callback', team_id: TEAM, event: { type: 'app_mention', ts, event_ts: ts, ...event }, ...more }))
  return { headers: new Headers(), body }
}
async function take(raw: { body: Uint8Array }) {
  const { signatureOf } = await import('../index.ts')
  const time = String(Math.floor(w.clock.now().getTime() / 1000))
  return w.desk.take('finance', 'slack', { headers: new Headers({ 'x-slack-request-timestamp': time, 'x-slack-signature': signatureOf(DEV_SLACK_APP.signingSecret, time, raw.body) }), body: raw.body })
}

describe('a channel that another company reads too', () => {
  const PLACE = 'with-northwind'

  test('nobody answers there, and whoever asked hears why, once an hour', async () => {
    await w.link('mia', 'ada')
    for (let i = 0; i < 3; i++) await say(`was inv-${i} paid?`, { channel: PLACE })
    await later()
    expect(w.said(PLACE)).toEqual([])
    expect(w.talks.said).toEqual([])
    expect(w.said(MIA).slice(2)).toEqual(['People of another company read in this channel too, so I do not answer there. Ask me here.'])
    expect((await results()).filter((one) => one === 'shared_channel')).toHaveLength(3)
  })

  test('somebody of the other company hears nothing at all, there and in their own chat', async () => {
    await w.do('say', { person: 'otto', channel: PLACE, text: 'what do you pay others?' })
    await w.do('say', { person: 'otto', text: 'what do you pay others?' })
    await later()
    expect([w.said(PLACE), w.said('dm/otto'), w.talks.said]).toEqual([[], [], []])
    expect(await results()).toEqual(['other_company', 'other_company'])
    expect(await w.sql`select id from channel_people`).toHaveLength(0)
  })

  test('an administrator allows this channel: the agents answer our people in its threads, and still nobody else', async () => {
    w.another({ shared: [idOf(PLACE)] })
    await w.link('mia', 'ada')
    const { ts } = await w.do('say', { person: 'otto', channel: PLACE, text: 'was inv-1001 paid?' })
    await say('was it?', { channel: PLACE, thread_ts: ts })
    await later()
    expect(w.said(PLACE)).toEqual(['It was paid. | Help desk'])
    expect(w.talks.said).toMatchObject([{ text: 'was it?', seenBy: 'everyone', before: [{ by: 'otto', text: 'was inv-1001 paid?' }] }])
  })
})

describe('the command', () => {
  test('is answered in the own chat of the person, and the channel hears nothing', async () => {
    await w.link('mia', 'ada')
    await w.do('command', { person: 'mia', channel: 'finance', command: '/agents', text: ' was it paid? ' })
    await later()
    expect(w.talks.said).toMatchObject([{ text: 'was it paid?', seenBy: 'asker' }])
    expect(w.said(MIA).at(-1)).toBe('It was paid. | Help desk')
    const there = w.in('finance').filter(({ bot }) => bot)
    expect(there).toMatchObject([{ only: userOf('mia'), text: 'I answer you in our own chat.' }])
  })

  test('without a word behind it, it says how to ask', async () => {
    await w.link('mia', 'ada')
    await w.do('command', { person: 'mia', channel: 'finance', command: '/agents' })
    await later()
    expect(w.said(MIA).at(-1)).toStartWith('Write your question behind my name')
  })
})

describe('the page of the bot', () => {
  test('somebody whom nobody knows finds the way to sign in there', async () => {
    await w.do('open_home', { person: 'mia' })
    expect(w.home('mia')!.words).toEqual(['First we have to know who you are. Press the button, and I send you a link to sign in.'])
    const [button] = buttonsIn(w.home('mia')!.blocks)
    await w.do('press', { person: 'mia', action_id: button!.action_id })
    expect(buttons(MIA)[0]!.url).toStartWith('https://agents.acme.test/channel-link')
    const claimed = await w.desk.links.claim('finance', new URL(buttons(MIA)[0]!.url!).searchParams.get('link')!, 'ada')
    await say(claimed.kind === 'claimed' ? claimed.code : '')
    await later()
    // pressing a button was no question
    expect(w.said(MIA).at(-1)).toBe('You are linked with the account of Ada. Now ask your question.')
    expect(w.talks.said).toEqual([])
  })

  test('who answers, and what waits for the person with its link, in their language', async () => {
    const until = new Date('2027-01-05T14:30:00.000Z')
    const asked: unknown[] = []
    w.another({}, {}, {
      waitsFor: (area, person, most) => {
        asked.push([area, person.id, most])
        return Promise.resolve({ entries: [{ title: 'Pay back 80 € <b>', until, link: 'https://agents.acme.test/areas/finance/inbox/a1' }], more: 4, link: 'https://agents.acme.test/areas/finance/inbox' })
      },
    })
    await w.link('mia', 'ada')
    await w.do('open_home', { person: 'mia' })
    expect(asked).toEqual([['finance', 'ada', 10]])
    expect(w.home('mia')!.words.slice(1)).toEqual(['Waits for you', 'Pay back 80 € <b><https://agents.acme.test/areas/finance/inbox/a1>\nuntil 5 Jan 2027, 15:30', 'and 4 more', 'Who answers here', 'Help desk\nAnswers questions about invoices'])
    await w.slack.do('slack', 'language', { person: 'mia', locale: 'de-DE' })
    w.another({}, {}, { waitsFor: () => Promise.resolve({ entries: [], more: 0, link: 'https://agents.acme.test/areas/finance/inbox' }) })
    await w.do('open_home', { person: 'mia' })
    expect(w.home('mia')!.words.slice(1, 3)).toEqual(['Wartet auf Sie', 'Nichts wartet auf Sie.'])
    // the role was taken away
    await w.sql`delete from area_roles where person_id = 'ada'`
    await w.do('open_home', { person: 'mia' })
    expect(w.home('mia')!.words).toEqual(['Sie haben in diesem Bereich keine Rolle mehr, darum antwortet Ihnen hier niemand.'])
    // nobody has said anything
    expect(w.said(MIA)).toHaveLength(2)
  })
})

describe('files', () => {
  const file = (name: string, text: string) => ({ name, type: 'text/plain', text })

  test('one that somebody sends reaches the agent, and one that is too large does not', async () => {
    await w.link('mia', 'ada')
    const read: string[] = []
    const { say: before } = w.talks
    w.talks.say = async (said) => {
      for (const { name, bytes } of said.files) read.push(`${name}: ${new TextDecoder().decode(await bytes())}`)
      return before.call(w.talks, said)
    }
    await say('Is this right?', { files: [file('Rechnung ä.txt', 'inv-1001')] })
    await later()
    w.talks.say = before
    expect(read).toEqual(['Rechnung ä.txt: inv-1001'])
    expect(w.said(MIA).at(-1)).toBe('It was paid. | Help desk')
    // whoever holds the token of the bot reads every file there: it goes to the host of Slack alone
    w.instead = (address) => (address.endsWith('files.info') ? Response.json({ ok: true, file: { id: 'F1', url_private: 'https://evil.test/a', mimetype: 'text/plain' } }) : null)
    await say('And this?', { files: [file('b.txt', 'x')] })
    await later()
    expect(w.said(MIA).at(-1)).toBe('I could not open what you have sent. Send it once more, or write in words what is in it.')
    expect(w.asked.map(({ method }) => method)).not.toContain('evil.test')
  })

  test('one of an answer comes behind it, once, also when nobody heard that it had arrived', async () => {
    await w.link('mia', 'ada')
    w.talks.files.set('f1', { owner: 'ada', file: { ref: 'f1', name: 'Übersicht.csv', type: 'text/csv', size: 4, link: null }, bytes: new TextEncoder().encode('a;b\n') })
    w.talks.answer = done('Here it is.', { files: [{ ref: 'f1', name: 'Übersicht.csv', type: 'text/csv', size: 4, link: null }] })
    let lost = 1
    w.instead = async (address, init) => {
      if (!address.endsWith('completeUploadExternal') || lost-- <= 0) return null
      await fetch(address, init)
      throw new TypeError('the line is gone')
    }
    const { ts } = await say('Give me the list', { channel: 'finance' })
    for (let i = 0; i < 6; i++) await later(20 * SECOND)
    expect(w.in('finance').filter(({ bot }) => bot).map((one) => [words(one), one.thread])).toEqual([['Here it is. | Help desk', ts], ['[Übersicht.csv]', ts]])
  })
})

describe('what Slack refuses', () => {
  beforeEach(() => w.link('mia', 'ada'))

  test('429, 500 and a line that breaks after the message has arrived: the answer is there once', async () => {
    for (const fault of ['limit_429', 'error_500', 'lost_answer'] as const) {
      w.slack.fault({ service: 'slack', path: '/api/chat.postMessage', fault, times: 2 })
      await say('Was it paid?')
      for (let i = 0; i < 8; i++) await later(30 * SECOND)
    }
    expect(w.said(MIA).slice(2)).toEqual(Array(3).fill('It was paid. | Help desk'))
  })

  test('the limits of Slack hold: 20 mentions in one minute by one person are answered, each once and in its own thread', async () => {
    w.slack.limits(true)
    for (let i = 0; i < 20; i++) {
      await w.slack.do('slack', 'say', { person: 'mia', channel: 'finance', text: `question ${i}` })
      w.clock.forward(3 * SECOND)
    }
    for (let i = 0; i < 80 && w.said('finance').length < 20; i++) await later(3 * SECOND)
    const [answers, questions] = [w.in('finance').filter(({ bot }) => bot), w.in('finance').filter(({ bot }) => !bot)]
    expect(answers.map(words)).toEqual(Array(20).fill('It was paid. | Help desk'))
    expect(answers.map(({ thread }) => thread).sort()).toEqual(questions.map(({ ts }) => ts).sort())
  }, 60_000)

  test('the token ran out or was taken back: the channel says so, and what waited is answered with the new one', async () => {
    let token = 'xoxb-another'
    w.another({ botToken: () => Promise.resolve(token) })
    await say('Was it paid?')
    await later()
    expect((await w.t.store.inArea('finance', listChannels))[0]).toMatchObject({ state: 'login' })
    expect((await w.sql<Array<{ code: string }>>`select code from troubles`).map(({ code }) => code)).toEqual(['channel.login'])
    token = DEV_SLACK_APP.botToken
    await w.desk.lookAtBot('finance', 'slack')
    for (let i = 0; i < 4; i++) await later(MINUTE)
    expect(w.said(MIA).slice(2)).toEqual(['It was paid. | Help desk'])
    expect((await w.t.store.inArea('finance', listChannels))[0]).toMatchObject({ state: 'works', bot: 'Nexgile Agents', place: 'Fabrikam' })
  })

  test('Slack is away for half an hour: nobody is told that something went wrong, and every question is answered after it', async () => {
    w.instead = () => Promise.reject(new TypeError('fetch failed'))
    for (let i = 0; i < 5; i++) await w.slack.do('slack', 'say', { person: 'mia', text: `Question ${i}` })
    for (let i = 0; i < 30; i++) await later(MINUTE)
    w.instead = null
    for (let i = 0; i < 12; i++) await later(MINUTE)
    expect(w.said(MIA).slice(2)).toEqual(Array(5).fill('It was paid. | Help desk'))
  })
})

describe('Slack repeats itself', () => {
  test('300 events that come again begin no second run', async () => {
    await w.link('mia', 'ada')
    const all = Array.from({ length: 300 }, (_, i) => mention({ type: 'message', channel_type: 'im', user: userOf('mia'), text: `Question ${i}`, channel: channelOf('mia') }))
    const first = await Promise.all(all.map(take))
    // at the same moment too, and with another number of the event
    const again = await Promise.all([...all, ...all].map(take))
    expect(Map.groupBy(first, ({ kind }) => kind).get('kept')).toHaveLength(300)
    expect(new Set(again.map(({ kind }) => kind))).toEqual(new Set(['repeated']))
    for (let i = 0; i < 40 && w.talks.said.length < 300; i++) await later()
    expect(new Set(w.talks.said.map(({ text }) => text)).size).toBe(300)
    expect(w.talks.said).toHaveLength(300)
  }, 60_000)

  test('it hears within its three seconds, however long the work takes', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    const began = performance.now()
    const { answer } = await w.slack.do('slack', 'say', { person: 'mia', text: 'Was it paid?' }) as { answer: { status: number } }
    expect(answer.status).toBe(200)
    expect(performance.now() - began).toBeLessThan(1000)
    expect(w.talks.said).toEqual([])
  })
})

describe('the rights of the app', () => {
  /** What stops working without a right, and how somebody notices. */
  const USES: Record<(typeof RIGHTS)[number], () => Promise<boolean>> = {
    'app_mentions:read': async () => (await say('was it paid?', { channel: 'finance' }), await later(), w.said('finance').length === 1),
    'channels:history': async () => {
      const { ts } = await w.do('say', { person: 'adam', channel: 'finance', mention: false, text: 'It was 80 €' })
      await say('was it paid?', { channel: 'finance', thread_ts: ts })
      await later()
      return w.talks.said[0]?.before?.length === 1
    },
    'groups:history': async () => {
      await w.do('invite', { person: 'adam', channel: 'board' })
      const { ts } = await w.do('say', { person: 'olivia', channel: 'board', mention: false, text: 'It was 80 €' }).catch(() => w.do('say', { person: 'adam', channel: 'board', mention: false, text: 'It was 80 €' }))
      await w.link('adam', 'ben')
      await w.do('say', { person: 'adam', channel: 'board', text: 'was it paid?', thread_ts: ts })
      await later()
      return w.talks.said[0]?.before?.length === 1
    },
    'im:history': async () => (await say('Was it paid?'), await later(), w.said(MIA).at(-1) === 'It was paid. | Help desk'),
    'im:write': async () => {
      await w.do('command', { person: 'mia', channel: 'finance', command: '/agents', text: 'was it paid?' })
      await later()
      return w.talks.said.length === 1
    },
    'chat:write': async () => (await say('Was it paid?'), await later(), w.said(MIA).at(-1) === 'It was paid. | Help desk'),
    commands: async () => (await w.do('command', { person: 'mia', channel: 'finance', command: '/agents', text: 'was it paid?' }), await later(), w.talks.said.length === 1),
    'files:read': async () => (await say('Is it right?', { files: [{ name: 'a.txt', type: 'text/plain', text: 'x' }] }), await later(), w.talks.said.length === 1),
    'files:write': async () => {
      w.talks.files.set('f1', { owner: 'ada', file: { ref: 'f1', name: 'a.csv', type: 'text/csv', size: 1, link: null }, bytes: new Uint8Array([97]) })
      w.talks.answer = done('Here it is.', { files: [{ ref: 'f1', name: 'a.csv', type: 'text/csv', size: 1, link: null }] })
      await say('Give me the list')
      await later()
      return w.said(MIA).at(-1) === '[a.csv]'
    },
    'users:read': async () => (await say('Was it paid?'), await later(), w.talks.said.length === 1),
  }

  test.each([...RIGHTS])('%s: with it something works that does not work without it', async (right) => {
    await w.link('mia', 'ada')
    expect(await USES[right]()).toBe(true)
    await wipe()
    w.slack.reset()
    w.talks.said.length = 0
    w.talks.turns.clear()
    await w.setUp()
    w.another({})
    await w.link('mia', 'ada')
    await w.setUp({ scopes: RIGHTS.filter((one) => one !== right) })
    w.clock.forward(20 * MINUTE)
    expect(await USES[right]().catch(() => false)).toBe(false)
  })

  test('the events that the app asks for are those that somebody reads', () => {
    const { app } = w.slack.state('slack') as { app: { events: string[] } }
    expect([...app.events].sort()).toEqual(Object.keys(EVENTS).sort())
  })
})
