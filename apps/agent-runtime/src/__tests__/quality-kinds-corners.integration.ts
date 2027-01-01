/**
 * What is not usual about the conversations and the calls that judges look at (EVA-3, #2188): two agents in one conversation, somebody who writes only "?", a call that a rule or a person did not let go, a
 * conversation that is deleted before anybody judged it, a judge that is away, an agent that somebody has stopped, and a message that came by Microsoft Teams.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { DEV_ENTRA, type FakeApps, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { asksFor, decide, filesOfArea, HelpdeskWorld, helpdeskIn, type Says, Talker } from './helpdesk.ts'
import { TEAMS } from './made-up-channels.ts'
import { MovedClock, morningAfter, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

const judge = (ready: string, more: object = {}) => ({ judges: [{ ready, version: 1 }], percent: 0, atLeast: 5, atMost: 50, ...more })
const QUALITY = {
  desk: { package: 'helpdesk', agent: 'refunds', money: '5.00', talks: judge('reached-the-goal'), calls: judge('gave-the-right-values') },
  // it talks with nobody: another agent asks it
  clerk: { package: 'helpdesk', agent: 'clerk', money: '5.00', ...judge('tone', { percent: 100 }), calls: judge('gave-the-right-values') },
}
const CLERK = `id: clerk
title: Clerk
role: You are the clerk who looks up what somebody at the desk needs.
instructions: Look up the invoice.
model: main
mode: read
tools: [read:get-invoice]
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }
output: { type: object, properties: { answer: { type: string, maxLength: 500 } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 5
`
const files = (): Map<string, Uint8Array> => new Map([...filesOfArea(), ['agents/clerk.yaml', new TextEncoder().encode(CLERK)], ['policies/clerk.cedar', new TextEncoder().encode('permit (principal == Agent::"clerk", action == Action::"get-invoice", resource);\n')]])
const TEAM = { 'agents/refunds.yaml': ['knows: [object:invoice]', 'knows: [object:invoice]\nteam: { helpers: [{ agent: clerk }], tools: [read:get-invoice] }'] as [string, string] }

const desk = new HelpdeskWorld()
const judges = new QualityWorld()
let t: TestInstallation
let program: Program
let clock: MovedClock
let people: People
let jonas: TestCaller
let apps: FakeApps
let teams: World
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  teams = apps.openWorld()
  teams.limits(false)
  const { appId, tenant, name, agents } = TEAMS
  clock = new MovedClock()
  t = await createInstallation((text) => desk.settings(text)
    .replace('features: [chat]\n', `features: [chat, channels, quality]\n    forTests: true\n    channels:\n      teams: { appId: ${appId}, tenant: ${tenant}, name: ${name}, agents: [${agents.join(', ')}], secret: { file: ./bot-secret }, madeUp: '${teams.url}' }\n`)
    .replace('    connections:\n      ledgerly:', `    quality: ${JSON.stringify(QUALITY)}\n    connections:\n      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:'))
  await writeFile(join(t.folder, 'bot-secret'), DEV_ENTRA.bot.clientSecret)
  program = await t.start({ clock, fetch: undefined, qualityTimes: { everyMs: 25 } })
  people = await peopleOf(program)
  jonas = await addPerson(program, 'Jonas', { finance: ['employee'] }, { endsAt: new Date(Date.now() + 90 * 86_400_000) })
  await helpdeskIn(program, { files: files(), change: TEAM, signedAt: new Date(Date.now() - 86_400_000) })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([desk.stop(), judges.stop(), apps?.stop()])
})

const get = async (path: string, who = people.olga) => (await call(program, who, 'GET', `/api/v1/areas/finance${path}`)).body
const allOver = () => until('all runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
const waits = async (): Promise<number> => ((await t.owner`select (select count(*) from quality_pieces where state = 'waits')::int + (select count(*) from quality_runs where state = 'waits')::int as n`) as [{ n: number }])[0].n
/** The next morning, once the lots are drawn. */
const nextMorning = async (what: string, isDone: () => Promise<boolean>) => {
  const until0 = morningAfter(clock.now())
  clock.goTo(until0)
  await until(what, async () => (await t.owner`select 1 from quality_lots where chosen_until >= (${until0}::timestamptz at time zone 'Europe/Berlin')::date - 1`).length === 3 && (await isDone()), 30_000)
}
const piecesOf = async (kind: string) => (await get(`/quality/runs?kind=${kind}`)).runs as any[]
judges.says = () => ({ level: 5, reason: 'So it is' })
const read = (invoiceId: string): Says => ({ tool: 'get-invoice', input: { invoiceId } })

// the first one: the made-up Teams signs with the time of this machine, and later the days have gone by
test('what somebody writes in Microsoft Teams is a conversation like every other one', async () => {
  desk.script = ({ asked }) => `You wrote ${asked.length} times.`
  await teams.do('teams', 'bot', { messaging_endpoint: `${program.url}/api/v1/channels/teams/finance` })
  const mia = await addPerson(program, 'Mia', { finance: ['employee'] }, { endsAt: new Date(Date.now() + 90 * 86_400_000) })
  const runs = async () => ((await t.owner`select count(*)::int as n from conversation_turns where answered is not null and channel = 'teams'`) as [{ n: number }])[0].n
  await teams.do('teams', 'say', { person: 'mia', text: 'Hello' })
  await until('she is known', async () => (await t.owner`select 1 from channel_people`).length === 1)
  const [link] = (await t.owner`select id from channel_people`) as [{ id: string }]
  await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, link.id, mia.id, clock.now()))
  for (const [index, text] of ['Where is my parcel?', 'And today?'].entries()) {
    await teams.do('teams', 'say', { person: 'mia', text })
    await until(`answer ${index + 1}`, async () => (await runs()) >= index + 1, 30_000)
  }
  await allOver()
  await nextMorning('it is judged', async () => (await waits()) === 0 && (await t.owner`select 1 from quality_pieces p join conversations k on k.id = p.conversation_id where k.person_id = ${mia.id} and p.state = 'judged'`).length === 1)
  const [newest] = await piecesOf('talk')
  // on a busy machine her first word can come after she is known, and then it belongs to the conversation too
  const [{ turns }] = (await t.owner`select turns from conversations where person_id = ${mia.id}`) as [{ turns: number }]
  expect(turns).toBeGreaterThanOrEqual(2)
  expect(newest).toMatchObject({ kind: 'talk', message: turns, words: 'others_data', score: 5, judges: [{ reason: null }] })
})

test('of two agents in one conversation the one that talks is judged by the whole of it, and each has its own calls', async () => {
  desk.script = ({ told, asked, answers }): Says => {
    if (told.includes('You are the clerk')) return answers.length === 0 ? read('INV-2') : '{"answer":"It is open."}'
    if (!asked.at(-1)!.includes('INV-2')) return 'What is it about?'
    return answers.length === 0 ? read('INV-1') : answers.length === 1 ? { tool: 'clerk', input: { invoiceId: 'INV-2' } } : 'INV-2 is open.'
  }
  const talker = new Talker(() => program, jonas)
  // and this person writes only a sign
  const first = await talker.begin('?')
  await talker.answer(first)
  const second = await talker.send(first, 'Is INV-2 paid?')
  expect(await talker.answer(second)).toMatchObject({ state: 'answered' })
  await allOver()
  await nextMorning('all is judged', async () => (await waits()) === 0)
  expect((await piecesOf('talk'))[0]).toMatchObject({ run: second.run, agent: 'refunds', message: 2, score: 5 })
  expect(judges.asked.findLast((text) => text.includes('At the end of the conversation'))).toContain('Is INV-2 paid?')
  const calls = await piecesOf('call')
  expect(calls.map(({ agent, call }) => [agent, call.tool]).toSorted()).toEqual([['clerk', 'read:get-invoice'], ['refunds', 'read:get-invoice']])
  // what the clerk did for this answer is a piece of work of its own, and no answer of a conversation
  expect(await piecesOf('answer')).toEqual([])
  expect(await piecesOf('run')).toMatchObject([{ agent: 'clerk', kind: 'run', score: 5 }])
  const { agents } = await get('/quality?kind=run')
  expect(agents.map(({ agent, does, runs }: any) => [agent, does, runs]).toSorted()).toEqual([['clerk', ['run', 'call'], 1], ['refunds', ['answer', 'talk', 'call'], 0]])
})

test('a call that a rule or a person did not let go is there and did not fail, and three of a day are all taken where five are wanted', async () => {
  const before = (await piecesOf('call')).length
  const talker = new Talker(() => program, jonas)
  const book = (amount: string): Says => ({ tool: 'book-refund', input: { invoiceId: 'INV-1', amount } })
  // more than the action allows
  desk.script = ({ answers }) => (answers.length === 0 ? book('900.00') : 'That is too much for me.')
  await talker.answer(await talker.begin('Give 900 euros back for INV-1'))
  desk.script = ({ answers }) => (answers.length === 0 ? book('10.00') : 'It was not wanted.')
  const second = await talker.begin('Give 10 euros back for INV-1')
  expect((await decide(talker, await asksFor(talker, second), { answer: 'no', reason: 'It was a mistake' })).status).toBeLessThan(300)
  await talker.answer(second)
  desk.script = ({ answers }) => (answers.length === 0 ? read('INV-404') : 'There is no such invoice.')
  await talker.answer(await talker.begin('Is INV-404 paid?'))
  await allOver()
  await nextMorning('all is judged', async () => (await waits()) === 0 && (await piecesOf('call')).length === before + 3)
  expect((await piecesOf('call')).slice(0, 3).map(({ call }) => [call.tool, call.came]).toSorted()).toEqual([['action:book-refund', 'refused'], ['action:book-refund', 'refused'], ['read:get-invoice', 'failed']])
  const { tools } = await get('/quality/days?package=helpdesk&agent=refunds&kind=call&days=1')
  expect(tools).toMatchObject([{ tool: 'action:book-refund', changes: true, isRare: true, calls: 2, judged: 2, failed: 0, refused: 2 }, { tool: 'read:get-invoice', changes: false, isRare: true, calls: 1, judged: 1, failed: 1, refused: 0 }])
  expect((await get('/quality/runs?kind=call&only=changes')).runs).toHaveLength(2)
  // three conversations, and 0 percent: at least five are wanted, so all three were judged
  expect((await get('/quality?kind=talk')).agents.find(({ agent }: any) => agent === 'refunds').newest).toMatchObject({ chosen: 3, judged: 3 })
})

test('a conversation that is deleted before anybody judged it is judged by nobody, and nothing of it stays', async () => {
  desk.script = () => 'Good morning.'
  const talker = new Talker(() => program, jonas)
  const [stays, goes] = [await talker.begin('Good morning'), await talker.begin('Forget this')]
  await Promise.all([talker.answer(stays), talker.answer(goes)])
  await allOver()
  // the judge is away when the lot is drawn, so both wait. Both have asked in vain: a question that is still on its way would arrive after the conversation is gone
  judges.judge.refuses = 503
  await nextMorning('both wait', async () => ((await t.owner`select 1 from quality_pieces where state = 'waits' and problem is not null`)).length === 2)
  expect(await waits()).toBe(2)
  expect((await get('/quality?kind=talk')).agents.find(({ agent }: any) => agent === 'refunds').newest).toMatchObject({ chosen: 2, judged: 0, waits: 2, problem: 'judge_away' })
  expect((await talker.ask('DELETE', `/conversations/${goes.conversation}`)).status).toBe(204)
  await until('it is gone', async () => (await t.owner`select 1 from quality_pieces where conversation_id = ${goes.conversation}`).length === 0)
  const { agents } = await get('/quality?kind=talk')
  expect(agents.find(({ agent }: any) => agent === 'refunds').newest).toMatchObject({ chosen: 2, judged: 0, waits: 1 })
  // it is back, and only the one that is still there is asked for
  judges.judge.refuses = null
  const before = judges.asked.length
  clock.goTo(new Date(clock.now().getTime() + 2 * 3_600_000))
  await until('the other one is judged', async () => (await waits()) === 0, 30_000)
  const asked = judges.asked.slice(before)
  expect(asked).toHaveLength(1)
  expect(asked[0]).not.toContain('Forget this')
  expect((await piecesOf('talk'))[0]).toMatchObject({ run: stays.run, score: 5 })
})

test('while somebody has stopped the agent nobody judges its conversations and calls, and those of the other agent are', async () => {
  desk.script = ({ told, answers }): Says => (told.includes('You are the clerk') ? (answers.length === 0 ? read('INV-2') : '{"answer":"It is open."}') : answers.length === 0 ? { tool: 'clerk', input: { invoiceId: 'INV-2' } } : 'It is open.')
  const talker = new Talker(() => program, jonas)
  await talker.answer(await talker.begin('Is INV-2 paid?'))
  await allOver()
  const stop = await call(program, people.olga, 'POST', '/api/v1/areas/finance/stops', { covers: 'agent', id: 'refunds', form: 'pause', reason: 'We look at something' })
  expect(stop.status).toBe(201)
  await nextMorning('the clerk is judged', async () => (await t.owner`select 1 from quality_pieces where agent = 'clerk' and state = 'judged'`).length === 3 - 1)
  await Bun.sleep(300)
  expect([...(await t.owner`select agent, kind from quality_pieces where state = 'waits'`)]).toEqual([{ agent: 'refunds', kind: 'talk' }])
  expect((await call(program, people.olga, 'DELETE', `/api/v1/areas/finance/stops/${stop.body.stop.stopId}`, { reason: 'It is fine' })).status).toBeLessThan(300)
  await until('and now the other one', async () => (await waits()) === 0)
})
