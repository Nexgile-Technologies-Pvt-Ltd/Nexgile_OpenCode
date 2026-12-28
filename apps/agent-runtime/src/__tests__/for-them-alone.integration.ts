/**
 * Somebody asks an agent in a channel, before others, for what only they may see (CHN, #1963), with the whole program: the agent works in nobody's name
 * there, so the system of the people department gives it nothing. It is asked once more for the person alone, and their answer comes to their own chat.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { type FakeApps, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { shownIn } from './cards-there.ts'
import { decide, helpdeskIn, HELPER, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { SLACK, SLACK_SECRETS } from './made-up-channels.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** What the system of the people department says to whom. */
const EARNS = new Map([['token-of-mia', '4711.00'], ['token-of-olivia', '9042.00']])
const asked: Array<string | null> = []
const people = Bun.serve({
  port: 0, hostname: '127.0.0.1',
  fetch(request) {
    const token = request.headers.get('authorization')?.replace('Bearer ', '') ?? null
    asked.push(token)
    return EARNS.has(token ?? '') ? Response.json({ amount: EARNS.get(token!) }) : new Response(null, { status: 401 })
  },
})
const GET_SALARY = `id: get-salary
title: Read what you earn
connection: people
call: { method: GET, path: "/salary" }
input: { type: object, properties: {} }
output:
  type: object
  properties: { amount: { type: string, format: decimal, currency: EUR } }
  required: [amount]
state: approved
source: { kind: service, ref: people, place: "GET /salary" }
owner: role:finance-head
valid: { from: 2026-01-01, until: null }
`
const desk = new HelpdeskWorld()
let apps: FakeApps
let slack: World
let t: TestInstallation
let program: Program
let mia: Talker
let olivia: Talker
/** Has never connected an account of the people department. */
let eddie: Talker

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  slack = apps.openWorld()
  slack.limits(false)
  t = await createInstallation((text) => desk.settings(text).replace('features: [chat]', 'features: [chat, channels, settings]').replace('    connections:\n', `$&      people: { kind: http, settings: { url: "${people.url.origin}", sign_in: { person: { authorize_url: "${people.url.origin}/agree", token_url: "${people.url.origin}/token", client_id: agents } } }, secret: { env: PEOPLE_SECRET } }\n`))
  t.env.PEOPLE_SECRET = 'made up'
  program = await t.start({ fetch: desk.fetch, channels: { madeUp: slack.url }, env: { ...t.env, PEOPLE_SECRET: 'made up' } })
  await helpdeskIn(program, {
    add: { 'ontology/reads/get-salary.yaml': GET_SALARY, 'policies/salary.cedar': 'permit (principal == Agent::"refunds", action == Action::"get-salary", resource);\npermit (principal in Role::"employee", action == Action::"get-salary", resource);\n' },
    change: { 'connections.yaml': ['connections:\n', 'connections:\n  people: { kind: http, title: The people department, access: person }\n'], 'agents/refunds.yaml': ['tools: [read:get-invoice,', 'tools: [read:get-salary, read:get-invoice,'] },
  })
  const { identities, personAccess, store, clock } = program.runtime
  const sponsor = await addPerson(program, 'Sam', { finance: ['builder'] })
  await identities.put('finance', { kind: 'agent', package: HELPER.package, id: HELPER.agent, sponsor: sponsor.id, until: new Date(clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly', people: 'people' } }, { kind: 'person', id: 'test' })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const saved = await call(program, ada, 'PUT', '/api/v1/areas/finance/channels/slack', { settings: SLACK, secrets: SLACK_SECRETS, replaces: null, reason: 'We work in Slack' })
  expect(saved).toMatchObject({ status: 200 })
  const url = `${program.url}/api/v1/channels/slack/finance`
  await slack.do('slack', 'app', { request_url: url, interactivity_url: url, commands_url: url, socket_mode: false })
  ;[mia, olivia, eddie] = await Promise.all(['Mia', 'Olivia', 'Eddie'].map(async (name) => new Talker(() => program, await addPerson(program, name, { finance: ['employee'] })))) as [Talker, Talker, Talker]
  for (const [key, who] of [['mia', mia], ['olivia', olivia], ['eddie', eddie]] as const) {
    await say(key, 'Hello')
    let row: { id: string } | undefined
    await until(`${key} is known`, async () => (row = ((await t.owner`select id from channel_people where person_id is null`) as Array<{ id: string }>)[0]) !== undefined)
    await until(`the bot has answered ${key}`, () => shownIn(slack, 'slack', key).length > 0)
    await store.inArea('finance', (tx) => linkChannelPerson(tx, row!.id, who.who.id, new Date()))
    if (EARNS.has(`token-of-${key}`)) expect(await personAccess.give('finance', 'people', who.who.id, { access: `token-of-${key}`, refresh: null, seconds: null })).toBe(true)
  }
})
afterAll(async () => {
  await t?.drop()
  await apps?.stop()
  await people.stop(true)
  await desk.stop()
})
beforeEach(() => {
  asked.length = desk.heard.length = desk.refunds.length = 0
})

const say = (person: string, text: string, more: object = {}) => slack.do('slack', 'say', { person, text, ...more })
/** Everything that somebody can read in the channel, with what was there before it was changed. */
const inChannel = (): string[] => (slack.state('slack').channels as Array<{ name: string; messages: Array<{ bot: boolean; text: string; blocks: unknown }> }>).find(({ name }) => name === 'finance')!.messages.filter(({ bot }) => bot).map(({ text, blocks }) => `${text} ${JSON.stringify(blocks)}`)
const everSentTo = (place: string): string => JSON.stringify(slack.log.filter((one) => JSON.stringify(one).includes(place)))
const hears = (key: string, words: string) => until(`${key} hears "${words}"`, () => shownIn(slack, 'slack', key).some((one) => one.words.includes(words)), 15_000)
const channelId = (): string => (slack.state('slack').channels as Array<{ id: string; name: string }>).find(({ name }) => name === 'finance')!.id
const earns = ({ asked: all, answers }: { asked: string[]; answers: string[] }): Says => {
  if (!/earn/.test(all.at(-1)!)) return 'Good morning.'
  if (answers.length === 0) return { tool: 'get-salary', input: {} }
  return /"amount":\s*"([\d.]+)"/.test(answers.at(-1)!) ? `You earn ${/"amount":\s*"([\d.]+)"/.exec(answers.at(-1)!)![1]} a month.` : 'I cannot look there.'
}

test('two people ask in the same channel what they earn: each reads their own in their own chat, and the channel reads no number', async () => {
  desk.script = earns
  await Promise.all([say('mia', 'What do I earn?', { channel: 'finance' }), say('olivia', 'And what do I earn?', { channel: 'finance' })])
  await Promise.all([hears('mia', 'You earn 4711.00 a month.'), hears('olivia', 'You earn 9042.00 a month.')])
  await until('the channel reads that', () => inChannel().filter((one) => one.includes('the answer is for you alone')).length === 2)
  expect(asked.toSorted()).toEqual(['token-of-mia', 'token-of-olivia'])
  for (const words of ['4711', '9042', 'I cannot look there']) expect([words, inChannel().join().includes(words), everSentTo(channelId()).includes(words)]).toEqual([words, false, false])
  expect(shownIn(slack, 'slack', 'mia').map(({ words }) => words).join()).not.toContain('9042')
})

test('what was asked for beside it and changes something is done once: then the answer of the channel has to do', async () => {
  const first: Says[] = [{ tool: 'get-salary', input: {} }, { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '30.00' } }]
  desk.script = ({ answers }) => (first[answers.length] ?? 'The refund is booked. I cannot look there for what you earn.')
  await say('mia', 'Pay 30 back for INV-1, and what do I earn?', { channel: 'finance' })
  await until('the channel hears that somebody has to decide', () => inChannel().some((one) => one.includes('A person has to decide something')))
  const { conversations } = (await mia.ask('GET', '/conversations')).body
  const { body } = await mia.ask('GET', `/conversations/${conversations[0].id}/messages`)
  await decide(mia, body.messages.at(-1).parts.find(({ kind }: { kind: string }) => kind === 'approval').id, { answer: 'yes' })
  await until('the channel has the answer', () => inChannel().some((one) => one.includes('The refund is booked.')))
  await Bun.sleep(1_000)
  expect([desk.refunds.length, asked]).toEqual([1, []])
})

test('whoever has not given their access yet hears that in their own chat, with the way to do it', async () => {
  desk.script = earns
  await say('eddie', 'What did I earn in May?', { channel: 'finance' })
  await hears('eddie', 'A person has to decide something')
  expect(shownIn(slack, 'slack', 'eddie').at(-1)!.words).toContain('Open in the Console')
  expect([asked, inChannel().some((one) => one.includes('I am looking at it'))]).toEqual([[], true])
  EARNS.set('token-of-eddie', '3500.00')
  await program.runtime.personAccess.give('finance', 'people', eddie.who.id, { access: 'token-of-eddie', refresh: null, seconds: null })
  // the page on which they agree says it to the runs that wait
  const [{ id }] = (await t.owner`select id from questions where state = 'open'`) as [{ id: string }]
  await program.runtime.questions.answer({ areaId: 'finance', questionId: id, person: eddie.who.id, answer: { connected: true } })
  await hears('eddie', 'You earn 3500.00 a month.')
  // the word that stood there says it now
  await until('the channel reads that', () => !inChannel().some((one) => one.includes('I am looking at it')))
  expect(inChannel().at(-1)).toContain('eddie, the answer is for you alone')
  expect(inChannel().join()).not.toContain('3500')
})
