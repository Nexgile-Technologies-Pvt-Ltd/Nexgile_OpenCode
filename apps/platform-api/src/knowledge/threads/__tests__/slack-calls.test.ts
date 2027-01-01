/** SRC-13 (#916): what we ask Slack for, and who may read a thread, against the made-up Slack (`test/fakes/fake-slack.ts`). */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createFakeSlack, type FakeSlack, type FakeSlackApp, type FakeSlackChannel, type FakeSlackPerson } from '../../../../test/fakes/fake-slack.ts'
import { GROUP_PEOPLE_MAX } from '../../connectors/reader-rules.ts'
import { COMPANY, NOTHING_KNOWN, type ReadersKnown } from '../../connectors/readers.ts'
import { asThread, channelMembers, forgetNames, isChannel, isClosed, isGone, namesOf, peopleIn, readThreadKey, slackAsk, slackChannel, SlackNo, slackPeople, slackUser, slackUsers, threadIdOf, threadKey, threadMessages, type SlackAsk } from '../slack/calls.ts'
import { SlackReaders } from '../slack/readers.ts'
import { writeThread } from '../render.ts'

let slack: FakeSlack
let app: FakeSlackApp
let mia: FakeSlackPerson
let adam: FakeSlackPerson
let calls: string[]
const signal = new AbortController().signal
const NOW = Date.parse('2026-12-03T14:05:00Z')

const ask: SlackAsk = slackAsk(async (path, init) => {
  const url = new URL(`https://slack.com/api${path}`)
  calls.push(url.pathname.slice(5))
  const res = await slack.handle({ method: init.method ?? 'GET', host: 'slack.com', url, headers: { authorization: `Bearer ${app.token}`, ...(init.headers as Record<string, string>) }, body: new TextEncoder().encode((init.body as string | undefined) ?? '') })
  return { status: res.status, headers: new Headers(), json: () => (typeof res.body === 'string' ? JSON.parse(res.body) : res.body) } as never
}, signal)
const word = async (run: Promise<unknown>) => run.then(() => 'none', (err: unknown) => (err instanceof SlackNo ? err.word : String(err)))
const T = () => slack.workspaceId

beforeEach(() => {
  calls = []
  forgetNames()
  slack = createFakeSlack({ now: () => NOW })
  app = slack.app('Specs')
  mia = slack.person('Mia Miller', 'mia@fabrikam.test')
  adam = slack.person('Adam Berg', 'adam@fabrikam.test')
})

test('the id of a thread, and what is none', () => {
  expect(threadIdOf('C0AB', '1482960137.003543')).toEqual({ channel: 'C0AB', ts: '1482960137.003543' })
  expect(readThreadKey(threadKey({ channel: 'G0AB', ts: '1482960137.003543' }))).toEqual({ channel: 'G0AB', ts: '1482960137.003543' })
  for (const [channel, ts] of [['D0AB', '1482960137.003543'], ['C0AB', '1482960137'], ['C0AB&ts=1', '1482960137.003543'], [undefined, '1'], ['C0AB', null]]) expect(threadIdOf(channel, ts)).toBeNull()
  for (const key of ['', 'C0AB', 'C0AB/1482960137.003543/x', '/1482960137.003543']) expect(readThreadKey(key)).toBeNull()
  expect([isChannel('C012AB3CD'), isChannel('G012'), isChannel('D012AB3CD'), isChannel('c012')]).toEqual([true, true, false, false])
})

describe('a thread', () => {
  const thread = (channel: FakeSlackChannel, n: number) => {
    const ts = channel.post(mia, 'First')
    for (let i = 1; i < n; i++) channel.post(i % 2 ? adam : mia, `Answer ${i}`, { thread: ts })
    return { channel: channel.id, ts }
  }
  const open = () => slack.channel('payments', { members: [mia, adam, app] })

  test('is read whole, page after page, in its order, with its first message once', async () => {
    const { messages, cut } = await threadMessages(ask, thread(open(), 450), 1000)
    expect([messages.length, cut, messages[0]!.text, messages[449]!.text]).toEqual([450, false, 'First', 'Answer 449'])
    expect(new Set(messages.map((m) => m.ts)).size).toBe(450)
    expect(calls).toHaveLength(3)
  })
  test('of more messages than are copied the first are read, and it says so', async () => {
    const { messages, cut } = await threadMessages(ask, thread(open(), 25), 20)
    expect([messages.length, cut, messages.at(-1)!.text]).toEqual([20, true, 'Answer 19'])
    expect((await threadMessages(ask, thread(open(), 20), 20)).cut).toBe(false)
  })
  test('without its first message it is its answers; without any it is gone', async () => {
    const channel = open()
    const id = thread(channel, 2)
    channel.delete(id.ts)
    expect((await threadMessages(ask, id, 10)).messages.map((m) => m.text)).toEqual(['Answer 1'])
    const lonely = thread(channel, 1)
    channel.delete(lonely.ts)
    const gone = await threadMessages(ask, lonely, 10).catch((err: unknown) => err)
    expect([isGone(gone), isClosed(gone), (gone as SlackNo).word]).toEqual([true, false, 'thread_not_found'])
  })
  test('of a channel that the app is not in, Slack says no', async () => {
    const [outside, secret] = [slack.channel('open', { members: [mia] }), slack.channel('board', { private: true, members: [mia] })]
    expect(await word(threadMessages(ask, thread(outside, 1), 10))).toBe('not_in_channel')
    const closed = await threadMessages(ask, thread(secret, 1), 10).catch((err: unknown) => err)
    expect([(closed as SlackNo).word, isClosed(closed), isGone(closed)]).toEqual(['channel_not_found', true, false])
  })
  test('becomes entries with who wrote what: people, a program, somebody who was mentioned, files', async () => {
    const channel = open()
    const bot = slack.app('Deploy bot')
    const ts = channel.post(mia, `Ask <@${adam.id}>, *please*`, { files: ['rates.xlsx'] })
    channel.post(bot, 'Deployed.', { thread: ts })
    channel.post(bot, '', { thread: ts, more: { attachments: [{ fallback: 'plain', text: 'Build 7 failed' }, { fallback: 'Only this' }] } })
    const read = await threadMessages(ask, { channel: channel.id, ts }, 10)
    expect(peopleIn(read.messages)).toEqual([mia.id, adam.id, bot.botUser])
    const people = await namesOf(ask, { connectionId: 'c', workspaceId: T(), now: NOW }, peopleIn(read.messages))
    const { markdown } = writeThread(asThread({ url: null, channel: 'payments' }, read, people))!
    expect(markdown.split('\n\n').slice(2)).toEqual(['**MM** (3 December 2026, 14:05): Ask @AB, **please**', '_Attached, not copied: rates.xlsx_', '**Deploy bot** (3 December 2026, 14:05): Deployed.', '**Deploy bot** (3 December 2026, 14:05): Build 7 failed', 'Only this\n'])
  })
  test('an answer of our bot with a number of a source is not copied; whatever else it or anybody says is', () => {
    const open = { type: 'actions', elements: [{ type: 'button', url: 'https://app.test/o/acme/map/ask?question=01a2cff0-0e42-7729-948c-402626926955' }] }
    const message = (n: number, more: object) => ({ type: 'message', ts: `148296013${n}.003543`, text: `said ${n}`, ...more })
    const messages = [message(1, { user: 'U1' }), message(2, { user: 'U2', bot_id: 'B1', text: 'EUR 41,870.20', blocks: [open] }), message(3, { user: 'U2', bot_id: 'B1' }), message(4, { user: 'U1', text: `see ${open.elements[0]!.url}` })]
    const { markdown } = writeThread(asThread({ url: null, channel: 'sales' }, { messages, cut: false }, new Map()))!
    expect([markdown.includes('41,870'), markdown.includes('said 1'), markdown.includes('said 3'), markdown.includes('see ')]).toEqual([false, true, true, true])
    expect(writeThread(asThread({ url: null, channel: 'sales' }, { messages: [messages[1]!], cut: false }, new Map()))).toBeNull()
  })

  test('a program that posts under a name of its own, and somebody whom Slack does not know any more', () => {
    const m = (more: object) => ({ type: 'message', ts: '1482960137.003543', text: 'x', ...more })
    const by = (more: object) => asThread({ url: null, channel: null }, { messages: [m(more)], cut: false }, new Map()).messages[0]!.by
    expect(by({ bot_id: 'B1', username: 'Alerts' })).toEqual({ key: 'B1', name: 'Alerts', isProgram: true })
    expect(by({ username: 'Old hook' })).toEqual({ key: 'program:Old hook', name: 'Old hook', isProgram: true })
    expect(by({ user: 'U0GONE' })).toEqual({ key: 'U0GONE', name: '' })
    expect(by({})).toEqual({ key: 'nobody', name: '' })
  })
})

describe('people', () => {
  test('who they are: a guest, somebody turned off, another company, an address nobody confirmed', async () => {
    const shape = async (p: FakeSlackPerson) => {
      const u = (await slackUser(ask, T(), p.id))!
      return [u.isOurs, u.isFull, u.isActive, u.isProgram, u.address]
    }
    expect(await shape(mia)).toEqual([true, true, true, false, 'mia@fabrikam.test'])
    expect(await shape(slack.person('G', 'g@x.test', { guest: true }))).toEqual([true, false, true, false, 'g@x.test'])
    expect(await shape(slack.person('Off', 'off@x.test', { deactivated: true }))).toEqual([true, true, false, false, 'off@x.test'])
    expect(await shape(slack.person('Else', 'else@y.test', { stranger: true }))).toEqual([false, true, true, false, 'else@y.test'])
    expect(await shape(slack.person('New', 'new@x.test', { confirmed: false }))).toEqual([true, true, true, false, null])
    expect(await shape(slack.person('None', null))).toEqual([true, true, true, false, null])
    expect(await slackUser(ask, T(), 'U0NOBODY')).toBeNull()
    expect((await slackUser(ask, T(), app.botUser))!.isProgram).toBe(true)
  })
  test('a few are asked for one by one, many come from the list, and another company still by name', async () => {
    const many = Array.from({ length: 40 }, (_, i) => slack.person(`P ${i}`, `p${i}@fabrikam.test`))
    expect((await slackPeople(ask, T(), [mia.id, adam.id, mia.id])).size).toBe(2)
    expect(calls).toEqual(['users.info', 'users.info'])
    calls = []
    const stranger = slack.person('Else', 'else@y.test', { stranger: true })
    expect((await slackPeople(ask, T(), [...many.map((p) => p.id), stranger.id])).size).toBe(41)
    expect(calls).toEqual(['users.list', 'users.info'])
  })
  test('a workspace of thousands is read page after page', async () => {
    for (let i = 0; i < 2000; i++) slack.person(`P ${i}`, `p${i}@fabrikam.test`)
    expect(new Set((await slackUsers(ask, T())).map((u) => u.id)).size).toBe(2003)
    expect(calls).toHaveLength(3)
  })
  test('names are asked for once an hour, and only who is new', async () => {
    const names = (at: number, ...ids: string[]) => namesOf(ask, { connectionId: 'c', workspaceId: T(), now: at }, ids)
    expect([...(await names(NOW, mia.id)).values()]).toEqual([{ key: mia.id, name: 'Mia Miller', isProgram: false }])
    await names(NOW + 1000, mia.id, adam.id)
    expect(calls).toHaveLength(2)
    mia.name = 'Mia Berg'
    expect((await names(NOW + 3_600_000, mia.id)).get(mia.id)!.name).toBe('Mia Berg')
    // no address is kept
    expect(JSON.stringify([...(await names(NOW, adam.id)).values()])).not.toContain('@')
  })
})

describe('a channel', () => {
  test('is public only when Slack says so', async () => {
    const says = (channel: object) => slackChannel(async () => ({ ok: true, channel }), 'C1')
    expect(await says({ name: 'open', is_private: false })).toEqual({ id: 'C1', name: 'open', isPrivate: false })
    for (const more of [{ is_private: true }, {}, { is_private: 'false' }]) expect((await says({ name: 'x', ...more }))!.isPrivate).toBe(true)
  })
  test('a public one, a private one; messages between people are none', async () => {
    expect(await slackChannel(ask, slack.channel('payments').id)).toMatchObject({ name: 'payments', isPrivate: false })
    expect(await slackChannel(ask, slack.channel('board', { private: true, members: [app] }).id)).toMatchObject({ name: 'board', isPrivate: true })
    app.scopes.push('im:read', 'mpim:read')
    expect(await slackChannel(ask, slack.channel('x', { kind: 'direct', members: [app] }).id)).toBeNull()
    expect(await slackChannel(ask, slack.channel('x', { kind: 'group', members: [app] }).id)).toBeNull()
  })
  test('its members, page after page; more than may be: none', async () => {
    const people = Array.from({ length: 1000 }, (_, i) => slack.person(`P ${i}`, null))
    const channel = slack.channel('all', { members: people })
    expect(await channelMembers(ask, channel.id, 5000)).toHaveLength(1000)
    expect(calls).toHaveLength(2)
    expect(await channelMembers(ask, channel.id, 999)).toBeNull()
  })
})

describe('who may read a thread', () => {
  const readers = (known: ReadersKnown = NOTHING_KNOWN, wide = true) => {
    const of = new SlackReaders({ ask: () => ask, workspaceId: T(), now: () => NOW })
    return async (...channels: FakeSlackChannel[]) => {
      const found = await of.of(channels.map((c) => ({ externalId: `${c.id}/1482960137.003543`, name: 'x.md', folderPath: [] }) as never), known, signal, wide)
      const members = (id: string) => found.groups.get(id)?.members.map((m) => ('address' in m ? (m.address ?? null) : m.externalId))
      return channels.map((c) => {
        const one = found.files.get(`${c.id}/1482960137.003543`)!
        return 'reason' in one ? one.reason : one.layers.map((layer) => layer.map((p) => [p.externalId === COMPANY.externalId ? 'company' : p.externalId.replace(c.id, 'it'), found.groups.get(p.externalId)?.problem ?? members(p.externalId)]))
      })
    }
  }

  test('of a private channel its members; an app, somebody turned off and another company are nobody', async () => {
    const guest = slack.person('Guest', 'guest@x.test', { guest: true })
    const channel = slack.channel('board', { private: true, members: [mia, guest, app, slack.person('Off', 'off@fabrikam.test', { deactivated: true }), slack.person('Else', 'else@y.test', { stranger: true })] })
    expect(await readers()(channel)).toEqual([[[['channel:it', ['mia@fabrikam.test', 'guest@x.test']]]]])
  })

  test('of a public channel also every full member of the workspace, who were never in it', async () => {
    slack.person('Guest', 'guest@x.test', { guest: true })
    slack.person('Off', 'off@fabrikam.test', { deactivated: true })
    const channel = slack.channel('payments', { members: [mia, app] })
    expect(await readers()(channel)).toEqual([[[['channel:it', ['mia@fabrikam.test']], ['company', ['mia@fabrikam.test', 'adam@fabrikam.test']]]]])
    expect(await readers(NOTHING_KNOWN, false)(channel)).toEqual([[[['channel:it', ['mia@fabrikam.test']]]]])
  })

  test('the members of a channel are read once for all of its threads', async () => {
    const channel = slack.channel('board', { private: true, members: [mia, app] })
    const of = readers()
    await of(channel)
    await of(channel)
    expect(calls.filter((c) => c === 'conversations.members')).toHaveLength(1)
  })

  test('a channel that the app is not in, and one that is gone, have none', async () => {
    const secret = slack.channel('secret', { private: true, members: [mia] })
    const gone = slack.channel('gone', { members: [app] })
    gone.remove()
    expect(await readers()(secret, gone)).toEqual(['no_right', 'no_right'])
  })

  test('a channel with more people than are read has a group that is too large, and nobody of it', async () => {
    const channel = slack.channel('all', { private: true, members: [app, ...Array.from({ length: GROUP_PEOPLE_MAX }, (_, i) => slack.person(`P ${i}`, null))] })
    expect(await readers()(channel)).toEqual([[[['channel:it', 'group_too_large']]]])
  })

  test('when Slack fails, nothing is said, so that what was known stays', async () => {
    const channel = slack.channel('board', { private: true, members: [mia, app] })
    const failing = new SlackReaders({ ask: () => async (method, params) => (method === 'conversations.info' ? Promise.reject(new SlackNo('fetch_failed')) : ask(method, params)), workspaceId: T(), now: () => NOW })
    const found = await failing.of([{ externalId: `${channel.id}/1482960137.003543` } as never], NOTHING_KNOWN, signal, true)
    expect([found.files.size, found.groups.size, found.stopped?.code]).toEqual([0, 0, 'unavailable'])
  })
})
