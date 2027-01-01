/**
 * A shop asks its drivers in Telegram and keeps a case in Discord (ACT-11, #2145), through a whole program with the made-up systems: a workflow sends a
 * poll, waits until three people have voted and goes on with what they chose; another one goes on with the button that a person has pressed; and an agent
 * makes a channel for a case, writes, answers, puts its words right and gives a role from the list. Every rule of the gateway holds for these actions as
 * for every other one: each test here fails when its rule is left out.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import { DEV_TELEGRAM_BOT, PEOPLE, telegramUser } from '../../../../infra/dev/fake-apps.ts'
import { DEV_DISCORD_BOT, DISCORD_CATEGORY, DISCORD_CHANNELS, DISCORD_ROLES, DISCORD_SERVER, discordUser } from '../../../../infra/dev/fake-apps/discord.ts'
import { GROUP } from '../../../../infra/dev/fake-apps/telegram.ts'
import { type Asked, dataIn, type Script, type ScriptAnswer, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, agentWorkflow, FREE } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 20_000 }
const CHAT = String(GROUP.id)
const SYSTEMS = { drivers: 'telegram', cases: 'discord' } as const
const DAY = '2026-01-01'
const OWNED = { state: 'approved', owner: 'role:shop-lead' }
const MIA = discordUser(PEOPLE.find(({ key }) => key === 'mia')!)
const nameOf = (key: string): string => PEOPLE.find((one) => one.key === key)!.name
const CHOICES = ['At eight', 'At ten', 'In the evening']

/** One entry of the package, made from the catalogue as Studio makes it, and what a person has to decide about it. `values`: what is always the same. */
function entry(id: string, connection: keyof typeof SYSTEMS, action: string, values: Record<string, unknown> = {}, { undo, ...decides }: { undo?: string; [more: string]: unknown } = {}): [path: string, text: string] {
  const app = SYSTEMS[connection]
  const { part, value } = entryFromApp(ALL_FACTS[app]!, app, action, { connection, title: id, day: DAY, limit: 50, ...(undo !== undefined && { undo }) })!
  const { call, input, ...rest } = value as { call: object; input: { properties: Record<string, unknown>; required?: string[] } }
  const isGiven = (field: string): boolean => !(field in values)
  return [`ontology/${part}/${id}.yaml`, JSON.stringify({ id, object: 'message', ...rest, call: { ...call, ...(Object.keys(values).length > 0 && { values }) },
    input: { ...input, properties: Object.fromEntries(Object.entries(input.properties).filter(([field]) => isGiven(field))), ...(input.required && { required: input.required.filter(isGiven) }) }, ...(part === 'actions' && undo === undefined && { effect: 'final', undo: null }), ...decides, ...OWNED })]
}
const ASKS = { approval: { when: 'always', by: 'role:operator', deadline: '1h', stand_in: 'role:administrator' }, limit: FREE.limit }
const IN_CHANNEL = { read: 'messages', expect: 'contains(join(pick(${output}, "text"), " | "), ${input.text})' }
const THERE = { read: 'channels', expect: 'len(${output}) > 0' }
const workflow = (id: string, input: Record<string, unknown>, steps: object[], output: Record<string, string>): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: id, time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: input, required: Object.keys(input) }, steps, deadline: '1d', output,
})]
/** Looks each second until there is what the workflow waits for. */
const rounds = (read: string, given: Record<string, string>, enough: string): object => ({ id: 'rounds', title: 'Wait for the people', kind: 'repeat', max: 50, until: enough, on_failure: 'stop', steps: [
  { id: 'rest', title: 'A rest', kind: 'wait', for: '1s' }, { id: 'look', title: 'Look', kind: 'read', read, with: given, on_failure: 'stop' },
], output: { all: `\${steps.look.output}` } })
const ORDER = { type: 'string', maxLength: 80 }

const FILES: Record<string, string> = Object.fromEntries([
  ['models.yaml', 'models:\n  main: { description: Works at the desk. }\n'],
  ['connections.yaml', JSON.stringify({ connections: Object.fromEntries(Object.entries(SYSTEMS).map(([name, app]) => [name, { kind: 'app', app, title: name, access: 'itself' }])) })],
  ['ontology/objects/message.yaml', JSON.stringify({ id: 'message', title: 'Message', description: 'What somebody reads.', key: ['number'], fields: { number: { type: 'string' } }, source: { kind: 'service', ref: 'the desk' }, valid: { from: DAY, until: null }, ...OWNED })],
  ['policies/desk.cedar', 'permit (principal is Agent, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Person, action, resource);\n'],
  entry('chat-facts', 'drivers', 'read-chat-facts'),
  entry('votes', 'drivers', 'read-poll'),
  entry('pressed', 'drivers', 'read-choice'),
  entry('messages', 'cases', 'read-messages'),
  entry('channels', 'cases', 'list-channels', { server: DISCORD_SERVER }),
  entry('member', 'cases', 'read-member', { server: DISCORD_SERVER }),
  ...([['ask-team', 'send-poll', { chat: CHAT, showsNames: true }, 'take-back'], ['close-poll', 'end-poll', { chat: CHAT }], ['ask-person', 'send-choices', { chat: CHAT }, 'take-back'], ['take-back', 'delete-message', { chat: CHAT }]] as const).map(([id, action, values, undo]) =>
    entry(id, 'drivers', action, values, { ...(undo && { undo }), key: ['${run.caseId}'], check: { read: 'chat-facts', with: { chat: CHAT }, expect: `\${output.chat} == "${CHAT}"` }, ...FREE })),
  entry('open-case', 'cases', 'make-channel', { server: DISCORD_SERVER, under: DISCORD_CATEGORY }, { undo: 'delete-channel', key: ['${run.caseId}'], check: THERE, ...FREE }),
  entry('write', 'cases', 'send-message', {}, { key: ['${run.caseId}', '${input.text}'], check: IN_CHANNEL, ...FREE, limit: { count_of: 'actions', max: 3, per: 'day', for: 'area' } }),
  entry('answer', 'cases', 'answer-message', {}, { key: ['${run.caseId}', '${input.text}'], check: IN_CHANNEL, ...FREE }),
  entry('put-right', 'cases', 'change-message', {}, { key: ['${run.caseId}', '${input.text}'], check: IN_CHANNEL, ...FREE }),
  entry('give', 'cases', 'give-role', { server: DISCORD_SERVER }, { undo: 'take-role', key: ['${run.caseId}', '${input.role}'], check: { read: 'member', with: { person: '${input.person}' }, expect: '${output.person} == ${input.person}' }, ...ASKS }),
  // whatever a package takes back stands in it too
  ...(['delete-channel', 'take-role'] as const).map((action) => entry(action, 'cases', action, action === 'take-role' ? { server: DISCORD_SERVER } : {}, { key: ['${run.caseId}'], check: THERE, ...ASKS })),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A case is opened', workflow: 'case', input: { case: 'one', text: 'Hello' }, must: true, expect: { actions: [{ action: 'open-case', times: 1 }] } })],
  workflow('vote', { order: ORDER, question: { type: 'string', maxLength: 300 } }, [
    { id: 'ask', title: 'Ask the drivers', kind: 'action', action: 'ask-team', with: { question: '${input.question}', choices: CHOICES }, on_failure: 'stop' },
    rounds('votes', { poll: '${steps.ask.output.poll}' }, 'len(${steps.look.output.answers}) >= 3'),
    { id: 'close', title: 'Close the poll', kind: 'action', action: 'close-poll', with: { message: '${steps.ask.output.message}' }, on_failure: 'stop' },
  ], { answers: '${steps.rounds.output.all.answers}', choices: '${steps.close.output.choices}' }),
  workflow('press', { order: ORDER }, [
    { id: 'ask', title: 'Ask what shall happen', kind: 'action', action: 'ask-person', with: { text: 'The parcel for Kim Example came back. What shall happen?', choices: [{ choice: 'again', title: 'Send again' }, { choice: 'money', title: 'Money back' }] }, on_failure: 'stop' },
    rounds('pressed', { chat: CHAT, message: '${steps.ask.output.message}' }, '${steps.look.output.isAnswered}'),
  ], { choice: '${steps.rounds.output.all.choice}', name: '${steps.rounds.output.all.name}' }),
  agent('desk', ['read:messages', 'read:channels', 'read:member', 'action:open-case', 'action:write', 'action:answer', 'action:put-right', 'action:give'], { text: TEXT }),
  agentWorkflow('case', 'desk', { text: TEXT }),
] as Array<[string, string]>)

let world: AccountsWorld
let model: ScriptedModelServer
let olivia: TestBrowser
let otto: TestBrowser
/** What the agent of a case does, and all that it has heard at its last question. */
const scripts = new Map<string, Script>()
const heard = new Map<string, Asked>()
const discord = (): any => world.apps.state('discord')
const telegram = (command: string, input: JsonObject): Promise<any> => Promise.resolve(world.apps.do('telegram', command, input))

beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => {
    const of = String(asked.input.case)
    heard.set(of, asked)
    return scripts.get(of)!(asked)
  }
  const roles = { server: [DISCORD_SERVER], role: [DISCORD_ROLES.tester, DISCORD_ROLES.guest] }
  // the channel of a case is made while the program runs, so the list names the category under which it stands
  const only: Record<keyof typeof SYSTEMS, object> = {
    drivers: Object.fromEntries(['send-poll', 'end-poll', 'send-choices', 'delete-message'].map((action) => [action, { chat: [CHAT] }])),
    cases: { 'make-channel': { server: [DISCORD_SERVER], under: [DISCORD_CATEGORY] }, 'give-role': roles, 'take-role': roles, ...Object.fromEntries(['send-message', 'answer-message', 'change-message'].map((action) => [action, { channel: [DISCORD_CATEGORY] }])) },
  }
  world = await AccountsWorld.open((_, { url }) => (Object.entries(SYSTEMS) as Array<[keyof typeof SYSTEMS, string]>).map(([name, app]) =>
    `      ${name}: { kind: app, settings: { app: ${app}, sign_in: key, only: ${JSON.stringify(only[name])}, made_up: "${url}" }, secret: { env: ${name.toUpperCase()}_KEY }, test: true }\n`).join(''),
  { DRIVERS_KEY: DEV_TELEGRAM_BOT.token, CASES_KEY: DEV_DISCORD_BOT.token }, `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`, 'features: [connections]\n    content: { places: { to_system: { secret: refuse } } }')
  await telegram('group', { person: 'adam', add: true })
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id, name] of [['agent', 'desk', 'cases'], ['workflow', 'vote', 'drivers'], ['workflow', 'press', 'drivers']] as const) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/${kind}/orders/${id}`, { sponsor, until: last, connections: { [name]: name } })
    expect([answer.status, answer.body.error]).toEqual([200, undefined])
  }
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

async function start(id: string, input: Record<string, unknown>, script?: Script): Promise<string> {
  if (script) scripts.set(String(input.case), script)
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${id}/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
async function done(id: string): Promise<any> {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body).state), 40_000)
  return run
}
/** What waits for Olivia, as its page shows it. */
async function waits(): Promise<any> {
  let one: any
  await until('somebody is asked', async () => (one = (await world.ask(olivia, 'GET', `${AREA}/inbox`)).body.entries[0]) !== undefined, 20_000)
  return (await world.ask(olivia, 'GET', `${AREA}/approvals/${one.id}`)).body
}
const decide = async (id: string, answer: 'yes' | 'no') => expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, ...(answer === 'no' && { reason: 'Not like this' }) })).body).toMatchObject({ outcome: 'taken' })
const types = async (runId: string): Promise<string[]> => ((await world.t.owner`select type from run_events where run_id = ${runId} order by number`) as Array<{ type: string }>).map(({ type }) => type)
/** What a workflow gives at its end. */
const output = async (runId: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${runId}/events`)).body.events.map(({ event }: any) => event).find(({ type }: any) => type === 'run.finished').output
const attempts = async (runId: string): Promise<Array<[action: string, state: string]>> => ((await world.t.owner`select action, state from action_attempts where run_id = ${runId} order by id`) as Array<{ action: string; state: string }>).map(({ action, state }) => [action, state])
const says = (did: string): ScriptAnswer => ({ says: { did } })
const use = (tool: string, input: JsonObject): ScriptAnswer => ({ tool, input })
const answerOf = (text: string): any => dataIn(text)
/** Does these calls one after the other. Each can look at what came before it. */
const inTurn = (...calls: Array<(answers: readonly string[]) => ScriptAnswer>): Script => ({ answers }) => calls[answers.length]?.(answers) ?? says('That is all.')
/** The newest message of the bot in the group. */
const newest = async (has: (message: any) => boolean): Promise<any> => {
  let found: any
  await until('the bot has written', async () => (found = (world.apps.state('telegram') as any).messages.findLast((one: any) => one.bot && has(one))) !== undefined, 20_000)
  return found
}

test('three drivers answer a poll, and the workflow goes on with what they chose', async () => {
  const id = await start('vote', { order: 'poll-1', question: 'When shall the lorry come?' })
  const message = await newest((one) => JSON.stringify(one).includes('When shall the lorry come?'))
  const vote = (person: string, choice: number) => telegram('vote', { person, message_id: message.id, choices: [choice] })
  await vote('mia', 1)
  await vote('eddie', 0)
  // two are not enough, and one of them thinks again
  await vote('eddie', 1)
  await new Promise((resolve) => setTimeout(resolve, 2_500))
  expect((await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body.state).not.toBe('done')
  await vote('adam', 2)
  const run = await done(id)
  expect([run.state, run.error]).toEqual(['done', null])
  const gave = await output(id)
  expect(Object.fromEntries(gave.answers.map(({ name, choices }: any) => [name, choices]))).toEqual({ [nameOf('mia')]: ['At ten'], [nameOf('eddie')]: ['At ten'], [nameOf('adam')]: ['In the evening'] })
  expect(gave.choices).toEqual([{ choice: 'At eight', votes: 0 }, { choice: 'At ten', votes: 2 }, { choice: 'In the evening', votes: 1 }])
  expect(await attempts(id)).toEqual([['ask-team', 'done'], ['close-poll', 'done']])
  // it is over: nobody can vote any more
  await expect(vote('olivia', 0)).rejects.toThrow('the poll is over')
}, 90_000)

test('the button that a person presses is what the workflow goes on with', async () => {
  const id = await start('press', { order: 'press-1' })
  const message = await newest((one) => JSON.stringify(one).includes('The parcel for Kim Example came back'))
  const button = message.keyboard.flat().find(({ text }: any) => text === 'Send again')
  await telegram('press', { person: 'mia', message_id: message.id, data: button.callback_data })
  const run = await done(id)
  expect([run.state, run.error]).toEqual(['done', null])
  expect(await output(id)).toEqual({ choice: 'again', name: nameOf('mia') })
  expect(await attempts(id)).toEqual([['ask-person', 'done']])
}, 60_000)

/** The names of all roles that Mia has. */
const rolesOfMia = (): string[] => discord().members.mia
const opens = () => use('open-case', { name: 'Case 4711', topic: 'The parcel for Kim Example', onlyForRoles: [DISCORD_ROLES.moderator] })
const channelOf = (answers: readonly string[]): string => answerOf(answers[0]!).channel

test('a case gets its channel, with a message, an answer, a text that is put right, and a role after a person has said yes', async () => {
  // the answer of Discord to the first message gets lost, and the message is there once all the same
  world.apps.fault({ fault: 'lost_answer', service: 'discord', method: 'POST', path: '/messages' })
  const id = await start('case', { case: 'normal', text: 'x' }, inTurn(
    opens,
    (answers) => use('write', { channel: channelOf(answers), text: 'The parcel for Kim Example came back.' }),
    (answers) => use('answer', { channel: channelOf(answers), message: answerOf(answers[1]!).message, text: 'It goes out again tomorow.' }),
    (answers) => use('put-right', { channel: channelOf(answers), message: answerOf(answers[2]!).message, text: 'It goes out again tomorrow.' }),
    () => use('give', { person: MIA, role: DISCORD_ROLES.tester }),
  ))
  const asked = await waits()
  expect(JSON.stringify(asked)).toContain(DISCORD_ROLES.tester)
  expect(rolesOfMia()).toEqual([])
  await decide(asked.id, 'yes')
  const run = await done(id)
  expect([run.state, run.error]).toEqual(['done', null])
  const [channel] = discord().made
  expect(channel).toMatchObject({ name: 'case-4711', parent: DISCORD_CATEGORY })
  expect(channel.messages.map(({ text }: any) => text)).toEqual(['The parcel for Kim Example came back.', 'It goes out again tomorrow.'])
  expect(rolesOfMia()).toEqual(['Tester'])
  expect(await attempts(id)).toEqual(['open-case', 'write', 'answer', 'put-right', 'give'].map((action) => [action, 'done']))
  for (const type of ['approval.asked', 'approval.decided', 'action.done']) expect(await types(id)).toContain(type)
}, 60_000)

test('a role that the area does not allow, a channel outside its category and a secret in a text are refused before anything changes in Discord', async () => {
  const before = JSON.stringify(discord())
  const id = await start('case', { case: 'refused', text: 'x' }, inTurn(
    () => use('give', { person: MIA, role: DISCORD_ROLES.moderator }),
    () => use('write', { channel: DISCORD_CHANNELS.general, text: 'To everybody' }),
    () => use('write', { channel: DISCORD_CATEGORY, text: `It is sk-ant-api03-${'aB3dE5gH7jK9'.repeat(8)}-AA` }),
  ))
  expect((await done(id)).state).toBe('done')
  expect(heard.get('refused')!.answers.map((answer) => /^\w+ \(\w+\)/.exec(answer)?.[0])).toEqual(['Failed (value_not_allowed)', 'Failed (value_not_allowed)', 'Refused (content)'])
  expect(JSON.stringify(discord())).toBe(before)
}, 60_000)

test('after a no nobody gets the role, and the agent hears it', async () => {
  const id = await start('case', { case: 'no', text: 'x' }, inTurn(() => use('give', { person: MIA, role: DISCORD_ROLES.guest })))
  await decide((await waits()).id, 'no')
  expect((await done(id)).state).toBe('done')
  expect(heard.get('no')!.answers[0]).toStartWith('Refused (')
  expect(rolesOfMia()).toEqual(['Tester'])
}, 60_000)

test('no more messages on a day than the package says', async () => {
  // one has gone out for the first case
  const id = await start('case', { case: 'limit', text: 'x' }, inTurn(
    opens,
    ...['One', 'Two', 'Three'].map((text) => (answers: readonly string[]) => use('write', { channel: channelOf(answers), text })),
  ))
  expect((await done(id)).state).toBe('done')
  expect(heard.get('limit')!.answers[3]).toStartWith('Refused (over_limit)')
  expect(discord().made.at(-1).messages.map(({ text }: any) => text)).toEqual(['One', 'Two'])
}, 60_000)

test('when nobody knows whether Telegram has closed a poll, nothing is asked a second time: a person looks', async () => {
  world.apps.fault({ fault: 'error_500', service: 'telegram', path: '/stopPoll' })
  const poll = await start('vote', { order: 'poll-2', question: 'Is the gate open?' })
  const message = await newest((one) => JSON.stringify(one).includes('Is the gate open?'))
  for (const [index, person] of ['mia', 'eddie', 'adam'].entries()) await telegram('vote', { person, message_id: message.id, choices: [index] })
  const run = await done(poll)
  expect([run.state, run.error]).toEqual(['failed', { code: 'action_unknown', step: 'close' }])
  expect(await attempts(poll)).toEqual([['ask-team', 'done'], ['close-poll', 'unknown']])
  const { results } = (await world.ask(otto, 'GET', `${AREA}/unknown-results`)).body
  expect(results).toHaveLength(1)
  expect((await world.ask(otto, 'POST', `${AREA}/unknown-results/${results[0].id}/answer`, { saw: 'not_happened', where: 'In the group', words: 'It is still open' })).body.outcome).toBe('taken')
}, 60_000)

test('no key and no text of a case is where it does not belong', async () => {
  const keys = [DEV_TELEGRAM_BOT.token, DEV_DISCORD_BOT.token]
  const tables = (await world.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  for (const key of keys) for (const { s, n } of tables) expect([n, (await world.t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${key}%`]))[0].n]).toEqual([n, 0])
  const log = JSON.stringify(world.t.lines)
  for (const word of [...keys, 'Kim Example', 'When shall the lorry come?']) expect(log).not.toContain(word)
}, 60_000)
