/**
 * The systems for messages and dates (CNX-6) with the real program as processes of its own: two of them write to people at once, and are killed and stopped
 * again and again, also in the moment in which a system has done its work and the answer is still on its way. Nobody gets a message twice, and none is lost.
 * What nobody can see afterwards, a message of a Telegram bot, waits for a person, who looks and says it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { calendlyToken, DEV_DISCORD_BOT, DEV_SLACK_APP, DEV_TELEGRAM_BOT, type FakeApps, PEOPLE, startFakeApps, DISCORD_CHANNELS, telegramUser } from '../../../../infra/dev/fake-apps.ts'
import { idOf } from '../../../../infra/dev/fake-apps/core.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'
import { MESSAGE_SYSTEMS, MESSAGE_WORKFLOWS, messageFiles, type MessageSystem, type MessageWorkflow, textOf } from './message-files.ts'

setDefaultTimeout(300_000)

const KILLS = Number(process.env.KILLS ?? 52)
/** So many for each workflow. */
const ORDERS = 12
const KEYS: Readonly<Record<MessageSystem, string>> = { slack: DEV_SLACK_APP.botToken, discord: DEV_DISCORD_BOT.token, telegram: DEV_TELEGRAM_BOT.token, calendly: calendlyToken('mia') }
const PLACES = { slack: idOf('C0', 'general'), discord: DISCORD_CHANNELS.general, telegram: String(telegramUser(PEOPLE.find(({ key }) => key === 'mia')!)) }
const ONLY: Readonly<Record<MessageSystem, object>> = {
  slack: { 'send-message': { channel: [PLACES.slack] }, 'answer-in-thread': { channel: [PLACES.slack] } },
  discord: { 'send-message': { channel: [PLACES.discord] } },
  telegram: { 'send-message': { chat: [PLACES.telegram] } },
  calendly: {},
}

const WORKFLOWS = Object.keys(MESSAGE_WORKFLOWS) as MessageWorkflow[]

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems
/** The address of a date for each order. */
let dates: string[]

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  await apps.do('slack', 'say', { person: 'mia', channel: 'general', mention: false, text: 'Which gate?' })
  const thread = (apps.state('slack') as { channels: Array<{ id: string; messages: Array<{ ts: string }> }> }).channels.find(({ id }) => id === PLACES.slack)!.messages.at(-1)!.ts
  // a bot writes only to somebody who wrote to it before
  await apps.do('telegram', 'say', { person: 'mia', text: 'Hello' })
  const type = (apps.state('calendly') as { kinds: Array<{ uri: string }> }).kinds[0]!.uri
  dates = await Promise.all(Array.from({ length: ORDERS }, async (_, at) => {
    const made = await fetch(`${apps.at('api.calendly.com')}/scheduling_links`, { method: 'POST', headers: { authorization: `Bearer ${KEYS.calendly}`, 'content-type': 'application/json' }, body: JSON.stringify({ max_event_count: 1, owner: type, owner_type: 'EventType' }) })
    const { resource } = (await made.json()) as { resource: { booking_url: string } }
    return ((await apps.do('calendly', 'book', { link: resource.booking_url, guest: 'kim', starts: new Date(Date.now() + (at + 5) * 86_400_000).toISOString() })) as { uri: string }).uri
  }))
  const systems = Object.fromEntries(MESSAGE_SYSTEMS.map((name) => [name, { settings: { sign_in: 'key', only: ONLY[name] }, key: KEYS[name], workflows: WORKFLOWS.filter((workflow) => MESSAGE_WORKFLOWS[workflow] === name) }]))
  programs = await ProgramsWithSystems.open(line, systems, { ...workflow(), ...messageFiles({ ...PLACES, thread }) })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

/** How often this order was done: so many messages, or so many mails to the guest of the date. */
function times(workflow: MessageWorkflow, title: string): number {
  if (workflow === 'cancel') return (apps.state('calendly') as { mails: Array<{ reason: string | null }> }).mails.filter(({ reason }) => reason === textOf(title)).length
  return JSON.stringify(apps.state(MESSAGE_WORKFLOWS[workflow])).split(textOf(title)).length - 1
}

test(`two programs are killed ${KILLS} times while they write to people in three systems and cancel dates in a fourth: nothing is done twice, and nothing is lost`, async () => {
  const orders = WORKFLOWS.flatMap((workflow) => Array.from({ length: ORDERS }, (_, at) => ({ workflow, title: `${workflow} ${String(at).padStart(2, '0')}`, ...(workflow === 'cancel' && { date: dates[at]! }) })))
  const falls = await programs.fallWhile(KILLS, () => Promise.all(orders.map(async ({ workflow, ...input }) => (await Bun.sleep(Math.random() * KILLS * 600), programs.order(workflow, input)))))
  const states = await programs.whenOver(orders.map(({ title }) => title))
  const unknown = await programs.unknown()
  const found = () => Object.fromEntries(orders.map(({ workflow, title }) => [title, times(workflow, title)]))
  const [asked, before] = [orders.filter(({ title }) => unknown.some(({ input }) => input.text === textOf(title))), found()]
  // of a bot nobody can see what it has sent, so a person is asked, and never about another system
  expect(unknown.filter(({ action }) => action !== 'note')).toEqual([])
  expect(states).toEqual({ ...Object.fromEntries(orders.map(({ title }) => [title, 'done'])), ...Object.fromEntries(asked.map(({ title }) => [title, expect.stringContaining('A person has to look')])) })
  const once = Object.fromEntries(orders.map(({ title }) => [title, 1]))
  const missing = asked.filter(({ title }) => before[title] === 0)
  expect(before).toEqual({ ...once, ...Object.fromEntries(missing.map(({ title }) => [title, 0])) })
  // the person looks into the chat and says it. Of what is not there the step may run again, and then it is there once
  for (const { id, run_id, input } of unknown) {
    const isMissing = missing.some(({ title }) => input.text === textOf(title))
    expect(await programs.post(`/unknown-results/${id}/answer`, { saw: isMissing ? 'not_happened' : 'happened', where: 'In the chat', words: 'I have looked' })).toMatchObject({ outcome: 'taken' })
    if (isMissing) await programs.post(`/runs/${run_id}/retry-step`, { step: 'write', reason: 'It is not in the chat' })
  }
  expect(await programs.unknown()).toEqual([])
  for (const last = Date.now() + 60_000; missing.some(({ title }) => found()[title] === 0) && Date.now() < last; ) await Bun.sleep(300)
  await Bun.sleep(2_000)
  expect(found()).toEqual(once)

  // else nothing was tried
  console.log(`${falls} falls, ${orders.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back, ${unknown.length} looked at by a person, ${missing.length} of them were not there`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds while messages are sent: each is there once, or a person is asked', async () => {
  const orders = WORKFLOWS.filter((workflow) => workflow !== 'cancel').flatMap((workflow) => ['a', 'b', 'c'].map((at) => ({ workflow, title: `away ${workflow} ${at}` })))
  const program = await programs.withoutDatabase(30_000, () => orders.map(({ workflow, title }) => programs.order(workflow, { title })))
  const states = await programs.whenOver(orders.map(({ title }) => title))
  // the answer of Telegram is kept until the database can be reached, so nobody has to look
  expect(orders.map(({ workflow, title }) => [title, states[title], times(workflow, title)])).toEqual(orders.map(({ title }) => [title, 'done', 1]))
  expect(program.child.exitCode).toBeNull()
})

test('no key is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
