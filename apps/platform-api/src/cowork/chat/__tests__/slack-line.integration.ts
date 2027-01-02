/**
 * DOR-5 (#2310): Slack for a company that allows no address from outside: the platform opens the line itself (socket mode). Two copies of platform-api hold
 * one each; whichever hears of something, it is done once, and when one of them is stopped, the other goes on.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { chatWorld, type ChatWorld, type Spot } from '../../../../test/helpers/chat-world.ts'
import { slackLine, type SlackChat } from '../../../../test/helpers/slack-chat.ts'
import { createOrg, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { DEV_SLACK_APP } from '../../../../../../infra/dev/fake-apps.ts'
import { channelOf } from '../env.ts'
import { holdLines } from '../lines.ts'

setDefaultTimeout(60_000)
let W: ChatWorld<SlackChat>
let room: Spot['room']
const copies: Array<ReturnType<typeof holdLines>> = []
beforeAll(async () => {
  W = await chatWorld('slackline', slackLine)
  await W.link(W.who.dana, W.T.P.dana)
}, 120_000)
afterAll(async () => {
  await Promise.all(copies.map((one) => one.stop()))
  await W?.close()
})
beforeEach(() => {
  W.errors.length = 0
  W.T.w.clock.now += 121_000
})

const FORM = () => ({ kind: 'slack', way: 'line', programId: W.programId })
const own = async () => (await W.api(W.T.P.admin, 'GET', '/chat-programs')).body.items[0]
const sockets = () => W.fake.state().sockets
async function until(holds: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 20_000
  while (!(await holds())) {
    if (Date.now() > end) throw new Error(`it never came: ${what}`)
    await Bun.sleep(10)
  }
}
/** Each copy has bots of its own, as a process has. */
const copy = () => {
  const one = holdLines({ ...W.env }, 3_600_000)
  copies.push(one)
  return one
}
const texts = (at: Spot): string[] => W.fake.shown(at).map((one) => one.text)
let n = 0
async function tells(text: string, at = W.fake.thread(room!, `t${++n}`), more = {}): Promise<Spot> {
  W.T.w.clock.now += 1_000
  await W.fake.write({ by: W.who.dana, in: at, text, ...more })
  await W.settle()
  return at
}

test('tokens that are mixed up are refused by name, and nothing is kept of them', async () => {
  const { botToken, appToken } = DEV_SLACK_APP
  for (const [fields, word] of [
    [{ botToken: appToken, appToken: botToken }, 'no_bot_token'],
    [{ botToken: DEV_SLACK_APP.userToken('mia'), appToken }, 'no_bot_token'],
    [{ botToken, appToken: botToken }, 'no_app_token'],
    [{ botToken: 'xoxb-another', appToken }, 'invalid_auth'],
    [{ botToken, appToken: 'xapp-another' }, 'invalid_auth'],
  ] as const) {
    const refused = await W.api(W.T.P.admin, 'POST', '/chat-programs', { ...FORM(), fields })
    expect([refused.status, refused.body.error?.details?.word]).toEqual([409, word])
    expect(refused.text).not.toContain('xoxb-another')
  }
  expect(await own()).toMatchObject({ state: 'works', way: 'line', address: null })
})

test('a mention comes over the line, and the answers go out as everywhere', async () => {
  const one = copy()
  await one.look()
  await until(() => sockets() === 1, 'the first line')
  room = await W.newRoom('over-the-line', false)
  await W.fake.added(room)
  await W.settle()
  const { id, version } = await W.room(room)
  expect((await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.app.id, version })).status).toBe(200)
  const before = W.T.at.size
  const at = await tells('Repair the total')
  expect(W.T.at.size).toBe(before + 1)
  expect(texts(at)).toEqual([expect.stringContaining('Working')])
  await W.fake.press(W.who.dana, at, W.fake.shown(at)[0]!, 'Stop')
  await W.settle()
  expect((await W.T.row(W.last().outside.id)).state).toBe('stopped')
})

test('two copies hold a line each: everything is done once, and nothing is lost when one of them stops', async () => {
  const two = copy()
  await two.look()
  await until(() => sockets() === 2, 'the second line')
  const before = W.T.at.size
  for (let i = 0; i < 6; i++) await tells(`Task ${i} of six`)
  expect(W.T.at.size).toBe(before + 6)
  // everybody who was asked for the same twice has it once
  W.fake.slack.fault({ fault: 'sent_twice', service: 'slack', times: 4 })
  for (let i = 0; i < 2; i++) await tells(`Twice ${i}`)
  expect(W.T.at.size).toBe(before + 8)
  await copies[0]!.stop()
  await until(() => sockets() === 1, 'one line less')
  for (let i = 0; i < 2; i++) await tells(`Later ${i}`)
  expect(W.T.at.size).toBe(before + 10)
  expect(W.errors).toEqual([])
})

/** Another organisation with a program that has a line: a copy of this one, whose login no key opens. */
async function withoutLogin(): Promise<string> {
  const admin = W.T.w.t.admin
  const org = await createOrg(W.T.w, await W.T.w.signIn(uniqueEmail('elsewhere')), 'Elsewhere', `elsewhere-${Date.now().toString(36)}`)
  await admin`
    insert into cowork_chat_programs (id, org_id, kind, outside_id, name, settings, credential_encrypted, created_at, updated_at)
    select gen_random_uuid(), ${org.id}, kind, outside_id, name, settings, credential_encrypted, created_at - interval '1 day', updated_at from cowork_chat_programs where id = ${W.programId}`
  return org.id
}

test('a program whose login does not open keeps no other from its line, and is named once', async () => {
  const orgId = await withoutLogin()
  const warned: unknown[] = []
  const logger = { ...W.env.logger, warn: (_said: string, fields: Record<string, unknown>) => void (fields.event === 'cowork_chat.line_not_begun' && warned.push(fields.org_id)) } as unknown as typeof W.env.logger
  const before = sockets()
  const three = holdLines({ ...W.env, logger, enabled: () => true }, 3_600_000)
  try {
    await three.look()
    await until(() => sockets() === before + 1, 'the line of the program that is fine')
    await three.look()
    expect(warned).toEqual([orgId])
  } finally {
    await three.stop()
    await W.T.w.t.admin`delete from cowork_chat_programs where org_id = ${orgId}`
  }
  await until(() => sockets() === before, 'its end')
})

test('with more bots than a process keeps, a line stays the one it is', async () => {
  const admin = W.T.w.t.admin
  const orgId = W.T.A
  const many = (await admin`
    insert into cowork_chat_programs (id, org_id, kind, outside_id, name, settings, credential_encrypted, created_at, updated_at)
    select gen_random_uuid(), org_id, kind, outside_id || n, name, settings - 'way', credential_encrypted, created_at, updated_at from cowork_chat_programs, generate_series(1, 501) n where id = ${W.programId}
    returning id, kind, outside_id as "outsideId", settings`) as Array<Parameters<typeof channelOf>[2]>
  const plain = new TextEncoder().encode(JSON.stringify({ botToken: 'xoxb-1', appToken: 'xapp-1' }))
  let begun = 0
  const slack = W.env.kinds.get('slack')!
  const open: typeof slack.open = (program, deps) => {
    const channel = slack.open(program, deps)
    return Object.assign(Object.create(channel) as typeof channel, { listen: async (_heard: unknown, signal: AbortSignal) => (begun++, new Promise<void>((over) => signal.addEventListener('abort', () => over()))) })
  }
  const env = { ...W.env, kinds: new Map([['slack', { ...slack, open }]]), decryptForOrg: async () => plain }
  const four = holdLines(env, 3_600_000)
  try {
    await four.look()
    const first = begun
    expect(first).toBeGreaterThan(0)
    await env.db.withOrg(orgId, async (tx) => { for (const program of many) await channelOf(env, tx, program) })
    await four.look()
    expect(begun).toBe(first)
    // another login is another line
    await admin`update cowork_chat_programs set settings = settings || '{"note": "another"}' where id = ${W.programId}`
    await four.look()
    expect(begun).toBe(first + 1)
  } finally {
    await four.stop()
    await admin`update cowork_chat_programs set settings = settings - 'note' where id = ${W.programId}`
    await admin`delete from cowork_chat_programs where id <> ${W.programId} and org_id = ${orgId}`
  }
})

test('Slack asks for a new line, or cuts it: another one stands, and the page does not call it broken', async () => {
  const before = W.T.at.size
  await W.fake.slack.do('slack', 'refresh_sockets')
  await until(() => sockets() === 1, 'a new line')
  await tells('After the refresh')
  await W.fake.slack.do('slack', 'refresh_sockets', { cut: true })
  await until(() => sockets() === 0, 'no line').catch(() => undefined)
  await until(() => sockets() === 1, 'a new line after the cut')
  await tells('After the cut')
  expect(W.T.at.size).toBe(before + 2)
  expect(await own()).toMatchObject({ state: 'works' })
})

test('somebody turns socket mode off: the page says so, and "Check again" sees when it is on', async () => {
  await W.fake.slack.do('slack', 'app', { socket_mode: false })
  await until(async () => (await W.T.w.t.admin`select problem from cowork_chat_programs where id = ${W.programId}`)[0]!.problem === 'login', 'it is noted')
  expect(await own()).toMatchObject({ state: 'login', word: expect.stringMatching(/^(?:link_disabled|forbidden_team)$/) })
  await W.fake.slack.do('slack', 'app', { socket_mode: true })
  W.T.w.clock.now += 121_000
  expect((await W.api(W.T.P.admin, 'POST', `/chat-programs/${W.programId}/check`)).body.item).toMatchObject({ state: 'works', word: null })
  await until(() => sockets() === 1, 'the line')
})

test('switched off, nothing is heard over a line that stands still, and at the next look it ends; on again, it is back', async () => {
  const events = async () => (await W.T.w.t.admin`select count(*)::int as n from cowork_chat_events`)[0]!.n as number
  const [threads, before] = [W.T.at.size, await events()]
  await W.flag('cloud.chat_programs', false)
  try {
    expect(sockets()).toBe(1)
    const at = await tells('While it is switched off')
    await copies.at(-1)!.look()
    await until(() => sockets() === 0, 'the line ends')
    expect([W.T.at.size, await events(), texts(at)]).toEqual([threads, before, []])
  } finally {
    await W.flag('cloud.chat_programs', true)
  }
  await copies.at(-1)!.look()
  await until(() => sockets() === 1, 'the line is back')
  await tells('After it was switched on')
  expect(W.T.at.size).toBe(threads + 1)
  expect(W.errors).toEqual([])
})

test('taken away in the settings, the line ends; a pause does not end it', async () => {
  const { version } = await own()
  expect((await W.api(W.T.P.admin, 'PATCH', `/chat-programs/${W.programId}`, { paused: true, version })).status).toBe(200)
  await copies.at(-1)!.look()
  expect(sockets()).toBe(1)
  const at = await tells('While it is paused')
  expect(texts(at)).toEqual(['I take no work now: somebody has paused this in the settings.'])
  expect((await W.api(W.T.P.admin, 'DELETE', `/chat-programs/${W.programId}`)).status).toBe(200)
  await copies.at(-1)!.look()
  await until(() => sockets() === 0, 'the line ends')
})
