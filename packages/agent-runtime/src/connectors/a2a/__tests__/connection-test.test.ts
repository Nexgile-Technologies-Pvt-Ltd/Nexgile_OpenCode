/** The test of a connection to an agent of another platform (CNX-1, #2009), at the made-up freight agent. */
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { ConnectionTest, JsonObject } from '../../../contracts/index.ts'
import { KEY, world, type World } from './world.ts'

setDefaultTimeout(30_000)
const open: World[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.close()
})
const at = async (settings: JsonObject = {}): Promise<World> => {
  const one = await world({}, settings)
  open.push(one)
  return one
}
const ONE = { areaId: 'sales', connection: 'freight', forPerson: 'mia' }
const states = ({ ok, steps }: ConnectionTest) => [ok, ...steps.map(({ state, code }) => (code === undefined ? state : `${state} ${code}`))]
const withSecret = (w: World, secret: string | null, old?: { value: string; until: Date }) =>
  w.again({ connectionOf: async () => ({ settings: w.settings, secret, ...(old && { old: { ...old, used: () => { throw new Error('A test uses up nothing') } } }) }) }).test(ONE)

test('the card is open to everybody, and a question about no task shows that the agent takes the account; nothing begins over there', async () => {
  const w = await at({ skills: { 'find-shipment': 'reads', 'fly-to-the-moon': 'changes' } })
  const result = await w.connector.test(ONE)
  expect(states(result)).toEqual([true, 'yes', 'not_tested', 'yes', 'yes', 'not_tested'])
  expect(result.steps.map(({ message }) => message).slice(2, 4)).toEqual(['The agent takes the account.', 'Its card names 3 skills.'])
  expect(result.steps[3]).toMatchObject({ count: 3 })
  expect(result.warnings).toEqual(['The settings allow the skill "fly-to-the-moon", and the card does not name it.'])
  expect(w.tasks()).toEqual([])
  expect(JSON.stringify(result)).not.toContain(KEY)
})

test('a wrong key, none, and a wrong one beside the one before', async () => {
  const w = await at()
  // without a longer card nothing but the question says so
  for (const extended of [true, false]) {
    await w.apps.do('a2a', 'card', { extended })
    expect(states(await withSecret(w, 'made-up-MARKER'))).toEqual([false, 'yes', 'not_tested', 'no sign_in_needed', 'not_tested', 'not_tested'])
  }
  expect(states(await withSecret(w, null))).toEqual([false, 'yes', 'not_tested', 'no no_secret', 'not_tested', 'not_tested'])
  const until = new Date('2027-01-05T08:30:00Z')
  const beside = await withSecret(w, 'made-up-MARKER', { value: KEY, until })
  expect([beside.ok, beside.old]).toEqual([false, { works: true, until }])
  expect(JSON.stringify(beside)).not.toContain('MARKER')
})

test('an agent that asks nobody who they are: the secret is not proven, and settings without one are right', async () => {
  const w = await at()
  await w.apps.do('a2a', 'card', { sign_in: 'none' })
  expect(states(await w.connector.test(ONE))).toEqual([true, 'yes', 'not_tested', 'not_tested not_proven', 'yes', 'not_tested'])
  const open = await at({ sign_in: 'none' })
  expect((await open.connector.test(ONE)).steps[2]).toMatchObject({ state: 'no', message: 'The agent wants a sign-in, and the settings say that it needs none.' })
  await open.apps.do('a2a', 'card', { sign_in: 'none' })
  expect((await open.connector.test(ONE)).steps[2]).toMatchObject({ state: 'yes', message: 'The agent needs no sign-in.' })
})

test('a card that cannot be used: none, a wrong signature, another host, an extension that we do not have', async () => {
  const w = await at()
  const nothing = await at()
  nothing.settings.url = String(nothing.settings.url).replace('agent-card.json', 'nothing.json')
  expect(states(await nothing.connector.test(ONE))).toEqual([false, 'yes', 'not_tested', 'not_tested', 'no no_card', 'not_tested'])
  await w.apps.do('a2a', 'card', { signature: 'wrong' })
  expect(states(await w.connector.test(ONE))).toEqual([false, 'yes', 'not_tested', 'not_tested', 'no bad_signature', 'not_tested'])
  await w.apps.do('a2a', 'card', { signature: 'right', elsewhere: true })
  expect(states(await w.connector.test(ONE))).toEqual([false, 'yes', 'not_tested', 'not_tested', 'no other_address', 'not_tested'])
  expect(w.apps.state('a2a')).toMatchObject({ agent: { elsewhere: [] } })
  await w.apps.do('a2a', 'card', { elsewhere: false, extension: 'needed' })
  expect(states(await w.connector.test(ONE))).toEqual([false, 'yes', 'not_tested', 'not_tested', 'no needs_extension', 'not_tested'])
})

test('nobody is there, and settings that are wrong', async () => {
  const w = await at()
  w.settings.url = 'http://127.0.0.1:1/.well-known/agent-card.json'
  expect(states(await w.connector.test(ONE))).toEqual([false, 'no not_reachable', 'not_tested', 'not_tested', 'not_tested', 'not_tested'])
  w.settings.url = 'ftp://x'
  expect(await w.connector.test(ONE)).toMatchObject({ ok: false, code: 'bad_connection', steps: [] })
})
