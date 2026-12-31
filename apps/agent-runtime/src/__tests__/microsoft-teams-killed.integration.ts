/**
 * Teams (ACT-2, #2136) with the real program as processes of its own, which are killed and stopped again and again, also in the moment in which Teams has
 * taken a message or made a team and the answer is still on its way. Teams knows no key of ours. What the actions write down before, and what they find in
 * the channel, has to be enough: each message is there once and in the right talk, each team, channel and member once, and each message of a colleague
 * starts one run. `KILLS=52` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { DEV_ENTRA } from '../../../../infra/dev/fake-apps/microsoft/entra.ts'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names, runsOf, untilSame } from './falling-programs.ts'
import { actionWorkflow, filesOfOffice, FREE } from './google-office.ts'
import { entry, MICROSOFT, OFFICE } from './microsoft-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)
/** One account may write one message a second, and what a killed program was told nobody hears any more. */
const AFTER_FALLS_MS = 400_000

/** What Mia agrees to, and what an administrator of the company has to allow first. */
const ACTIONS = ['read-channel-messages', 'read-chat-messages', 'list-teams', 'find-channels', 'list-members', 'post-in-channel', 'answer-in-thread', 'write-in-chat', 'make-team', 'make-channel', 'add-member', 'archive-team', 'delete-channel', 'remove-member']
const FOR_EVERYBODY = Object.entries(APPS[MICROSOFT]!.rights).filter(([, right]) => 'by_administrator' in right && right.by_administrator).map(([name]) => name)

const KILLS = Number(process.env.KILLS ?? 20)
const FALLS_AT_ONCE = 7
const [WRITTEN, ANSWERED, CHATTED, TEAMS, CAME] = [names('W-', 12), names('A-', 12), names('C-', 10), names('T-', 8), names('O-', 12)]
const AGAIN = { retry: { attempts: 5, wait: '1s' } }
const TEXT = { type: 'string', maxLength: 1000 }
const FINAL = { effect: 'final', undo: null }
/** How the program sees afterwards that it has happened. */
const seen = (read: string, given: object, field: string, value: string) => ({ check: { read, with: given, expect: `contains(pick(\${output}, "${field}"), ${value})` } })
const once = (...key: string[]) => ({ key: ['${run.caseId}', ...key], ...FREE })
const post = (id: string, action: string, title: string, takes: string[], place: string, read: string) => entry(id, { action, title, takes, decides: { ...FINAL, ...once(...takes.map((field) => `\${input.${field}}`)), ...seen(read, { [place]: `\${input.${place}}` }, 'text', '${input.text}') } })

const files: Record<string, string> = filesOfOffice({ office: OFFICE },
  entry('channel-texts', { action: 'read-channel-messages', title: 'Messages of a channel', takes: ['channel'], limit: 500 }),
  entry('chat-texts', { action: 'read-chat-messages', title: 'Messages of a chat', takes: ['chat'], limit: 500 }),
  entry('teams', { action: 'list-teams', title: 'Teams', takes: ['words'], limit: 100 }),
  entry('channels', { action: 'find-channels', title: 'Channels', takes: ['words'], limit: 100 }),
  entry('members', { action: 'list-members', title: 'Who is in a team', takes: ['team'], limit: 100 }),
  post('write', 'post-in-channel', 'Write it', ['channel', 'text'], 'channel', 'channel-texts'),
  post('answer', 'answer-in-thread', 'Answer it', ['channel', 'message', 'text'], 'channel', 'channel-texts'),
  post('chat', 'write-in-chat', 'Tell the group', ['chat', 'text'], 'chat', 'chat-texts'),
  entry('team', { action: 'make-team', title: 'Make a team', takes: ['name', 'firstChannel'], undo: 'shut', decides: { ...once('${input.name}'), ...seen('teams', { words: '${input.name}' }, 'name', '${input.name}') } }),
  entry('channel', { action: 'make-channel', title: 'Make a channel', takes: ['team', 'name'], undo: 'drop', decides: { ...once('${input.name}'), ...seen('channels', { words: '${input.name}' }, 'name', '${input.name}') } }),
  entry('member', { action: 'add-member', title: 'Add somebody', takes: ['team', 'person'], undo: 'let-go', decides: { ...once('${input.team}', '${input.person}'), ...seen('members', { team: '${input.team}' }, 'email', '${input.person}') } }),
  entry('shut', { action: 'archive-team', title: 'Archive the team', takes: ['team'], decides: { ...FINAL, ...once('${input.team}'), ...seen('members', { team: '${input.team}' }, 'name', '"x"') } }),
  entry('drop', { action: 'delete-channel', title: 'Delete the channel', takes: ['channel'], decides: { ...FINAL, ...once('${input.channel}'), ...seen('channels', {}, 'channel', '${input.channel}') } }),
  entry('let-go', { action: 'remove-member', title: 'Take somebody out', takes: ['team', 'person'], decides: { ...FINAL, ...once('${input.team}', '${input.person}'), ...seen('members', { team: '${input.team}' }, 'email', '${input.person}') } }),
  actionWorkflow('write', { order: TEXT, channel: TEXT }, { channel: '${input.channel}', text: '${input.order}' }, AGAIN),
  actionWorkflow('answer', { order: TEXT, channel: TEXT, message: TEXT }, { channel: '${input.channel}', message: '${input.message}', text: '${input.order}' }, AGAIN),
  actionWorkflow('chat', { order: TEXT, chat: TEXT }, { chat: '${input.chat}', text: '${input.order}' }, AGAIN),
  ['workflows/team.yaml', JSON.stringify({
    id: 'team', title: 'A team for a project', time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: { order: TEXT }, required: ['order'] },
    steps: [
      { id: 'team', title: 'The team', kind: 'action', action: 'team', with: { name: 'Project ${input.order}', firstChannel: 'Start' }, ...AGAIN, on_failure: 'stop' },
      { id: 'channel', title: 'Its channel', kind: 'action', action: 'channel', with: { team: '${steps.team.output.team}', name: 'Work of ${input.order}' }, ...AGAIN, on_failure: 'stop' },
      ...['eddie', 'olivia'].map((name, at) => ({ id: name, title: `With ${name}`, kind: 'action', action: 'member', with: { team: '${steps.team.output.team}', person: ['editor@acme.test', 'owner@acme.test'][at] }, ...AGAIN, on_failure: 'stop' })),
      { id: 'hello', title: 'The first message', kind: 'action', action: 'write', with: { channel: '${steps.channel.output.channel}', text: 'Hello ${input.order}' }, ...AGAIN, on_failure: 'stop' },
    ],
    deadline: '1d',
  })],
)
/** The start waits for the word, and its answer has the word too: a message of the account itself starts nothing. */
const arrived = (channel: string): [string, string] => ['workflows/arrived.yaml', JSON.stringify({
  id: 'arrived', title: 'An order came', time_zone: 'Europe/Berlin', case: { key: '${input.order}' },
  triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'message-came', version: '1', with: { channel, words: 'order' }, input: { order: '${output.text}', talk: '${output.talk}' } }],
  input: { type: 'object', properties: { order: TEXT, talk: TEXT }, required: ['order', 'talk'] },
  steps: [{ id: 'work', title: 'Say that it is there', kind: 'action', action: 'answer', with: { channel, message: '${input.talk}', text: 'Seen: ${input.order}' }, ...AGAIN, on_failure: 'stop' }],
  deadline: '1d',
})]
const comesBack: [string, string] = ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'It is written', workflow: 'write', input: { order: 'one', channel: 'there' }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })]

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
/** The questions of a colleague that wait for an answer. */
let questions: string[] = []

/** `root`: the message that begins the talk, which is itself for the first one. */
interface Message { id: string; from: string; text: string; root: string }
interface Place { id: string; name: string; members: number; messages: Message[] }
const state = () => apps.state('teams') as { teams: Array<{ name: string; group_id: string }>; conversations: Place[] }
const place = (name: string): Place => state().conversations.find((one) => one.name === name)!
/** As the actions name it. */
const channel = (team: string, name: string): string => `${state().teams.find((one) => one.name === team)!.group_id}/${place(`${team}/${name}`).id}`
/** What stands there, without its marks: each talk by the text that begins it, with its answers. */
const plain = (html: string): string => html.replaceAll(/<[^>]*>/g, '').trim()
const talks = (name: string): Array<[text: string, answers: string[]]> => {
  const { messages } = place(name)
  return messages.filter(({ id, root }) => root === id).map(({ id, text }) => [plain(text), messages.filter((one) => one.root === id && one.id !== id).map((one) => plain(one.text))])
}
const order = (workflow: string, title: string, more: object = {}): Promise<unknown> => programs.post(`/workflows/${workflow}/runs`, { input: { order: title, ...more } })
const [ASKED, ORDERS, CHAT] = ['Finance/Invoices', 'Everybody/General', 'Refunds']
const says = async (where: string, text: string): Promise<string> => ((await apps.do('microsoft', 'talks', { in: where, messages: [{ person: 'eddie', text }] })) as { ids: string[] }).ids[0]!

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(token|\$batch|query)$/.test(path))
  await apps.do('microsoft', 'app', { agreed_for_everybody: FOR_EVERYBODY })
  for (const title of ANSWERED) questions.push(await says(ASKED, `Who knows ${title}?`))
  const office = {
    settings: { app: MICROSOFT, sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { tenant: DEV_ENTRA.tenantId }, actions: ACTIONS, starts: ['message-came'] },
    key: DEV_ENTRA.connections.clientSecret, workflows: ['write', 'answer', 'chat', 'team', 'arrived'], agreesAs: 'mia',
  }
  programs = await ProgramsWithSystems.open(line, { office }, { ...files, ...Object.fromEntries([arrived(channel('Everybody', 'General')), comesBack]) }, ['connections'])
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

test(`two programs are killed ${KILLS} times while 54 runs write in Teams with one account: every message, team, channel and member is there once`, async () => {
  // the start has to know which messages were there before a colleague writes new ones
  await programs.start()
  await untilSame('the first look', () => programs.t.owner`select remembered is not null or next_at is not null as "isKnown" from app_starts`, [{ isKnown: true }])
  // a call that was killed goes again after 70 seconds, and one that is killed three times is left to a person. So they fall for about a minute at a time, and what was begun ends before they fall again
  const parts = Math.ceil(KILLS / FALLS_AT_ONCE)
  let last: Promise<unknown> = Promise.resolve()
  let yes: Promise<unknown> = Promise.resolve()
  let falls = 0
  const seconds: number[] = []
  for (let part = 0; part < parts; part++) {
    const until = <T>(all: readonly T[], end = part + 1): T[] => all.slice(0, Math.ceil((all.length * end) / parts))
    const now = <T>(all: readonly T[]): T[] => until(all).slice(until(all, part).length)
    // whoever does not know whether a team was made looks for it for five minutes: all of them come in the last part, so that this is waited for once
    const teams = part === parts - 1 ? TEAMS : []
    // all the time while they fall, so that something is on its way when one does
    const soon = () => Bun.sleep(Math.random() * FALLS_AT_ONCE * 5_000)
    // a program that never falls would do the work of the others
    await programs.stopAll()
    const began = performance.now()
    falls += await programs.fallWhile(FALLS_AT_ONCE, () => Promise.all([
      ...now(CAME).map(async (name) => { await soon(); await (last = last.then(() => says(ORDERS, `order ${name}`))) }),
      ...now(WRITTEN).map(async (title) => { await soon(); await order('write', title, { channel: channel('Finance', 'General') }) }),
      ...now(ANSWERED).map(async (title) => { await soon(); await order('answer', title, { channel: channel('Finance', 'Invoices'), message: questions[ANSWERED.indexOf(title)] }) }),
      ...now(CHATTED).map(async (title) => { await soon(); await order('chat', title, { chat: place(CHAT).id }) }),
      ...teams.map(async (title) => { await soon(); await order('team', title) }),
      // somebody says yes while they fall too
      ...Array.from({ length: FALLS_AT_ONCE }, async (_, at) => { await Bun.sleep(at * 5_000); await (yes = yes.then(() => programs.approve())) }),
    ]), { patienceMs: 8_000, lifeMs: 3_000 })
    seconds.push(Math.round((performance.now() - began) / 1_000))
    for (const [workflow, sign, begun] of [['write', 'W-', until(WRITTEN)], ['answer', 'A-', until(ANSWERED)], ['chat', 'C-', until(CHATTED)], ['team', 'T-', teams]] as const)
      await untilSame(`the runs of ${workflow}`, async () => { await programs.approve(); return runsOf(programs.t, workflow, sign) }, allDone(begun), AFTER_FALLS_MS)
    // the next minute is far away: nobody waits for it here
    await programs.t.owner`update app_starts set next_at = now()`
    await untilSame('the runs of the new messages', () => runsOf(programs.t, 'arrived', 'order '), allDone(until(CAME).map((name) => `order ${name}`)), AFTER_FALLS_MS)
  }

  expect(talks('Finance/General').sort()).toEqual(WRITTEN.map((title) => [title, []]))
  expect(talks(ASKED)).toEqual(ANSWERED.map((title) => [`Who knows ${title}?`, [title]]))
  expect(talks(CHAT).sort()).toEqual(CHATTED.map((title) => [title, []]))
  expect(talks(ORDERS).sort()).toEqual(CAME.map((name) => [`order ${name}`, [`Seen: order ${name}`]]))
  expect(state().teams.map(({ name }) => name).sort()).toEqual(['Everybody', 'Finance', ...TEAMS.map((title) => `Project ${title}`)])
  for (const title of TEAMS) {
    const mine = state().conversations.filter(({ name }) => name.startsWith(`Project ${title}/`))
    expect(mine.map(({ name, members }) => [name.split('/')[1], members]).sort()).toEqual([['Start', 3], [`Work of ${title}`, 3]])
    expect(talks(`Project ${title}/Work of ${title}`)).toEqual([[`Hello ${title}`, []]])
  }
  expect(await programs.unknown()).toEqual([])
  console.log(`${falls} falls in ${seconds.join(' + ')} seconds, 54 runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
}, Math.max(900_000, KILLS * 45_000))

test('the database is away for 30 seconds while they work: each is there once', async () => {
  const titles = ['a', 'b', 'c'].map((at) => `away ${at}`)
  const program = await programs.withoutDatabase(30_000, () => titles.flatMap((title) => [order('write', title, { channel: channel('Finance', 'General') }), order('team', title)]))
  for (const workflow of ['write', 'team']) await untilSame(`the runs of ${workflow}`, async () => { await programs.approve(); return runsOf(programs.t, workflow, 'away') }, allDone(titles), AFTER_FALLS_MS)
  expect(talks('Finance/General').filter(([text]) => text.startsWith('away')).sort()).toEqual(titles.map((title) => [title, []]))
  expect(state().teams.map(({ name }) => name).filter((name) => name.includes('away')).sort()).toEqual(titles.map((title) => `Project ${title}`))
  for (const title of titles) expect(talks(`Project ${title}/Work of ${title}`)).toEqual([[`Hello ${title}`, []]])
  expect(program.child.exitCode).toBeNull()
})

test('no secret is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
