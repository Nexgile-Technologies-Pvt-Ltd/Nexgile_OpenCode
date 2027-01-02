/**
 * "Please pay it on 03/04/2027" in the whole program (#2215): an administrator says how people write to the area, whoever is asked reads both days and what
 * speaks for the other one, and a no with the other day lets the agent go on with it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { asksFor, decide, filesOfArea, helpdeskIn, HelpdeskWorld, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let emma: Talker
let ada: Talker
let aldo: Talker
/** What the agent does with the money, one after the other. */
let does: JsonObject[] = []

beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', 'features: [chat, settings]'))
  program = await t.start({ fetch: world.fetch })
  // the agent books what somebody asks for, and says on which day. Whoever asked decides alone
  const files = filesOfArea()
  const path = 'ontology/actions/book-refund.yaml'
  const action = new TextDecoder().decode(files.get(path)!)
    .replace('  required: [invoiceId, amount]', '    day: { type: string, title: Day, format: date }\n    at: { type: string, title: At, format: date-time }\n  required: [invoiceId, amount]')
    .replace('own: { reason:', 'own: { only: true, reason:')
  await helpdeskIn(program, { files: new Map([...files, [path, new TextEncoder().encode(action)]]) })
  const talker = async (name: string, ...roles: string[]) => new Talker(() => program, await addPerson(program, name, { finance: roles }))
  ;[emma, ada, aldo] = await Promise.all([talker('Emma', 'employee'), talker('Ada', 'administrator'), talker('Aldo', 'auditor')])
  world.script = ({ answers }) => (answers.length < does.length ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '5.00', ...does[answers.length] } } : `It is ${(does.at(-1)!.day ?? does.at(-1)!.at) as string}.`)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.refunds.length = 0
})
const say = (value: JsonObject, replaces: number | null) => ada.ask('PUT', '/settings/writing', { value, replaces, reason: 'Our customers sit in Dublin' })

test('whoever is asked reads both days, and a no with the other one is done without another question about the day', async () => {
  does = [{ day: '2027-04-03' }, { day: '2027-03-04' }]
  const took = await emma.begin('Please pay 5.00 back for INV-1 on 03/04/2027.')
  const first = await asksFor(emma, took)
  const { body } = await emma.ask('GET', `/approvals/${first}`)
  expect(body).toMatchObject({ askedBy: 'action:book-refund', twoWays: [{ path: ['day'], kind: 'day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing', by: null }] })
  // whoever may not see the values does not read them here either
  const { body: theirs } = await aldo.ask('GET', `/approvals/${first}`)
  expect([theirs.values, theirs.twoWays.length]).toEqual(theirs.values === 'shown' ? ['shown', 1] : [theirs.values, 0])
  expect((await decide(emma, first, { answer: 'no', reason: '03/04/2027 means 4 March.', wanted: { ...body.input, day: '2027-03-04' } })).status).toBe(200)
  // the package asks for every refund, and this one says nothing about its day any more
  let second = first
  while (second === first) second = (await emma.answer(took, ['waits'])).parts.findLast(({ kind }: { kind: string }) => kind === 'approval').id
  expect((await emma.ask('GET', `/approvals/${second}`)).body).toMatchObject({ input: { day: '2027-03-04' }, twoWays: [] })
})

test('an administrator says how people write here, and the next action goes by it', async () => {
  does = [{ day: '2027-03-04' }]
  const text = 'Please pay 5.00 back for INV-2 on 03/04/2027.'
  const set = await say({ days: 'day_first', numbers: 'point' }, null)
  expect([set.status, set.body.state]).toEqual([200, 'changed'])
  expect((await ada.ask('GET', '/settings')).body.settings.find(({ name }: { name: string }) => name === 'writing')).toMatchObject({ value: { days: 'day_first', numbers: 'point' }, may: 'free', forRuns: 'at_once' })
  const other = await asksFor(emma, await emma.begin(text))
  expect((await emma.ask('GET', `/approvals/${other}`)).body).toMatchObject({ isTheirsAlone: true, you: { may: true }, twoWays: [{ took: '2027-03-04', other: '2027-04-03', tells: 'area' }] })
  does = [{ day: '2027-04-03' }]
  const clear = await asksFor(emma, await emma.begin(text))
  expect((await emma.ask('GET', `/approvals/${clear}`)).body).toMatchObject({ twoWays: [] })
  // what nobody can write is not saved
  for (const value of [{ days: 'week_first' }, { dates: 'ask' }] as JsonObject[]) expect((await say(value, null)).status).toBe(400)
})

test('"at 3 pm" by the clock of Greenwich: whoever is asked reads both hours, and the right one is done without another question about it', async () => {
  does = [{ at: '2027-03-05T15:00:00Z' }, { at: '2027-03-05T15:00:00+01:00' }]
  const took = await emma.begin('Please pay 5.00 back for INV-1 on Friday at 3 pm.')
  const first = await asksFor(emma, took)
  const { body } = await emma.ask('GET', `/approvals/${first}`)
  expect(body.twoWays).toEqual([{ path: ['at'], kind: 'moment', written: '3 pm', took: '2027-03-05T16:00:00+01:00', other: '2027-03-05T15:00:00+01:00', tells: 'text', by: null, writtenOn: null, timeZone: 'Europe/Berlin' }])
  expect((await decide(emma, first, { answer: 'no', reason: '“3 pm” means 15:00.', wanted: { ...body.input, at: '2027-03-05T15:00:00+01:00' } })).status).toBe(200)
  let second = first
  while (second === first) second = (await emma.answer(took, ['waits'])).parts.findLast(({ kind }: { kind: string }) => kind === 'approval').id
  expect((await emma.ask('GET', `/approvals/${second}`)).body).toMatchObject({ input: { at: '2027-03-05T15:00:00+01:00' }, twoWays: [] })
})
