/** The bot for Microsoft Teams (CHN-2) on a real PostgreSQL, against the made-up Teams of `infra/dev`: whatever people do there, and whatever Microsoft refuses. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEV_ENTRA } from '../../../../../../infra/dev/fake-apps.ts'
import { listChannels, noteChannelState } from '../../../store/index.ts'
import { saying } from '../../testing/index.ts'
import type { Turn } from '../../talks.ts'
import type { SignsIn } from '../../../chat/index.ts'
import type { TeamsChannel } from '../index.ts'
import { certificate, directoryOf, TENANT, type TeamsWorld, teamsWorld, words } from './world.ts'

const SECOND = 1000
const MINUTE = 60 * SECOND
const MIA = 'personal/mia'
const HALF = 'The invoice inv-1001 was paid on 3 December'

let w: TeamsWorld
beforeAll(async () => {
  w = await teamsWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  for (const table of ['channel_people', 'channel_events', 'channel_messages', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
  await w.sql`update people set directory_id = null`
  const { endpoint } = await w.teams.do('teams', 'bot', {})
  w.teams.reset()
  w.teams.clearFaults()
  w.instead = null
  await w.teams.do('teams', 'bot', { messaging_endpoint: endpoint })
  w.teams.limits(false)
  w.talks.said.length = w.heard.length = w.asked.length = 0
  w.talks.turns.clear()
  w.talks.files.clear()
  w.talks.refuses = null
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
const actionsOf = (place: string): Array<{ type: string; title: string; url: string }> => w.last(place).attachments?.[0]?.content.actions ?? []
const reasons = async (): Promise<string[]> => (await w.sql<Array<{ reason: string }>>`select about ->> 'reason' as reason from troubles`).map(({ reason }) => reason)
const count = async (table: string): Promise<number> => (await w.sql.unsafe<Array<{ n: number }>>(`select count(*)::int as n from ${table}`))[0]!.n

describe('who sends an event', () => {
  test.each(['other_bot', 'wrong_issuer', 'other_service_url', 'not_endorsed', 'none', 'no_bearer', 'other_tenant'])('%s: 401, and nothing is kept', async (forged) => {
    await w.sql`update channels set refused = 0`
    await say('Hello', { forged })
    expect(w.heard.at(-1)).toBe(401)
    // the one event is that the person has opened the chat
    expect(await w.sql`select kind from channel_events where kind = 'message'`).toHaveLength(0)
    expect(w.said(MIA)).toEqual([])
    const [row] = await w.t.store.inArea('finance', listChannels)
    expect(row).toMatchObject({ refused: 1 })
    expect(await reasons()).toEqual(['wrong'])
  })

  test('a token that ran out is an old one, and one that another key has signed is wrong', async () => {
    await say('Hello', { forged: 'ran_out' })
    expect(await reasons()).toEqual(['old'])
    w.teams.fault({ service: 'teams', fault: 'wrong_signature', times: 1 })
    await say('Hello')
    expect(w.heard.slice(-1)).toEqual([401])
  })

  test('the keys of Microsoft cannot be read: the event comes again, and is not refused', async () => {
    w.teams.fault({ service: 'teams', path: '/v1/.well-known/', fault: 'error_500', times: 20 })
    await say('Hello').catch(() => undefined)
    expect(w.heard).toContain(503)
    expect(w.heard).not.toContain(401)
    expect(await count('troubles')).toBe(0)
    w.teams.clearFaults()
    await say('Hello')
    expect(w.heard.at(-1)).toBe(200)
  })

  test('the keys are read once, and not for each event', async () => {
    for (let i = 0; i < 5; i++) await say(`Hello ${i}`)
    expect(w.asked.filter((one) => one.includes('login.botframework.com'))).toHaveLength(2)
  })

  test('words that are no event', async () => {
    const token = (body: string | Uint8Array) => w.desk.take('finance', 'teams', { headers: new Headers({ authorization: 'Bearer x.y.z' }), body: typeof body === 'string' ? new TextEncoder().encode(body) : body })
    for (const body of ['', '{', '[]', 'null', '"x"', '{}', '{"serviceUrl":7,"conversation":[]}', new Uint8Array([0xff, 0xfe]), ' '.repeat(1_100_000)]) expect(await token(body)).toEqual({ kind: 'not_proven' })
  })
})

describe('a chat with the bot', () => {
  test('the first word leads to the sign-in, and the question is answered after it', async () => {
    await say('Was inv-1001 paid?')
    expect(w.said(MIA)).toEqual(['First we have to know who you are. Sign in once with your company account, within the next 10 minutes. Until then you get no answers here.'])
    const { url, ...button } = actionsOf(MIA)[0]!
    expect(button).toEqual({ type: 'Action.OpenUrl', title: 'Sign in' })
    expect(url).toStartWith('https://agents.acme.test/channel-link?area=finance&link=')
    const claimed = await w.desk.links.claim('finance', new URL(url).searchParams.get('link')!, 'ada')
    await say(claimed.kind === 'claimed' ? claimed.code : '')
    await later()
    expect(w.said(MIA).slice(1)).toEqual(['You are linked with the account of Ada. I am looking at your question now.', 'Help desk | It was paid.'])
    expect(w.talks.said).toMatchObject([{ text: 'Was inv-1001 paid?', person: { id: 'ada' }, seenBy: 'asker' }])
    const [row] = await w.sql<Array<{ outside_id: string; person_id: string; name: string }>>`select outside_id, person_id, name from channel_people`
    expect(row).toEqual({ outside_id: directoryOf('mia'), person_id: 'ada', name: 'Mia Member' })
  })

  test('the answer is a card: the name of the agent, what it says, its sources, and that a machine has written it', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = done('It was paid on **3 December** [1].', { sources: [{ title: 'Invoice inv-1001', link: 'https://acme.test/inv-1001' }] })
    await say('Was it paid?')
    await later()
    const { attachments, entities } = w.last(MIA)
    expect(words(w.last(MIA))).toBe('Help desk | It was paid on 3 December [1]. | 1 Invoice inv-1001')
    expect(attachments).toMatchObject([{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.5' } }])
    expect(entities).toMatchObject([{ type: 'https://schema.org/Message', additionalType: ['AIGeneratedContent'] }])
  })

  test('it grows in one message with Stop, and stops there', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    await say('Was it paid?')
    const before = w.in(MIA).length
    // Teams shows that somebody writes
    expect(w.asked.filter((one) => one.startsWith('POST /smba')).length).toBeGreaterThan(w.said(MIA).length)
    w.talks.now(HALF)
    await later()
    expect(words(w.last(MIA))).toBe(`Help desk | ${HALF} …`)
    const { id } = w.last(MIA)
    w.talks.now(`${HALF}, and the`)
    await later()
    expect(w.last(MIA)).toMatchObject({ id, edited: true })
    await w.do('press', { person: 'mia', id, button: 'Stop' })
    await later()
    expect(words(w.last(MIA))).toContain(`${HALF}, and the`)
    expect(words(w.last(MIA))).toContain('This answer was stopped.')
    expect(w.in(MIA)).toHaveLength(before + 1)
    expect(actionsOf(MIA)).toEqual([])
  })

  test('a question that is changed is asked anew, one that is deleted takes its answer with it, and one that comes back does nothing', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = null
    const { id } = await say('Was inv-1001 paid?')
    w.talks.now(HALF)
    await later()
    await w.do('edit', { person: 'mia', id, text: 'Was inv-1002 paid?' })
    w.talks.now('No, inv-1002 was not paid.', { kind: 'done' })
    await later()
    expect(w.talks.said.map(({ text }) => text)).toEqual(['Was inv-1001 paid?', 'Was inv-1002 paid?'])
    expect(w.said(MIA).slice(2)).toEqual(['Help desk | No, inv-1002 was not paid.'])
    const other = await say('And inv-1003?')
    w.talks.now('The invoice inv-1003 is not here.')
    await later()
    await w.do('delete', { person: 'mia', id: other.id })
    await later()
    expect(w.said(MIA).at(-1)).toBe('The question was deleted, so I have stopped.')
    await w.do('undelete', { person: 'mia', id: other.id })
    await later()
    expect(w.talks.said).toHaveLength(3)
  })

  test('a German Teams hears German, and the same event twice is one question', async () => {
    await say('Hallo')
    const event = { type: 'message', id: '1', timestamp: '2027-01-04T09:00:00.000Z', channelId: 'msteams', serviceUrl: 'https://smba.trafficmanager.net/emea/x/', locale: 'de-CH', text: 'Hallo&nbsp;', from: { id: '29:1', name: 'Mia', aadObjectId: 'O1' }, conversation: { id: 'a:1', conversationType: 'personal', tenantId: TENANT }, recipient: { id: '28:x' } }
    const read = w.channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify(event)) })
    expect(read).toMatchObject({ kind: 'event', event: { kind: 'message', key: 'a:1/1', language: 'de', person: { id: `${TENANT}/o1`, name: 'Mia' }, place: { isPrivate: true } } })
  })

  test('a change and a deletion say when the message itself was written, as its number has it', () => {
    const event = { id: '1798818700123', timestamp: '2027-01-01T15:55:00.000Z', channelId: 'msteams', serviceUrl: 'https://smba.trafficmanager.net/emea/x/', text: 'y', from: { id: '29:1', name: 'Mia', aadObjectId: 'O1' }, conversation: { id: 'a:1', conversationType: 'personal', tenantId: TENANT } }
    const read = (more: object) => w.channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify({ ...event, ...more })) })
    const times = { writtenAt: '2027-01-01T15:55:00.000Z', saidAt: '2027-01-01T15:51:40.123Z' }
    expect(read({ type: 'messageUpdate', channelData: { eventType: 'editMessage' } })).toMatchObject({ event: { kind: 'changed', about: 'a:1/1798818700123', ...times } })
    expect(read({ type: 'messageDelete', channelData: { eventType: 'softDeleteMessage' } })).toMatchObject({ event: { kind: 'deleted', ...times } })
    // another kind of number says nothing
    expect(read({ id: 'f:1798818700123', type: 'messageDelete', channelData: { eventType: 'softDeleteMessage' } })).not.toHaveProperty('event.saidAt')
  })

  test('the answer is long: it comes in several cards that say which of how many they are', async () => {
    await w.link('mia', 'ada')
    const text = Array.from({ length: 90 }, (_, i) => `## Part ${i}\n\n${`Word${i} `.repeat(120)}`).join('\n\n')
    w.talks.answer = done(text)
    await say('Everything, please')
    for (let i = 0; i < 6; i++) await later()
    const cards = w.said(MIA).slice(2)
    expect(cards.length).toBeGreaterThan(2)
    expect(cards.map((one) => one.split(' | ')[0])).toEqual(cards.map((_, i) => `Help desk (${i + 1}/${cards.length})`))
    expect(cards.flatMap((one) => [...one.matchAll(/\| Part (\d+) \|/g)].map(([, number]) => Number(number)))).toEqual(Array.from({ length: 90 }, (_, i) => i))
  })

  test('a card that Teams does not take is said in words', async () => {
    await w.link('mia', 'ada')
    w.instead = (_, { method, body }) => (method === 'POST' && String(body).includes('card.adaptive') ? Response.json({ error: { code: 'BadSyntax', message: 'Bot card is not valid' } }, { status: 400 }) : null)
    w.talks.answer = done('It was **paid**.')
    await say('Was it paid?')
    await later()
    expect(w.said(MIA).at(-1)).toBe('It was paid.')
  })
})

describe('what Microsoft refuses', () => {
  beforeEach(() => w.link('mia', 'ada'))

  test('412, 429, 502 and a line that breaks: the answer gets there once', async () => {
    await w.teams.do('teams', 'crowded', { times: 3 })
    await say('Was it paid?')
    for (let i = 0; i < 6; i++) await later(5 * SECOND)
    for (const fault of ['limit_429', 'error_500'] as const) {
      w.teams.fault({ service: 'teams', method: 'POST', fault, times: 3 })
      await say('And now?')
      for (let i = 0; i < 8; i++) await later(30 * SECOND)
    }
    expect(w.said(MIA).slice(2)).toEqual(Array(3).fill('Help desk | It was paid.'))
  })

  test('the limits of Teams hold: 40 questions at once are answered, each once', async () => {
    w.teams.limits(true)
    for (let i = 0; i < 40; i++) await w.teams.do('teams', 'say', { person: 'mia', text: `Question ${i}` })
    for (let i = 0; i < 60 && w.said(MIA).length < 42; i++) await later(3 * SECOND)
    expect(w.said(MIA).slice(2)).toEqual(Array(40).fill('Help desk | It was paid.'))
  }, 60_000)

  test('the token of the bot ran out or was taken back: another one is asked for', async () => {
    w.teams.fault({ service: 'teams', method: 'POST', fault: 'token_ended', times: 1 })
    await say('Was it paid?')
    await later()
    expect(w.said(MIA).slice(2)).toEqual(['Help desk | It was paid.'])
    w.clock.forward(2 * 60 * MINUTE)
    await say('Was it paid?')
    await later()
    expect(w.said(MIA)).toHaveLength(4)
  })

  test('the page names the tenant when the settings do, and not its number', async () => {
    const [bot, inArea] = [() => w.desk.lookAtBot('finance', 'teams'), () => w.t.store.inArea('finance', listChannels)]
    await w.t.store.inArea('finance', (tx) => noteChannelState(tx, 'teams', { state: 'works', bot: 'Before', place: 'acme.onmicrosoft.com' }, w.clock.now()))
    // a message that goes out says nothing about the bot
    await w.t.store.inArea('finance', (tx) => noteChannelState(tx, 'teams', { state: 'works' }, w.clock.now()))
    expect(await inArea()).toMatchObject([{ bot: 'Before', place: 'acme.onmicrosoft.com' }])
    await bot()
    expect(await inArea()).toMatchObject([{ state: 'works', bot: 'Finance agents', place: null }])
    const named = w.channel.about.bind({ bot: { name: 'Finance agents', tenant: 'acme.onmicrosoft.com' }, service: { signIn: () => Promise.resolve() } })
    expect(await named()).toEqual({ bot: 'Finance agents', place: 'acme.onmicrosoft.com' })
  })

  test('the secret is wrong: the channel says so, and what waited goes out with the right one', async () => {
    w.another({ secret: () => Promise.resolve('another') })
    await say('Was it paid?')
    await later()
    expect((await w.t.store.inArea('finance', listChannels))[0]).toMatchObject({ state: 'login' })
    w.another({})
    for (let i = 0; i < 6; i++) await later(5 * MINUTE)
    expect(w.said(MIA).slice(2)).toEqual(['Help desk | It was paid.'])
  })

  test('the person blocks the bot while an answer is on its way: nothing is tried for ever', async () => {
    await w.teams.do('teams', 'block', { person: 'mia' })
    await say('Was it paid?')
    for (let i = 0; i < 4; i++) await later(MINUTE)
    expect(await w.sql`select 1 from channel_messages where content is not null`).toHaveLength(0)
    const tries = w.asked.length
    await later(10 * MINUTE)
    expect(w.asked.slice(tries).filter((one) => one.includes('/activities'))).toEqual([])
  })
})

describe('a group and a channel', () => {
  test('the bot answers in the group when everybody there may read it, and by itself otherwise', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = ({ text }) => ({ kind: 'done', answer: saying('It was paid.', { seenBy: text.includes('rule') ? 'everyone' : 'asker' }) })
    await say('What does the rule say?', { in: 'Refunds' })
    await later()
    expect(w.said('Refunds')).toEqual(['Help desk | It was paid.'])
    expect(w.talks.said.at(-1)!.text).toBe('What does the rule say?')
    await say('Was it paid?', { in: 'Refunds' })
    await later()
    expect(w.said('Refunds').at(-1)).toContain('the answer is for you alone')
    expect(w.said(MIA).at(-1)).toBe('Help desk | It was paid.')
  })

  test('nobody mentioned the bot, or a message is for one person: nothing happens', async () => {
    await w.link('mia', 'ada')
    await w.teams.do('teams', 'bot', { all_messages: true })
    await say('Between us', { in: 'Refunds', private: true })
    await later()
    expect(w.talks.said).toHaveLength(0)
    expect(w.said('Refunds')).toEqual([])
  })

  test('somebody who is not known asks in a group: the group reads one sentence, and the link comes in their own chat', async () => {
    await w.do('install', { person: 'mia' })
    await say('Was it paid?', { in: 'Refunds' })
    expect(w.said('Refunds')).toEqual([expect.stringContaining('Mia Member, I have written to you alone')])
    expect(actionsOf(MIA)).toMatchObject([{ title: 'Sign in' }])
    // the bot is not in the chat of Eddie: he hears how to get there
    await w.do('say', { person: 'eddie', text: 'And I?', in: 'Refunds' })
    expect(w.said('Refunds').at(-1)).toContain('Eddie Editor, write to me in a chat with me alone first')
    expect(actionsOf('Refunds')).toMatchObject([{ type: 'Action.OpenUrl', url: `https://teams.microsoft.com/l/chat/0/0?users=28:${DEV_ENTRA.bot.clientId}` }])
  })

  test('in a channel agents answer when the area has switched it on, in the thread of the question', async () => {
    await w.link('mia', 'ada')
    w.talks.answer = done('It was paid.', { seenBy: 'everyone' })
    await say('Was it paid?', { in: 'Finance/General' })
    await later()
    expect(w.said('Finance/General')).toEqual(['I answer in chats only, not in channels.'])
    w.another({}, { inChannels: true })
    const { id } = await say('Was it paid?', { in: 'Finance/General' })
    await later()
    expect(w.last('Finance/General')).toMatchObject({ root: id })
    expect(w.said('Finance/General').at(-1)).toBe('Help desk | It was paid.')
  })

  test('300 people are there: only the one who asked is served, and nobody is read out', async () => {
    await w.teams.do('teams', 'members', { in: 'Finance/General', people: 300 })
    w.another({}, { inChannels: true })
    await say('Was it paid?', { in: 'Finance/General' })
    await later()
    expect(w.said('Finance/General')).toHaveLength(1)
    expect(w.asked.filter((one) => one.includes('members'))).toEqual([])
    expect(await count('channel_people')).toBe(1)
  })

  describe('the bot is put into the chats of a person', () => {
    test('it says once who answers here and what to do first, and asks nobody to sign in before they write', async () => {
      await w.do('install', { person: 'mia' })
      expect(w.said(MIA)).toEqual([expect.stringMatching(/^Hello\. Here you can ask the agents of the area .+with your rights.+Write your question to me here\. Before the first answer I have to know who you are/s)])
      expect(await count('channel_people')).toBe(0)
      // taken out and put in once more: they have read it
      await w.do('install', { person: 'mia', remove: true })
      await w.do('install', { person: 'mia' })
      expect(w.said(MIA)).toHaveLength(1)
      await say('Was it paid?')
      expect(actionsOf(MIA)).toMatchObject([{ title: 'Sign in' }])
    })
    test('whoever is known already reads which agents they can ask', async () => {
      await w.link('mia', 'ada')
      const before = w.said(MIA).length
      await w.do('install', { person: 'mia', remove: true })
      await w.do('install', { person: 'mia' })
      expect(w.said(MIA).slice(before)).toEqual([expect.stringMatching(/^Hello\. Here you can ask the agents of the area [^:]+: Help desk\. Write your question/)])
    })
    test('Teams has put it there by itself, or its app got a new version: it says nothing', async () => {
      await w.do('install', { person: 'mia', by_itself: true })
      expect(w.said(MIA)).toEqual([])
      expect(w.heard.every((status) => status === 200)).toBe(true)
    })
  })

  test('the bot is put into a group and taken out again', async () => {
    await w.do('install', { person: 'mia', in: 'Refunds', remove: true })
    await w.do('install', { person: 'mia', in: 'Refunds' })
    expect(w.heard.every((status) => status === 200)).toBe(true)
    expect(w.said('Refunds')).toEqual([])
  })
})

describe('known without a link, by the sign-in of the company', () => {
  const known = (person: string, as: string) => w.sql`update people set directory_id = ${directoryOf(person)} where id = ${as}`

  test('Teams shows the word of Microsoft Entra, the question is answered, and nobody presses anything', async () => {
    w.another({ knowsPeople: true })
    await known('mia', 'ada')
    await say('Was it paid?')
    await later()
    await later()
    expect(w.in(MIA).find(({ attachments }) => attachments?.[0]?.contentType === 'application/vnd.microsoft.card.oauth')!.client).toStartWith('hides the card')
    expect(w.said(MIA).at(-1)).toBe('Help desk | It was paid.')
    expect(w.talks.said).toMatchObject([{ person: { id: 'ada' } }])
  })

  test('nobody has this number here, or the company does not allow it: the button leads to the link', async () => {
    w.another({ knowsPeople: true })
    await say('Was it paid?')
    await later()
    const card = w.last(MIA)
    expect(card.client).toStartWith('shows the button')
    expect(card.attachments![0]!.content.buttons).toMatchObject([{ type: 'signin', title: 'Sign in', value: expect.stringContaining('/channel-link?') }])
    expect(w.heard).toContain(412)
    expect(w.talks.said).toHaveLength(0)
  })

  test('without the switch it is a link for everybody, and a token that somebody sends all the same is not read', async () => {
    await known('mia', 'ada')
    await say('Was it paid?')
    await later()
    expect(actionsOf(MIA)).toMatchObject([{ title: 'Sign in' }])
    expect(w.heard).not.toContain(412)
    expect(w.talks.said).toHaveLength(0)
  })

  test('a word of Microsoft Entra is good for the one who sends it alone, and only while the switch is on', async () => {
    w.another({ knowsPeople: true })
    const { channel } = w
    const read = channel.read.bind(channel)
    const sent: any[] = []
    channel.read = (raw) => {
      sent.push(JSON.parse(new TextDecoder().decode(raw.body)))
      return read(raw)
    }
    await say('Was it paid?')
    await later()
    const shown = sent.find(({ name }) => name === 'signin/tokenExchange')
    const personOf = (of: TeamsChannel, from: object) => (of.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify({ ...shown, from: { ...shown.from, ...from } })) }) as SignsIn).directoryId()
    channel.read = read
    expect(await personOf(channel, {})).toBe(directoryOf('mia'))
    expect(await personOf(channel, { aadObjectId: directoryOf('victor').split('/')[1] })).toBeNull()
    w.another({})
    expect(await personOf(w.channel, {})).toBeNull()
  })
})

describe('what is no question', () => {
  const read = (more: object) => w.channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify({ type: 'message', id: '1', channelId: 'msteams', serviceUrl: 'https://smba.trafficmanager.net/emea/x/', text: 'Hello', from: { id: '29:1', name: 'Mia', aadObjectId: 'o1' }, conversation: { id: 'a:1', conversationType: 'personal', tenantId: TENANT }, ...more })) }) as { kind: string; event?: { files: unknown[] } }

  test('the word of another bot, so that two of them do not talk for ever', () => {
    expect(read({}).kind).toBe('event')
    for (const from of [{ id: '28:other', name: 'Bot', aadObjectId: 'o2' }, { id: '29:2', name: 'Bot', aadObjectId: 'o2', role: 'bot' }, { id: '29:3', name: 'Nobody' }]) expect(read({ from })).toEqual({ kind: 'nothing' })
  })

  test('a picture that lies elsewhere is not looked at, because the token of the bot would go there', () => {
    const picture = (contentUrl: string) => read({ attachments: [{ contentType: 'image/png', contentUrl }] }).event!.files.length
    expect(picture('https://smba.trafficmanager.net/emea/x/v3/attachments/1/views/original')).toBe(1)
    for (const address of ['https://evil.test/1.png', 'https://smba.trafficmanager.net.evil.test/emea/x/1', 'https://smba.trafficmanager.net/emea/xyz/1', '']) expect([address, picture(address)]).toEqual([address, 0])
  })
})

describe('files', () => {
  const pem = certificate()
  const file = (name: string, text: string) => ({ name, base64: Buffer.from(text).toString('base64') })
  beforeEach(async () => {
    const both = await pem
    await w.teams.do('microsoft', 'certificate', { app: 'bot', pem: both.slice(both.indexOf('-----BEGIN CERTIFICATE-----')) })
    w.another({ certificate: () => Promise.resolve(both) })
    await w.link('mia', 'ada')
  })
  const contents = async () => Promise.all(w.talks.said.at(-1)!.files.map(async ({ name, bytes }) => [name, new TextDecoder().decode(await bytes())]))

  test('a file and a picture that somebody sends', async () => {
    await say('What is in them?', { files: [file('invoice.txt', 'inv-1001'), { ...file('photo.png', 'a picture'), type: 'image/png' }] })
    await later()
    expect(await contents()).toEqual([['invoice.txt', 'inv-1001'], ['picture-2', 'a picture']])
  })

  test('the bot has a secret and no certificate: the address opens by itself until March 2027, and then the person hears that it does not', async () => {
    w.another({})
    await w.teams.do('teams', 'bot', { file_tokens: 'not_yet' })
    await say('What is in it?', { files: [file('invoice.txt', 'inv-1001')] })
    await later()
    expect(await contents()).toEqual([['invoice.txt', 'inv-1001']])
    await w.teams.do('teams', 'bot', { file_tokens: 'required' })
    await say('What is in it?', { files: [file('invoice.txt', 'inv-1001')] })
    await later()
    expect(w.said(MIA).at(-1)).toStartWith('I could not open what you have sent.')
    expect(w.talks.said).toHaveLength(1)
  })

  test('one that is too large is not read to its end', async () => {
    await say('What is in it?', { files: [file('large.txt', 'x'.repeat(5000))] })
    await later()
    const [large] = w.talks.said.at(-1)?.files ?? []
    if (large) expect((await large.bytes()).length).toBeLessThanOrEqual(1001)
  })

  test('in a group Teams gives the bot no file: the person hears it, and a message that somebody quotes is no file', async () => {
    const inGroup = (html: string) => ({ type: 'message', id: String(html.length), channelId: 'msteams', serviceUrl: 'https://smba.trafficmanager.net/emea/x/', text: 'What is in it?', from: { id: '29:1', name: 'Mia', aadObjectId: 'o1' }, conversation: { id: '19:x@thread.v2', conversationType: 'groupChat', tenantId: TENANT }, attachments: [{ contentType: 'text/html', content: html }] })
    const filesOf = (html: string) => (w.channel.read({ headers: new Headers(), body: new TextEncoder().encode(JSON.stringify(inGroup(html))) }) as { event: { files: Array<{ ref: string }> } }).event.files
    expect(filesOf('<p>What is in it?</p><attachment id="1735380000000"></attachment>')).toEqual([])
    const [file] = filesOf('<p>What is in it?</p><attachment id="153fa47d-18c9-4179-be08-9879815a9f90"></attachment>')
    expect(await w.channel.file(file!.ref).catch((error: { code: string }) => error.code)).toBe('refused')
  })

  test('a file of an answer: Teams asks the person, and then it is theirs', async () => {
    w.talks.files.set('f1', { owner: 'ada', file: { ref: 'f1', name: 'list.csv', type: 'text/csv', size: 7, link: 'https://agents.acme.test/f1' }, bytes: new TextEncoder().encode('a,b,c,d') })
    w.talks.answer = done('Here is the list.', { files: [w.talks.files.get('f1')!.file] })
    await say('Which are open?')
    await later()
    await later()
    expect(w.said(MIA).slice(-2)).toEqual(['Help desk | Here is the list.', '[list.csv]'])
    await w.do('file', { person: 'mia', id: w.last(MIA).id, accept: true })
    await later()
    expect(w.teams.state('teams').files).toMatchObject([{ name: 'list.csv', size: 7 }])
    expect(w.last(MIA).attachments).toMatchObject([{ contentType: 'application/vnd.microsoft.teams.card.file.info', name: 'list.csv' }])
  })

  test('the person does not want it: nothing goes anywhere', async () => {
    w.talks.files.set('f1', { owner: 'ada', file: { ref: 'f1', name: 'list.csv', type: 'text/csv', size: 7, link: 'https://agents.acme.test/f1' }, bytes: new TextEncoder().encode('a,b,c,d') })
    w.talks.answer = done('Here is the list.', { files: [w.talks.files.get('f1')!.file] })
    await say('Which are open?')
    await later()
    await later()
    await w.do('file', { person: 'mia', id: w.last(MIA).id, accept: false })
    await later()
    expect(w.teams.state('teams').files).toEqual([])
    expect(w.heard.every((status) => status === 200)).toBe(true)
  })

  test('nobody can send the bot to another place for a file, with its token', async () => {
    const ref = (value: object) => w.channel.file(JSON.stringify(value))
    for (const address of ['https://evil.test/x', `${w.teams.url}/evil.test/x`, 'http://127.0.0.1:1/x', 'https://acme.sharepoint.com.evil.test/x', 'file:///etc/passwd', 'https://evil.test#.sharepoint.com/x', 'https://a.sharepoint.com@evil.test/x']) {
      const asked = w.asked.length
      expect(await ref({ file: address }).catch((error: { code: string }) => error.code)).toBe('refused')
      expect(w.asked.slice(asked).filter((one) => one.includes('evil') || one.includes('passwd'))).toEqual([])
    }
  })
})
