/**
 * An answer to a customer comes back as "undeliverable", and the case says done (#2215, docs/agents/came-back.md): through a whole program with the made-up Gmail, which sends its reports as
 * mails into the same mailbox. The test only makes the mails older, because the Runtime looks for the first time after three minutes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { actionWorkflow, entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { RELEASE_KEY } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const BACK = `${AREA}/came-back`
const TEXT = { type: 'string', maxLength: 400 }
/** An address such as `nobody@…` counts as one that nobody reads (docs/agents/nobody-reads-it.md), and then a person is asked before the first mail. */
const [NOBODY, OTTO, SLOW] = ['gone@northwind.test', 'otto@northwind.test', 'slow@northwind.test']
const fields = { order: TEXT, to: { type: 'array', items: TEXT, maxItems: 5 }, subject: TEXT }
const given = { to: '${input.to}', subject: '${input.subject}', text: 'It is on its way.' }
const mail = (id: string, title: string) => entry(id, { action: 'send-mail', title, takes: ['to', 'subject', 'text'], decides: { key: ['${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) > 0' }, ...FREE } })
/** The same in a package with a name of its own for who gets it, which says nothing to anybody else. */
function byOwnName(id: string): [path: string, text: string] {
  const [path, text] = entry(id, { action: 'send-mail', title: 'Write to the one who ordered', takes: ['subject', 'text'], values: { person: MIA, to: ['${input.who}'] }, decides: { key: ['${input.subject}'], check: { read: 'mails', with: { subject: '${input.subject}', label: 'SENT' }, expect: 'len(${output}) > 0' }, ...FREE } })
  const action = JSON.parse(text)
  Object.assign(action.input.properties, { who: TEXT })
  action.input.required = [...(action.input.required ?? []), 'who']
  return [path, JSON.stringify(action)]
}
const FILES = officeFiles(
  entry('mails', { action: 'find-mails', title: 'Mails that came', takes: ['subject', 'label'] }),
  mail('write', 'Write to the customer'),
  actionWorkflow('write', fields, given),
  byOwnName('tell'),
  actionWorkflow('tell', { order: TEXT, who: TEXT, subject: TEXT }, { who: '${input.who}', subject: '${input.subject}', text: 'It is on its way.' }),
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A mail goes out', workflow: 'write', input: { order: 'one', to: [OTTO], subject: 'one' }, must: true, expect: { actions: [{ action: 'write', times: 1 }] } })],
)

let world: AccountsWorld
let otto: TestBrowser
/** Otto starts the runs, so somebody else decides. */
let olivia: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey, '', 'features: [connections, organization_rules]', { letterTimes: { everyMs: 200 } })
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const workflow of ['write', 'tell']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${workflow}`, { sponsor: (await world.ask(olivia, 'GET', '/api/v1/me')).body.id, until, connections: { office: 'office' } })).status).toBe(200)
})
afterAll(() => world?.drop())

const get = async (path: string): Promise<any> => {
  const { status, body } = await world.ask(otto, 'GET', path)
  if (status !== 200) throw new Error(`${path}: ${status} ${JSON.stringify(body)}`)
  return body
}
async function start(subject: string, to: string[], workflow = 'write'): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { order: subject, ...(workflow === 'write' ? { to } : { who: to[0]! }), subject } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const stateOf = async (run: string) => (await get(`${AREA}/runs/${run}`)).state as string
const over = (run: string) => until('the run is over', async () => ['done', 'failed'].includes(await stateOf(run)), 10_000).catch(async (error) => { console.log(JSON.stringify([await get(`${AREA}/runs/${run}`), (await events(run)).slice(-4)])); throw error })
const written = async (subject: string, to: string[], workflow?: string): Promise<string> => {
  const run = await start(subject, to, workflow)
  await over(run)
  const { state, error } = await get(`${AREA}/runs/${run}`)
  expect([state, error]).toEqual(['done', null])
  return run
}
/** As if it had gone out some minutes ago. Whoever looks holds it for ten minutes, and the next look is later than that. */
const older = () => world.t.owner`update letters_out set sent_at = sent_at - interval '4 minutes', look_at = now() where look_at is not null`
const looked = async () => {
  await older()
  await until('somebody has looked', async () => ((await world.t.owner`select 1 from letters_out where look_at <= now() + interval '11 minutes'`) as unknown[]).length === 0, 20_000)
}
const events = async (run: string): Promise<any[]> => (await get(`${AREA}/runs/${run}/events`)).events.map(({ event }: { event: object }) => event)
const waiting = async (run: string): Promise<any> => {
  let found: any
  await until('somebody is asked', async () => (found = (await get(`${AREA}/inbox?limit=100`)).entries.find((one: any) => one.run === run)) !== undefined, 20_000)
  return get(`${AREA}/approvals/${found.id}`)
}
const sentTo = (address: string): number => (world.apps.state('google') as any).mail_to_outside.filter(({ to }: { to: string[] }) => to.includes(address)).length

let lost = ''
test('a case is done, its mail comes back, and then it stands at the case, in the list and in the record', async () => {
  const fine = await written('Order 1', [OTTO])
  lost = await written('Order 2', [NOBODY])
  expect(await get(BACK)).toEqual({ letters: [], next: null, open: 0, notAsked: [] })
  await looked()
  const { letters, open } = await get(BACK)
  expect([letters.length, open]).toEqual([1, 1])
  expect(letters[0]).toMatchObject({ why: 'no_address', isLate: false, who: [NOBODY], said: expect.stringContaining('does not exist'), words: 'shown', action: 'write', connection: 'office', run: { id: lost, workflow: 'write' }, decision: null })
  expect(await get(`${BACK}/${letters[0].id}`)).toEqual(letters[0])
  const back = (await events(lost)).filter(({ type }) => type === 'action.came_back')
  expect(back).toMatchObject([{ attemptId: letters[0].id, why: 'no_address', isLate: false }])
  expect((await events(fine)).some(({ type }) => type === 'action.came_back')).toBe(false)
  // the run stays done: what it did, it has done
  expect(await stateOf(lost)).toBe('done')
  // another look finds the same report, and says it once
  await looked()
  expect((await events(lost)).filter(({ type }) => type === 'action.came_back').length).toBe(1)
})

test('the next mail to this address waits for a person, who reads why, and one to somebody else goes out', async () => {
  const before = sentTo(NOBODY)
  const run = await start('Order 3', [NOBODY])
  const approval = await waiting(run)
  expect(JSON.stringify(approval)).toContain('A mail to somebody who gets this came back on ')
  expect(sentTo(NOBODY)).toBe(before)
  const { body } = await world.ask(olivia, 'POST', `${AREA}/approvals/${approval.id}/decide`, { answer: 'no', reason: 'We call them' })
  expect(body.problem ?? null).toBeNull()
  await over(run)
  expect(sentTo(NOBODY)).toBe(before)
  await written('Order 4', [OTTO])
})

test('a mail that only waits for now is no failure: nobody is asked, and it stands in a list of its own', async () => {
  const run = await written('Order 5', [SLOW])
  await looked()
  expect((await get(BACK)).letters.map((one: any) => one.run.id)).toEqual([lost])
  const late = (await get(`${BACK}?list=late`)).letters
  expect(late).toMatchObject([{ why: 'not_reached', isLate: true, run: { id: run } }])
  expect((await world.ask(otto, 'PUT', `${BACK}/${late[0].id}/state`, { state: 'done' })).status).toBe(409)
  await written('Order 6', [SLOW])
})

test('somebody says that the address takes mail after all: then the next one goes out by itself, and whoever said so is in the record', async () => {
  const [letter] = (await get(BACK)).letters
  expect((await world.ask(otto, 'PUT', `${BACK}/${letter.id}/state`, { state: 'right' })).status).toBe(204)
  expect((await get(BACK)).letters).toEqual([])
  expect((await get(`${BACK}?list=over`)).letters).toMatchObject([{ id: letter.id, decision: 'right', decidedBy: { name: 'Otto' } }])
  await written('Order 7', [NOBODY])
  expect((await world.t.owner`select actor_id from area_events where type = 'letter.address_is_right'`) as unknown[]).toHaveLength(1)
})

test('a package that calls the address by a name of its own is held to the same', async () => {
  const other = 'gone@example.test'
  const run = await written('Order 8', [other], 'tell')
  await looked()
  expect((await get(BACK)).letters.filter((one: any) => one.run.workflow === 'tell')).toMatchObject([{ who: [other], run: { id: run } }])
  expect(JSON.stringify(await waiting(await start('Order 9', [other], 'tell')))).toContain('A mail to somebody who gets this came back on ')
  expect(sentTo(other)).toBe(1)
})

test('its mails count for the rule that says how many messages one person gets in a day', async () => {
  const taken = await world.program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, 1, { content: { messagesToOne: { most: 1 } } }), { kind: 'server', name: 'made-up' })
  expect(taken.kind).toBe('taken')
  const ada = 'ada@example.test'
  await written('Order 10', [ada], 'tell')
  expect(await waiting(await start('Order 11', [ada], 'tell'))).toMatchObject({ askedBy: 'many-messages' })
  // and one of the other workflow, whose field has the usual name, is counted with them
  expect(await waiting(await start('Order 12', [ada]))).toMatchObject({ askedBy: 'many-messages' })
  expect(sentTo(ada)).toBe(1)
})
