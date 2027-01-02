/** A bot in Slack, Teams and Telegram, checked against the made-up ones with a made-up person who does what the check asks for (RDY-3). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { copyOf, type CheckReport, differencesOf, isSettled, reportText, testText } from '@nexgile/agent-connectors/proof'
import { type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import type { ServiceName } from '../../../infra/dev/fake-apps.ts'
import { SlackChannel } from '../../../packages/agent-runtime/src/channels/slack/index.ts'
import { TeamsChannel } from '../../../packages/agent-runtime/src/channels/teams/index.ts'
import { TelegramChannel } from '../../../packages/agent-runtime/src/channels/telegram/index.ts'
import { CHAT_PROGRAMS, PARTS } from '../chat/bots.ts'
import { CHAT_COPIES } from '../chat/copies/index.ts'
import { type Alters, chatRun, recordOfBot } from './chat-world.ts'

const IDS = Object.keys(CHAT_PROGRAMS)
const SERVICE: Record<string, ServiceName> = { 'slack-bot': 'slack', 'teams-bot': 'teams', 'telegram-bot': 'telegram' }
const apps: FakeApps = await startFakeApps({ port: 0 })
afterAll(() => apps.stop())
beforeEach(() => {
  apps.reset()
  apps.clearFaults()
  // the first test of each program waits as a chat program asks it to, and the others do not have to
  apps.limits(false)
})
const copyFor = async (id: string) => copyOf(await CHAT_COPIES[id]!())
const statesOf = ({ results }: CheckReport): Record<string, string> => Object.fromEntries(results.map(({ name, state, why }) => [name, why === null ? state : `${state}: ${why}`]))
const allWork = (id: string): Record<string, string> => Object.fromEntries(['account', ...CHAT_PROGRAMS[id]!.parts].map((name) => [name, 'works']))

describe.each(IDS)('%s', (id) => {
  const ways = id === 'teams-bot' ? [true] : [false, true]
  test.each(ways)('everything works, and nothing of it stays (events come to an address: %p)', async (isAtAddress) => {
    apps.limits(true)
    const { report, journal, who } = await chatRun(apps, id, { isAtAddress, copy: await copyFor(id) })
    expect([statesOf(report), differencesOf(report)]).toEqual([allWork(id), []])
    expect([report.left, journal, who.stands()]).toEqual([[], [], []])
    expect(report.takenAway).toBe(report.made)
  })

  test('the record of the copy is the one of today', async () => {
    expect(await recordOfBot(id)).toEqual(await CHAT_COPIES[id]!())
  }, 15_000)

  test('whoever does nothing hears it at each step, and nothing stays', async () => {
    const { report, who } = await chatRun(apps, id, { leavesOut: (words) => !words.startsWith('Open the chat') })
    const states = statesOf(report)
    for (const part of ['approval', 'file-in', 'message-changed']) expect(states[part]).toBe('not_tried: not_allowed')
    expect(states['message-in']).toBe('works')
    expect(who.stands()).toEqual([])
  })
  test('without the first word, nothing can be tried', async () => {
    const { report } = await chatRun(apps, id, { leavesOut: () => true })
    expect(new Set(report.results.slice(2).map(({ why, about }) => `${why} ${about}`))).toEqual(new Set(['before message-in']))
  })

  test('stopped before each thing that the person does: the bot leaves nothing, and what the person wrote is named', async () => {
    const asked: string[] = []
    await chatRun(apps, id, { before: (words) => void asked.push(words.split('\n')[0]!) })
    expect(asked.length).toBeGreaterThanOrEqual(4)
    for (const [at] of asked.entries()) {
      apps.reset()
      apps.limits(false)
      const control = new AbortController()
      let count = 0
      const { report, who } = await chatRun(apps, id, { signal: control.signal, before: () => { if (count++ === at) control.abort() }, yes: (words, right) => (words.startsWith('A bot cannot delete') ? false : right) })
      expect(report.isStopped).toBe(true)
      expect(who.stands().filter(({ by }) => by === 'bot')).toEqual([])
      expect(report.left.length).toBeGreaterThanOrEqual(who.stands().length)
      expect(report.results.at(-1)).toMatchObject({ state: 'not_tried', why: 'stopped' })
    }
  }, 60_000)

  test('it is asked to wait, and away for a moment: everything is there once', async () => {
    const service = SERVICE[id]!
    const { report, who } = await chatRun(apps, id, {
      copy: await copyFor(id),
      before: (words) => {
        if (words.includes('approval')) apps.fault({ fault: 'limit_429', times: 1, service, retry_after: 1 })
        if (words.startsWith('Send this file')) apps.fault({ fault: 'error_500', times: 1, service })
      },
    })
    // nobody can ask Teams whether it has a message, so a second one would be a guess
    const isSure = id !== 'teams-bot'
    expect(Object.entries(statesOf(report)).filter(([, state]) => state !== 'works')).toEqual(isSure ? [] : [['file-out', 'not_tried: away']])
    expect(report.left.map(({ at, isForGood }) => ({ at, isForGood }))).toEqual(isSure ? [] : [{ at: null, isForGood: true }])
    expect(who.stands()).toEqual([])
  }, 30_000)

  test('what others write to the bot meanwhile is not taken for an answer', async () => {
    const say = { 'slack-bot': () => apps.do('slack', 'say', { person: 'eddie', text: 'Hello' }), 'teams-bot': () => apps.do('teams', 'say', { person: 'eddie', text: 'Hello' }), 'telegram-bot': () => apps.do('telegram', 'say', { person: 'eddie', text: 'Hello' }) }[id]!
    const { report } = await chatRun(apps, id, { before: async () => void (await say()) })
    expect(statesOf(report)).toEqual(allWork(id))
  }, 15_000)

  test('the report and the tests hold no login, no address and no name of anybody', async () => {
    const field = { 'slack-bot': 'client_msg_id', 'teams-bot': 'localTimezone', 'telegram-bot': 'date' }[id]!
    const { report, who } = await chatRun(apps, id, { copy: await copyFor(id), alters: (_, value) => without(value, field, 'Mia Muster <mia@acme.test>') })
    const texts = [reportText(report, { name: CHAT_PROGRAMS[id]!.name }, { way: 'with the login of a bot' }), testText(report)!]
    expect(texts[1]).toContain(field)
    for (const text of texts) for (const hidden of [...Object.values(who.given).filter((one) => one.length > 3), 'Mia', 'acme', 'http', '@']) expect(text).not.toContain(hidden)
  })
})

/** The field away, and in its place one that has a name as only a person would write it. */
function without(value: unknown, field: string, instead: string): unknown {
  if (Array.isArray(value)) return value.map((one) => without(one, field, instead))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => (name === field ? [instead, one] : [name, without(one, field, instead)])))
}

/** What only a bot that works on tasks in channels does (`works` of a `SlackBot`, for Cowork). The check tries the bot of a Runtime, which never does it. */
const OF_TASKS: Readonly<Record<string, readonly string[]>> = {
  'slack-bot': ['after', 'chosen', 'closedRoomsOf', 'completeChosen', 'completeWork', 'linkTo', 'lookAtRoom', 'messageNow', 'newestIn', 'peopleIn', 'personIn', 'readsRoom', 'roomOf', 'rooms', 'standing', 'tryLine', 'whose'],
}

/** Everything that a channel can do is tried by the check of its program. */
test.each([['slack-bot', SlackChannel], ['teams-bot', TeamsChannel], ['telegram-bot', TelegramChannel]] as const)('%s: each function of the channel is used', async (id, Channel) => {
  const used = new Set<string>()
  const own = Object.getOwnPropertyNames(Channel.prototype).filter((name) => name !== 'constructor' && typeof Object.getOwnPropertyDescriptor(Channel.prototype, name)!.value === 'function')
  const was = new Map(own.map((name) => [name, Object.getOwnPropertyDescriptor(Channel.prototype, name)!]))
  for (const [name, { value }] of was) Object.defineProperty(Channel.prototype, name, { configurable: true, writable: true, value(this: unknown, ...args: unknown[]) { used.add(name); return (value as (...given: unknown[]) => unknown).apply(this, args) } })
  try {
    for (const isAtAddress of id === 'teams-bot' ? [true] : [false, true]) {
      apps.reset()
      apps.limits(false)
      await chatRun(apps, id, { isAtAddress })
    }
  } finally {
    for (const [name, descriptor] of was) Object.defineProperty(Channel.prototype, name, descriptor)
  }
  // a channel ends itself when a Runtime no longer wants it. The check takes the address away also after a crash, so it does that itself
  expect(own.filter((name) => !used.has(name) && name !== 'leave').sort()).toEqual([...(OF_TASKS[id] ?? [])])
}, 15_000)
test('no part is without a chat program', () => {
  expect(PARTS.filter((part) => !Object.values(CHAT_PROGRAMS).some(({ parts }) => parts.includes(part)))).toEqual([])
})

// ── a chat program that is not as our copy ─────────────────────────────────

const inEach = (change: (one: Record<string, any>) => void): Alters => (_, value) => {
  const next = structuredClone(value) as Record<string, any>
  change(next)
  return next
}
interface Change { id: string; what: string; alters?: Alters; begins?(): Promise<unknown>; yes?(words: string, right: boolean): boolean; leavesOut?(words: string): boolean; finds: { name: string; what: string; at?: string } }
const CHANGES: Change[] = [
  { id: 'telegram-bot', what: 'a field of a message has another name', alters: inEach((said) => { if (said.message) ({ date: said.message.sent, ...said.message } = said.message) }), finds: { name: 'message-in', what: 'missing', at: 'message.date' } },
  { id: 'telegram-bot', what: 'a text has another letter in it', alters: inEach((said) => { if (said.message?.text) said.message.text = said.message.text.replace('Nexgile', 'Nexgile ') }), finds: { name: 'message-in', what: 'not_told' } },
  { id: 'telegram-bot', what: 'the number of a press comes as a number', alters: inEach((said) => { if (said.callback_query) said.callback_query.chat_instance = 7 }), finds: { name: 'approval', what: 'kind', at: 'callback_query.chat_instance' } },
  { id: 'telegram-bot', what: 'the answer does not look as it should', yes: (words, right) => (words.startsWith('Look at the answer') ? false : right), finds: { name: 'answer-grows', what: 'result', at: 'text' } },
  { id: 'telegram-bot', what: 'the size of a file is not right', alters: inEach((said) => { if (said.message?.document) said.message.document.file_size = 3 }), finds: { name: 'file-in', what: 'result', at: 'files.size' } },
  { id: 'slack-bot', what: 'nobody tells the bot of a mention', begins: () => apps.do('slack', 'app', { events: ['message.im', 'app_home_opened'] }), finds: { name: 'in-channel', what: 'not_told' } },
  { id: 'slack-bot', what: 'a field of a message is not there', alters: (line, value) => (line === 'event message' ? without(value, 'channel_type', 'kind') : value), finds: { name: 'message-in', what: 'missing', at: 'event.channel_type' } },
  { id: 'slack-bot', what: 'a field of a press comes without a value', alters: (line, value) => (line === 'press block_actions' ? { ...(value as object), api_app_id: null } : value), finds: { name: 'approval', what: 'empty', at: 'api_app_id' } },
  { id: 'teams-bot', what: 'the time of a message comes as a number', alters: inEach((said) => { if (said.type === 'message') said.localTimestamp = 1 }), finds: { name: 'message-in', what: 'kind', at: 'localTimestamp' } },
  { id: 'teams-bot', what: 'the place for a file has no number', alters: inEach((said) => { if (said.name === 'fileConsent/invoke') delete said.value.uploadInfo.uniqueId }), finds: { name: 'file-out', what: 'missing', at: 'value.uploadInfo.uniqueId' } },
]
test.each(CHANGES.map((change) => [`${change.id}: ${change.what}`, change] as const))('%s: it is found, and the test for it is red', async (_, { id, alters, begins, yes, leavesOut, finds }) => {
  const copy = await copyFor(id)
  const { report, who } = await chatRun(apps, id, { copy, ...(alters && { alters }), ...(begins && { begins }), ...(yes && { yes }), ...(leavesOut && { leavesOut }), latestMs: 50 })
  const found = differencesOf(report)
  expect(found.map(({ name, difference: { what, at } }) => ({ name, what, ...(finds.at !== undefined && { at }) }))).toContainEqual(finds as never)
  for (const { name, difference } of found) expect(isSettled({ app: { id, actions: {} }, copy }, name, difference)).toBe(false)
  expect(testText(report)).toContain(JSON.stringify(finds.what))
  expect(who.stands().filter(({ by }) => by === 'bot')).toEqual([])
}, 15_000)
